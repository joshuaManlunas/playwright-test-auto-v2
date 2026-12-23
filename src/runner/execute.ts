import { chmodSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { JSONReport } from '@playwright/test/reporter';
import { verifyWorkerEvidence } from './evidence';
import { checkExports } from './redaction';
import { artifactHashes, hashData, hashFile, readJson, readText, save, saveJson } from '../files';
import { environmentFailure } from './browser/failure';
import { browserCli, imageId, PINNED_PLAYWRIGHT_VERSION, revision, runtime } from '../platform';
import { expectedTests, type Input } from './inventory';
import { verifyDiscovery, verifyReports } from './reports';

export type Purpose = 'replay' | 'candidate' | 'controls' | 'reproduction';
export type Failure = {
  project: string;
  title: string;
  reason: string;
  when: string;
  loginAttempts?: number;
};
export type RunSummary = {
  id: string;
  purpose: Purpose;
  build: string;
  base: string;
  commit: string;
  verifier: string;
  status: 'passed' | 'failed' | 'infrastructure';
  firstFailure?: Failure;
  tests: number;
  durationMs: number;
  hashes: Record<string, string>;
  started: string;
  finished: string;
  problem?: string;
};

export const runPath = (id: string) => {
  if (!/^R[a-f0-9]{32}$/.test(id)) throw new Error('Invalid run ID');
  return resolve('artifacts', 'runs', id);
};
export function readRun(id: string): RunSummary {
  const dir = runPath(id);
  const result = readJson(join(dir, 'summary.json')) as RunSummary;
  if (
    result.id !== id ||
    !result.hashes['inventory.json'] ||
    hashData(result) !== readText(join('.runner', 'runs', id))
  )
    throw new Error('Invalid run provenance');
  const current = artifactHashes(dir);
  delete current['summary.json'];
  if (hashData(current) !== hashData(result.hashes)) throw new Error('Run artifact changed');
  return result;
}

async function launch(dir: string, discovery: boolean) {
  const path = join(dir, 'inventory.json');
  const cli = [runtime.execPath, ...browserCli, 'test', '--update-snapshots=none'];
  if (discovery) cli.push('--list', '--reporter=json');
  const child = Bun.spawn(cli, {
    cwd: process.cwd(),
    env: {
      PLAYWRIGHT_NO_COPY_PROMPT: '1',
      PATH: '/usr/bin:/bin',
      LANG: process.env.LANG,
      CI: '1',
      HOME: process.env.HOME,
      TMPDIR: process.env.TMPDIR,
      PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? resolve('.browsers'),
      PILOT_INVENTORY: path,
      PILOT_DIGEST: hashFile(path),
    },
    stdin: 'ignore',
    stdout: Bun.file(join(dir, discovery ? 'discovery.json' : 'playwright.log')),
    stderr: Bun.file(join(dir, discovery ? 'discovery.stderr' : 'playwright.stderr')),
    timeout: discovery ? 30_000 : 270_000,
  });
  return await child.exited;
}

function failures(report: JSONReport): Failure[] {
  return report.suites
    .flatMap((suite) =>
      suite.specs.flatMap((spec) =>
        spec.tests.flatMap((test) => {
          const first = test.results[0];
          const error = test.annotations.find((a) => a.type === 'failure')?.description;
          if (first?.status !== 'failed' || !error) return [];
          const attempts = test.annotations.filter((a) => a.type === 'login-attempts');
          const count = attempts.length === 1 ? attempts[0]!.description : undefined;
          const loginAttempts = count && /^\d+$/.test(count) ? Number(count) : undefined;
          return [
            {
              title: spec.title,
              project: test.projectName,
              reason: error,
              when:
                test.annotations.find((a) => a.type === 'failure-time')?.description ??
                first.startTime,
              loginAttempts,
            },
          ];
        }),
      ),
    )
    .sort((a, b) => a.when.localeCompare(b.when));
}

export async function runBrowser(
  input: Input,
  options: { purpose: Purpose; build: string; base: string; failures?: Record<string, string> },
): Promise<RunSummary> {
  const expected = expectedTests(input, options.failures);
  const id = 'R' + crypto.randomUUID().replaceAll('-', '');
  const dir = runPath(id);
  const started = new Date();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, 'inventory.json');
  saveJson(path, input);
  chmodSync(path, 0o400);
  const bound = hashFile(path);
  const summary: RunSummary = {
    id,
    purpose: options.purpose,
    base: options.base,
    commit: process.env.RUNNER_COMMIT ?? 'unknown',
    verifier: process.env.RUNNER_BUILD_ID ?? 'development',
    build: options.build,
    started: started.toISOString(),
    finished: '',
    durationMs: 0,
    status: 'infrastructure',
    tests: expected.length,
    hashes: {},
  };
  saveJson(join(dir, 'provenance.json'), {
    ...options,
    id,
    started: summary.started,
    commit: summary.commit,
    environment: 'test',
    app: 'portal',
    platform: imageId,
    imageDigest: process.env.RUNNER_IMAGE_DIGEST ?? 'local-host',
    builtFrom: readText('dist/source-commit').trim(),
    runtime,
    revision,
    binary: process.env.RUNNER_BUN_SHA256,
    toolchain: process.env.RUNNER_BUILD_ID,
    lock: hashFile('bun.lock'),
    browserPins: hashFile('node_modules/playwright-core/browsers.json'),
    inventory: bound,
    expected,
    modelCalls: 0,
    trace: 'disabled for credential isolation',
  });
  try {
    if ((await launch(dir, true)) !== 0) throw new Error('Playwright discovery failed');
    verifyDiscovery(join(dir, 'discovery.json'), expected);
    if (hashFile(path) !== bound) throw new Error('Inventory changed after discovery');
    const exitCode = await launch(dir, false);
    if (!existsSync(join(dir, 'results.json'))) throw new Error('Missing Playwright results');
    const report = JSON.parse(readFileSync(join(dir, 'results.json'), 'utf8')) as JSONReport;
    if (report.config.version !== PINNED_PLAYWRIGHT_VERSION || !report.config.forbidOnly)
      throw new Error('Test driver configuration mismatch');
    if (hashFile(path) !== bound || !existsSync(join(dir, 'driver.json')))
      throw new Error('Driver evidence missing or stale');
    const failed = failures(report);
    summary.firstFailure = failed[0];
    // A normal failing run must remain red. Validate the evidence for each
    // observed fault before classifying it; controls use independent labels.
    const check =
      options.purpose === 'controls'
        ? expected
        : expected.map((e) => ({
            ...e,
            failure: failed.find((f) => f.project === e.project && f.title === e.title)?.reason,
          }));
    checkExports(dir);
    verifyReports(dir, check, exitCode, runtime);
    verifyWorkerEvidence(dir, input, report);
    summary.status = options.purpose === 'controls' || exitCode === 0 ? 'passed' : 'failed';
    if (options.purpose !== 'controls' && failed.some((f) => environmentFailure(f.reason)))
      summary.status = 'infrastructure';
  } catch (error) {
    const reportProblem = error instanceof Error ? error.message : 'Playwright execution failed';
    const reason = summary.firstFailure?.reason;
    summary.problem = reason?.startsWith('case:')
      ? `runtime failure ${reason} (${reportProblem})`
      : reportProblem;
  }
  summary.hashes = artifactHashes(dir);
  summary.finished = new Date().toISOString();
  summary.durationMs = Date.now() - started.getTime();
  saveJson(join(dir, 'summary.json'), summary);
  save(join('.runner', 'runs', id), hashData(summary));
  console.log(
    `${id} ${summary.purpose} ${summary.status} (${summary.tests} tests, ${summary.durationMs} ms)${summary.problem ? ' ' + summary.problem : ''}`,
  );
  if (summary.firstFailure && summary.status !== 'passed') console.log(summary.firstFailure);
  return summary;
}

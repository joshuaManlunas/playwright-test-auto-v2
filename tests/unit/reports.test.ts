import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { browserFlags } from '../../src/platform';
import { type Expected, verifyDiscovery, verifyReports } from '../../src/runner/reports';

const REPO_ROOT = resolve(import.meta.dir, '../..');
const PW_CLI = join(REPO_ROOT, 'node_modules/playwright/cli.js');
const NODE_MODULES = join(REPO_ROOT, 'node_modules');
const BROWSERS_PATH = process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(REPO_ROOT, '.browsers');
// A capture runs Playwright discovery and execution, sometimes with a cold browser.
const CAPTURE_TIMEOUT = 30_000;
const RUNTIME = { bun: process.versions.bun, execPath: process.execPath };
const TEMPLATE_RE =
  /(<template id="playwrightReportBase64">data:application\/zip;base64,)([^<]+)(<\/template>)/;

const MIXED_EXPECTED: Expected[] = [
  {
    project: 'chromium',
    title: 'auth-login/valid',
    steps: ['action:open', 'check:greeting'],
  },
  {
    project: 'firefox',
    title: 'auth-login/valid',
    steps: ['action:open', 'check:greeting'],
  },
  {
    project: 'chromium',
    title: 'auth-login/valid@wrong-heading',
    steps: ['action:open', 'check:greeting', 'check:after-fail'],
    failure: 'check:greeting:wrong-text',
  },
  {
    project: 'firefox',
    title: 'auth-login/valid@wrong-heading',
    steps: ['action:open', 'check:greeting', 'check:after-fail'],
    failure: 'check:greeting:wrong-text',
  },
];

const PASS_EXPECTED: Expected[] = [
  {
    project: 'chromium',
    title: 'page/render',
    steps: ['action:render', 'check:heading'],
  },
];

interface FixtureRun {
  root: string;
  outDir: string;
  discoveryFile: string;
  exitCode: number;
}

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function runPlaywright(args: string[]): number {
  const proc = Bun.spawnSync([process.execPath, ...browserFlags, PW_CLI, ...args], {
    cwd: REPO_ROOT,
    env: {
      PATH: '/usr/bin:/bin',
      NODE_PATH: NODE_MODULES,
      PLAYWRIGHT_BROWSERS_PATH: BROWSERS_PATH,
      HOME: process.env.HOME ?? '',
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return proc.exitCode ?? -1;
}

function capturePlaywright(
  prefix: string,
  configSource: string,
  specs: Record<string, string>,
): FixtureRun {
  const root = makeTempDir(prefix);
  const testsDir = join(root, 'tests');
  const outDir = join(root, 'out');
  mkdirSync(testsDir, { recursive: true });
  mkdirSync(outDir, { recursive: true });

  const configFile = join(root, 'playwright.config.ts');
  writeFileSync(configFile, configSource, 'utf8');
  for (const [name, content] of Object.entries(specs)) {
    writeFileSync(join(testsDir, name), content, 'utf8');
  }

  const discoveryFile = join(root, 'discovery.json');
  const listProc = Bun.spawnSync(
    [
      process.execPath,
      ...browserFlags,
      PW_CLI,
      'test',
      '--list',
      '--reporter=json',
      `--config=${configFile}`,
    ],
    {
      cwd: REPO_ROOT,
      env: {
        PATH: '/usr/bin:/bin',
        NODE_PATH: NODE_MODULES,
        PLAYWRIGHT_BROWSERS_PATH: BROWSERS_PATH,
        HOME: process.env.HOME ?? '',
      },
      stdout: 'pipe',
      stderr: 'pipe',
    },
  );
  writeFileSync(discoveryFile, listProc.stdout);

  const exitCode = runPlaywright(['test', `--config=${configFile}`]);
  return { root, outDir, discoveryFile, exitCode };
}

function cloneOut(base: FixtureRun): string {
  const copy = makeTempDir('pw-report-tamper-');
  cpSync(base.outDir, copy, { recursive: true });
  return copy;
}

interface PwAnnotation {
  type: string;
  description?: string;
}

interface PwStep {
  title: string;
  duration?: number;
  error?: unknown;
  skipped?: boolean;
  steps?: PwStep[];
}

interface PwResult {
  status: string;
  retry: number;
  annotations: PwAnnotation[];
  steps: PwStep[];
  errors?: unknown[];
  error?: unknown;
}

interface PwTestEntry {
  expectedStatus: string;
  status: string;
  projectName: string;
  annotations: PwAnnotation[];
  results: PwResult[];
}

interface PwSpec {
  title: string;
  ok: boolean;
  tests: PwTestEntry[];
}

interface PwSuite {
  title: string;
  file: string;
  suites?: unknown[];
  specs: PwSpec[];
}

interface PwJson {
  config: {
    shard: unknown;
    filteredProjects: Array<{ name: string; retries: number }>;
  };
  suites: PwSuite[];
  errors: unknown[];
  stats: {
    expected: number;
    skipped: number;
    unexpected: number;
    flaky: number;
  };
}

interface PwHtmlTest {
  testId: string;
  title: string;
  projectName: string;
  outcome: string;
  path: string[];
  ok?: boolean;
  annotations: PwAnnotation[];
  results: PwResult[];
}

interface PwHtmlDoc {
  errors: unknown[];
  stats: { flaky: number };
  fileName: string;
  files: Array<{ fileId: string; fileName: string; tests: PwHtmlTest[] }>;
  tests: PwHtmlTest[];
}

function mutateJson(filePath: string, fn: (doc: PwJson) => void): void {
  const doc = JSON.parse(readFileSync(filePath, 'utf8')) as PwJson;
  fn(doc);
  writeFileSync(filePath, JSON.stringify(doc, null, 2), 'utf8');
}

function mutateHtmlZip(
  htmlFile: string,
  fn: (
    entries: Record<string, Uint8Array>,
    readJson: (name: string) => PwHtmlDoc,
    writeJson: (name: string, doc: PwHtmlDoc) => void,
  ) => void,
): void {
  const html = readFileSync(htmlFile, 'utf8');
  const match = html.match(TEMPLATE_RE);
  if (!match) {
    throw new Error('fixture HTML report missing embedded zip template');
  }
  const entries = unzipSync(Uint8Array.from(Buffer.from(match[2]!, 'base64')));
  const readJson = (name: string) => JSON.parse(strFromU8(entries[name]!)) as PwHtmlDoc;
  const writeJson = (name: string, doc: PwHtmlDoc) => {
    entries[name] = strToU8(JSON.stringify(doc));
  };
  fn(entries, readJson, writeJson);
  const rezipped = Buffer.from(zipSync(entries)).toString('base64');
  writeFileSync(htmlFile, html.replace(TEMPLATE_RE, `$1${rezipped}$3`), 'utf8');
}

function findSpec(doc: PwJson, title: string): { suite: PwSuite; spec: PwSpec } {
  for (const suite of doc.suites) {
    for (const spec of suite.specs) {
      if (spec.title === title) {
        return { suite, spec };
      }
    }
  }
  throw new Error(`spec not found: ${title}`);
}

let mixedRun: FixtureRun;
let passRun: FixtureRun;

beforeAll(() => {
  const config = (projects: string[]) => `export default {
  testDir: './tests',
  outputDir: './out/test-results',
  testMatch: ['replay.spec.ts', 'pixels.spec.ts'],
  retries: 0,
  forbidOnly: true,
  use: { launchOptions: { chromiumSandbox: true } },
  reporter: [
    ['json', { outputFile: './out/results.json' }],
    ['junit', { outputFile: './out/junit.xml' }],
    ['html', { outputFolder: './out/html', open: 'never' }],
  ],
  projects: [${projects.map((p) => `{ name: '${p}' }`).join(', ')}],
};`;

  mixedRun = capturePlaywright('pw-report-mixed-', config(['chromium', 'firefox']), {
    'replay.spec.ts': `import { test, expect } from '@playwright/test';
test('auth-login/valid', async ({}, testInfo) => {
  testInfo.annotations.push({
    type: 'runtime',
    description: JSON.stringify({ bun: process.versions.bun, execPath: process.execPath }),
  });
  await test.step('action:open', async () => {});
  await test.step('check:greeting', async () => {
    expect('hello').toBe('hello');
  });
});`,
    'pixels.spec.ts': `import { test, expect } from '@playwright/test';
test('auth-login/valid@wrong-heading', async ({}, testInfo) => {
  testInfo.annotations.push({
    type: 'runtime',
    description: JSON.stringify({ bun: process.versions.bun, execPath: process.execPath }),
  });
  testInfo.annotations.push({
    type: 'failure',
    description: 'check:greeting:wrong-text',
  });
  await test.step('action:open', async () => {});
  await test.step('check:greeting', async () => {
    if(testInfo.project.name==='firefox') throw new Error('check:greeting:wrong-text');
    expect('bad').toBe('good');
  });
  await test.step('check:after-fail', async () => {});
});`,
  });

  passRun = capturePlaywright('pw-report-pass-', config(['chromium']), {
    'replay.spec.ts': `import { test, expect } from '@playwright/test';
test('page/render', async ({ page }, testInfo) => {
  testInfo.annotations.push({
    type: 'runtime',
    description: JSON.stringify({ bun: process.versions.bun, execPath: process.execPath }),
  });
  await test.step('action:render', async () => {
    await page.setContent('<h1>Hello</h1>');
  });
  await test.step('check:heading', async () => {
    await expect(page.getByRole('heading')).toHaveText('Hello');
  });
});`,
  });
}, 2 * CAPTURE_TIMEOUT);

afterAll(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('real Playwright 1.66.1 reports under Bun', () => {
  test('verifies mixed passing and expected fault reports across discovery, JSON, JUnit and HTML', () => {
    expect(mixedRun.exitCode).toBe(1);
    expect(() => verifyDiscovery(mixedRun.discoveryFile, MIXED_EXPECTED)).not.toThrow();
    expect(() =>
      verifyReports(mixedRun.outDir, MIXED_EXPECTED, mixedRun.exitCode, RUNTIME),
    ).not.toThrow();
  });

  test('verifies passing Chromium page test with zero exit code', () => {
    expect(passRun.exitCode).toBe(0);
    expect(() => verifyDiscovery(passRun.discoveryFile, PASS_EXPECTED)).not.toThrow();
    expect(() =>
      verifyReports(passRun.outDir, PASS_EXPECTED, passRun.exitCode, RUNTIME),
    ).not.toThrow();
  });

  test.each([0, 2, 137])('rejects exit %i for an expected fault', (exit) => {
    expect(() => verifyReports(mixedRun.outDir, MIXED_EXPECTED, exit, RUNTIME)).toThrow(
      /exit code/,
    );
  });

  test('rejects a nonzero exit for a passing report', () => {
    expect(() => verifyReports(passRun.outDir, PASS_EXPECTED, 1, RUNTIME)).toThrow(/exit code/);
  });

  const baseConfig = (retries: number, match: string) => `export default {
  testDir: './tests',
  outputDir: './out/test-results',
  testMatch: [${match}],
  retries: ${retries},
  forbidOnly: true,
  use: { launchOptions: { chromiumSandbox: true } },
  reporter: [
    ['json', { outputFile: './out/results.json' }],
    ['junit', { outputFile: './out/junit.xml' }],
    ['html', { outputFolder: './out/html', open: 'never' }],
  ],
  projects: [{ name: 'chromium' }],
};`;

  test('keeps slow queries inside the failed check', CAPTURE_TIMEOUT, () => {
    const run = capturePlaywright('pw-report-slow-probe-', baseConfig(0, "'replay.spec.ts'"), {
      'replay.spec.ts': `import { test } from '@playwright/test';
import { settle, WAIT } from ${JSON.stringify(join(REPO_ROOT, 'src/runner/browser/locate.ts'))};
test('auth-login/valid@hidden-avatar', async ({ page }, info) => {
  info.annotations.push({ type: 'runtime', description: JSON.stringify({ bun: process.versions.bun, execPath: process.execPath }) });
  const avatar = page.getByRole('img');
  let attempts = 0;
  let pending;
  async function probe() {
    if (++attempts === 1) return 'invisible';
    // Finish a second query after the deadline. Its late result must not turn the check green.
    try {
      await avatar.waitFor({ timeout: WAIT });
    } catch (error) {
      if (error.name !== 'TimeoutError') throw error;
    }
    await avatar.count();
    return 'ok';
  }
  // Keep the worker alive for the reporter if a query escapes the step.
  await test.step('check:identity', async () => {
    try {
      await settle(() => (pending = probe()));
    } catch (error) {
      const description = 'check:identity:' + error.code;
      info.annotations.push({ type: 'failure', description });
      throw new Error(description);
    }
  }).finally(() => pending);
});`,
    });
    const expected: Expected[] = [
      {
        project: 'chromium',
        title: 'auth-login/valid@hidden-avatar',
        steps: ['check:identity'],
        failure: 'check:identity:invisible',
      },
    ];
    expect(() => verifyReports(run.outDir, expected, run.exitCode, RUNTIME)).not.toThrow();
  });

  test('rejects a skipped Playwright case', CAPTURE_TIMEOUT, () => {
    const skipRun = capturePlaywright('pw-report-skip-', baseConfig(0, "'replay.spec.ts'"), {
      'replay.spec.ts': `import { test } from '@playwright/test';
test('case/skip', async ({}, testInfo) => {
  testInfo.annotations.push({ type: 'runtime', description: JSON.stringify({ bun: process.versions.bun, execPath: process.execPath }) });
  test.skip(true, 'skipped');
});`,
    });
    const skipExpected: Expected[] = [{ project: 'chromium', title: 'case/skip', steps: [] }];
    expect(() => verifyReports(skipRun.outDir, skipExpected, skipRun.exitCode, RUNTIME)).toThrow(
      /skipped|expected/,
    );
  });

  test('rejects a describe wrapper around a registered case', CAPTURE_TIMEOUT, () => {
    const describeRun = capturePlaywright(
      'pw-report-describe-',
      baseConfig(0, "'replay.spec.ts'"),
      {
        'replay.spec.ts': `import { test } from '@playwright/test';
test.describe('wrapped', () => {
  test('case/nested', async ({}, testInfo) => {
    testInfo.annotations.push({ type: 'runtime', description: JSON.stringify({ bun: process.versions.bun, execPath: process.execPath }) });
  });
});`,
      },
    );
    const describeExpected: Expected[] = [{ project: 'chromium', title: 'case/nested', steps: [] }];
    expect(() => verifyDiscovery(describeRun.discoveryFile, describeExpected)).toThrow(/describe/);
    expect(() =>
      verifyReports(describeRun.outDir, describeExpected, describeRun.exitCode, RUNTIME),
    ).toThrow(/describe/);
  });

  test('rejects a flaky case that passed only on retry', CAPTURE_TIMEOUT, () => {
    const flakyRun = capturePlaywright('pw-report-flaky-', baseConfig(1, "'replay.spec.ts'"), {
      'replay.spec.ts': `import { test, expect } from '@playwright/test';
test('case/flaky', async ({}, testInfo) => {
  testInfo.annotations.push({ type: 'runtime', description: JSON.stringify({ bun: process.versions.bun, execPath: process.execPath }) });
  expect(testInfo.retry).toBe(1);
});`,
    });
    const flakyExpected: Expected[] = [{ project: 'chromium', title: 'case/flaky', steps: [] }];
    expect(() => verifyReports(flakyRun.outDir, flakyExpected, flakyRun.exitCode, RUNTIME)).toThrow(
      /retries: 0|exactly 1 result|flaky/,
    );
  });

  test('rejects a test registered by an unexpected spec file', CAPTURE_TIMEOUT, () => {
    const otherSpecRun = capturePlaywright('pw-report-other-', baseConfig(0, "'evil.spec.ts'"), {
      'evil.spec.ts': `import { test } from '@playwright/test';
test('case/other', async ({}, testInfo) => {
  testInfo.annotations.push({ type: 'runtime', description: JSON.stringify({ bun: process.versions.bun, execPath: process.execPath }) });
});`,
    });
    const otherExpected: Expected[] = [{ project: 'chromium', title: 'case/other', steps: [] }];
    expect(() => verifyDiscovery(otherSpecRun.discoveryFile, otherExpected)).toThrow(/spec file/);
    expect(() =>
      verifyReports(otherSpecRun.outDir, otherExpected, otherSpecRun.exitCode, RUNTIME),
    ).toThrow(/spec file/);
  });
});

describe('input validation', () => {
  test.each([
    ['empty expected list', [] as Expected[], /non-empty/],
    [
      'duplicate expected test',
      [
        { project: 'chromium', title: 'a/b', steps: [] },
        { project: 'chromium', title: 'a/b', steps: [] },
      ],
      /duplicate/,
    ],
    [
      'fault without steps',
      [{ project: 'chromium', title: 'a/b', steps: [], failure: 'check:x:bad' }],
      /at least one step/,
    ],
  ])('rejects %s', (_name, list, pattern) => {
    expect(() => verifyDiscovery(mixedRun.discoveryFile, list)).toThrow(pattern);
    expect(() => verifyReports(mixedRun.outDir, list, 0, RUNTIME)).toThrow(pattern);
  });
});

describe('tampered discovery JSON', () => {
  test.each<[string, (doc: PwJson) => void, RegExp]>([
    ['top-level error', (d) => d.errors.push({ message: 'boom' }), /top-level error/],
    ['sharded config', (d) => (d.config.shard = { current: 1, total: 2 }), /sharded/],
    ['empty suites', (d) => (d.suites = []), /suites must be a non-empty/],
    [
      'disallowed spec file',
      (d) => ((d.suites[0].file = 'other.spec.ts'), (d.suites[0].title = 'other.spec.ts')),
      /spec file/,
    ],
    ['describe wrapper', (d) => (d.suites[0].suites = [{ title: 'g', specs: [] }]), /describe/],
    ['missing test', (d) => d.suites[0].specs[0].tests.pop(), /missing expected/],
    [
      'duplicate test',
      (d) => d.suites[0].specs[0].tests.push(structuredClone(d.suites[0].specs[0].tests[0])),
      /duplicate/,
    ],
    [
      'unexpected test',
      (d) => (d.suites[0].specs[0].title = 'auth-login/extra'),
      /unexpected test/,
    ],
    [
      'expectedStatus skipped',
      (d) => (d.suites[0].specs[0].tests[0].expectedStatus = 'skipped'),
      /expectedStatus/,
    ],
    [
      'skip annotation',
      (d) => d.suites[0].specs[0].tests[0].annotations.push({ type: 'skip' }),
      /forbidden "skip"/,
    ],
    [
      'non-empty results',
      (d) => d.suites[0]!.specs[0]!.tests[0]!.results.push({} as PwResult),
      /execution results/,
    ],
    ['bad stats.skipped', (d) => (d.stats.skipped = 2), /stats\.skipped/],
    ['bad stats.expected', (d) => (d.stats.expected = 1), /stats/],
  ])('rejects %s', (_name, mutate, pattern) => {
    const dir = makeTempDir('pw-disc-tamper-');
    const file = join(dir, 'discovery.json');
    cpSync(mixedRun.discoveryFile, file);
    mutateJson(file, mutate);
    expect(() => verifyDiscovery(file, MIXED_EXPECTED)).toThrow(pattern);
  });

  test('rejects missing, empty and malformed discovery JSON', () => {
    const dir = makeTempDir('pw-disc-bad-');
    expect(() => verifyDiscovery(join(dir, 'missing.json'), MIXED_EXPECTED)).toThrow(
      /could not be read/,
    );
    const empty = join(dir, 'empty.json');
    writeFileSync(empty, '   \n', 'utf8');
    expect(() => verifyDiscovery(empty, MIXED_EXPECTED)).toThrow(/empty/);
    const bad = join(dir, 'bad.json');
    writeFileSync(bad, '{bad', 'utf8');
    expect(() => verifyDiscovery(bad, MIXED_EXPECTED)).toThrow(/invalid JSON/);
  });
});

describe('tampered results.json', () => {
  test.each<[string, (doc: PwJson) => void, RegExp]>([
    ['top-level error', (d) => d.errors.push({ message: 'setup crash' }), /top-level error/],
    ['project retries > 0', (d) => (d.config.filteredProjects[0].retries = 1), /retries: 0/],
    [
      'duplicate result (retry)',
      (d) => {
        const t = findSpec(d, 'auth-login/valid').spec.tests[0];
        t.results.push(structuredClone(t.results[0]));
      },
      /exactly 1 result/,
    ],
    [
      'non-zero retry index',
      (d) => (findSpec(d, 'auth-login/valid').spec.tests[0].results[0].retry = 1),
      /retry detected/,
    ],
    [
      'flaky status',
      (d) => {
        findSpec(d, 'auth-login/valid').spec.tests[0].status = 'flaky';
      },
      /unexpected test status/,
    ],
    [
      'timedOut fault status',
      (d) => {
        findSpec(d, 'auth-login/valid@wrong-heading').spec.tests[0].results[0].status = 'timedOut';
      },
      /expected result status "failed"/,
    ],
    [
      'missing runtime annotation',
      (d) => {
        const t = findSpec(d, 'auth-login/valid').spec.tests[0];
        t.results[0].annotations = [];
      },
      /runtime annotation/,
    ],
    [
      'wrong bun version',
      (d) => {
        const t = findSpec(d, 'auth-login/valid').spec.tests[0];
        t.annotations[0].description = JSON.stringify({ bun: '9.9.9', execPath: RUNTIME.execPath });
      },
      /bun mismatch/,
    ],
    [
      'wrong execPath',
      (d) => {
        const t = findSpec(d, 'auth-login/valid').spec.tests[0];
        t.annotations[0].description = JSON.stringify({
          bun: RUNTIME.bun,
          execPath: '/usr/bin/node',
        });
      },
      /execPath mismatch/,
    ],
    [
      'extra key in runtime JSON',
      (d) => {
        const t = findSpec(d, 'auth-login/valid').spec.tests[0];
        t.annotations[0].description = JSON.stringify({ ...RUNTIME, extra: true });
      },
      /exact keys/,
    ],
    [
      'wrong failure reason',
      (d) => {
        const t = findSpec(d, 'auth-login/valid@wrong-heading').spec.tests[0];
        t.annotations[1].description = 'check:greeting:other-reason';
      },
      /failure annotation mismatch/,
    ],
    [
      'unexpected failure annotation on pass',
      (d) => {
        const t = findSpec(d, 'auth-login/valid').spec.tests[0];
        t.annotations.push({ type: 'failure', description: 'check:greeting:wrong' });
      },
      /unexpected failure annotation/,
    ],
    [
      'wrong step order on pass',
      (d) => {
        findSpec(d, 'auth-login/valid').spec.tests[0].results[0].steps.reverse();
      },
      /step mismatch/,
    ],
    [
      'missing step on pass',
      (d) => {
        findSpec(d, 'auth-login/valid').spec.tests[0].results[0].steps.pop();
      },
      /step count mismatch/,
    ],
    [
      'fault missing error on last step',
      (d) => {
        delete findSpec(d, 'auth-login/valid@wrong-heading').spec.tests[0].results[0].steps[1]
          .error;
      },
      /missing error/,
    ],
    [
      'fault failed at wrong step vs annotation',
      (d) => {
        const steps = findSpec(d, 'auth-login/valid@wrong-heading').spec.tests[0].results[0].steps;
        steps[0].error = { message: 'boom' };
        steps.pop();
      },
      /failed at wrong step/,
    ],
    [
      'fault error on earlier step too',
      (d) => {
        const steps = findSpec(d, 'auth-login/valid@wrong-heading').spec.tests[0].results[0].steps;
        steps[0].error = { message: 'early' };
      },
      /earlier step/,
    ],
    [
      'spec.ok mismatch',
      (d) => {
        findSpec(d, 'auth-login/valid@wrong-heading').spec.ok = true;
      },
      /spec\.ok mismatch/,
    ],
    ['stats.flaky > 0', (d) => (d.stats.flaky = 1), /flaky/],
    ['stats.skipped > 0', (d) => (d.stats.skipped = 1), /skipped/],
    ['stats.unexpected mismatch', (d) => (d.stats.unexpected = 0), /stats\.unexpected/],
    ['describe wrapper', (d) => (d.suites[0].suites = [{ title: 'desc', specs: [] }]), /describe/],
  ])('rejects %s', (_name, mutate, pattern) => {
    const out = cloneOut(mixedRun);
    mutateJson(join(out, 'results.json'), mutate);
    expect(() => verifyReports(out, MIXED_EXPECTED, mixedRun.exitCode, RUNTIME)).toThrow(pattern);
  });
});

describe('tampered junit.xml', () => {
  test.each<[string, (xml: string) => string, RegExp]>([
    ['malformed XML', (x) => x.replace('</testsuites>', ''), /malformed XML/],
    ['DOCTYPE injection', (x) => `<!DOCTYPE x [<!ENTITY a "b">]>${x}`, /DOCTYPE/],
    ['wrong root error total', (x) => x.replace(/errors="\d+"/, 'errors="9"'), /error\(s\)/],
    [
      'wrong typed fault',
      (x) => x.replace('<error message="check:greeting:wrong-text"', '<error message="other"'),
      /unexpected error/,
    ],
    ['root skipped > 0', (x) => x.replace('skipped="0"', 'skipped="1"'), /skipped/],
    [
      'error element on testcase',
      (x) => x.replace('</testcase>', '<error message="boom"/></testcase>'),
      /unexpected error/,
    ],
    [
      'skipped element on testcase',
      (x) => x.replace('</testcase>', '<skipped/></testcase>'),
      /unexpected skipped/,
    ],
    [
      'missing failure on fault',
      (x) => x.replace(/<failure[\s\S]*?<\/failure>/, ''),
      /failure element|failures mismatch/,
    ],
    [
      'unexpected failure on pass',
      (x) =>
        x.replace('</properties>\n</testcase>', '</properties><failure message="x"/></testcase>'),
      /unexpected failure/,
    ],
    [
      'wrong runtime property',
      (x) =>
        x.replace(
          `&quot;bun&quot;:&quot;${RUNTIME.bun}&quot;`,
          '&quot;bun&quot;:&quot;0.0.1&quot;',
        ),
      /bun mismatch/,
    ],
    [
      'wrong failure property',
      (x) => x.replace('check:greeting:wrong-text', 'check:greeting:tampered'),
      /failure annotation mismatch/,
    ],
    [
      'classname mismatch',
      (x) => x.replace('classname="pixels.spec.ts"', 'classname="replay.spec.ts"'),
      /classname mismatch/,
    ],
    [
      'spec file mismatch vs JSON',
      (x) =>
        x
          .replaceAll('name="pixels.spec.ts"', 'name="replay.spec.ts"')
          .replaceAll('classname="pixels.spec.ts"', 'classname="replay.spec.ts"'),
      /spec file mismatch vs JSON/,
    ],
    [
      'describe wrapper in testcase name',
      (x) => x.replace('name="auth-login/valid"', 'name="wrap › auth-login/valid"'),
      /describe wrapper/,
    ],
    [
      'missing testcase',
      (x) => x.replace(/<testsuite name="replay\.spec\.ts"[\s\S]*?<\/testsuite>/, ''),
      /does not match root/,
    ],
    [
      'nested testsuite',
      (x) =>
        x.replace(
          '</testsuite>',
          '<testsuite name="replay.spec.ts" hostname="chromium" tests="0" failures="0" skipped="0" errors="0"/></testsuite>',
        ),
      /nested testsuite/,
    ],
  ])('rejects %s', (_name, mutate, pattern) => {
    const out = cloneOut(mixedRun);
    const junitFile = join(out, 'junit.xml');
    writeFileSync(junitFile, mutate(readFileSync(junitFile, 'utf8')), 'utf8');
    expect(() => verifyReports(out, MIXED_EXPECTED, mixedRun.exitCode, RUNTIME)).toThrow(pattern);
  });
});

describe('tampered html/index.html', () => {
  test.each<[string, (html: string) => string, RegExp]>([
    ['missing template tag', () => '<html><body>empty</body></html>', /exactly 1 embedded/],
    ['duplicate template tag', (h) => `${h}${h.match(TEMPLATE_RE)![0]}`, /exactly 1 embedded/],
    ['invalid base64', (h) => h.replace(TEMPLATE_RE, '$1***not-base64***$3'), /base64/],
    [
      'corrupt zip bytes',
      (h) => h.replace(TEMPLATE_RE, `$1${Buffer.from('not-a-zip').toString('base64')}$3`),
      /corrupted/,
    ],
  ])('rejects %s', (_name, mutate, pattern) => {
    const out = cloneOut(mixedRun);
    const htmlFile = join(out, 'html', 'index.html');
    writeFileSync(htmlFile, mutate(readFileSync(htmlFile, 'utf8')), 'utf8');
    expect(() => verifyReports(out, MIXED_EXPECTED, mixedRun.exitCode, RUNTIME)).toThrow(pattern);
  });

  test.each<[string, Parameters<typeof mutateHtmlZip>[1], RegExp]>([
    [
      'missing report.json',
      (entries) => {
        delete entries['report.json'];
      },
      /missing report\.json/,
    ],
    [
      'extra zip entry',
      (entries) => {
        entries['extra.json'] = strToU8('{}');
      },
      /extra entry/,
    ],
    [
      'report.errors non-empty',
      (_e, read, write) => {
        const r = read('report.json');
        r.errors = [{ message: 'crash' }];
        write('report.json', r);
      },
      /top-level error/,
    ],
    [
      'report.stats.flaky > 0',
      (_e, read, write) => {
        const r = read('report.json');
        r.stats.flaky = 1;
        write('report.json', r);
      },
      /flaky/,
    ],
    [
      'test.path non-empty (describe)',
      (_e, read, write) => {
        const r = read('report.json');
        r.files[0].tests[0].path = ['wrapped'];
        write('report.json', r);
      },
      /path mismatch|describe/,
    ],
    [
      'wrong runtime in detail result',
      (_e, read, write) => {
        const r = read('report.json');
        const fileEntry = `${r.files[0].fileId}.json`;
        const d = read(fileEntry);
        d.tests[0].results[0].annotations[0].description = JSON.stringify({
          bun: '0.0.1',
          execPath: RUNTIME.execPath,
        });
        write(fileEntry, d);
      },
      /bun mismatch/,
    ],
    [
      'extra retry result in detail',
      (_e, read, write) => {
        const r = read('report.json');
        const fileEntry = `${r.files[0].fileId}.json`;
        const d = read(fileEntry);
        d.tests[0].results.push(structuredClone(d.tests[0].results[0]));
        write(fileEntry, d);
      },
      /exactly 1 detail result/,
    ],
    [
      'hook step error',
      (_e, read, write) => {
        const r = read('report.json');
        const fileEntry = `${r.files[0].fileId}.json`;
        const d = read(fileEntry);
        d.tests[0].results[0].steps[0].error = 'hook failed';
        write(fileEntry, d);
      },
      /hook step/,
    ],
    [
      'fileName mismatch vs JSON',
      (_e, read, write) => {
        const r = read('report.json');
        const f = r.files.find((x) => x.fileName === 'pixels.spec.ts')!;
        const fileEntry = `${f.fileId}.json`;
        const d = read(fileEntry);
        f.fileName = 'replay.spec.ts';
        d.fileName = 'replay.spec.ts';
        write('report.json', r);
        write(fileEntry, d);
      },
      /spec file mismatch vs JSON/,
    ],
    [
      'missing detail json entry',
      (entries, read) => {
        const r = read('report.json');
        delete entries[`${r.files[0].fileId}.json`];
      },
      /missing detail entry/,
    ],
  ])('rejects zip mutation: %s', (_name, mutate, pattern) => {
    const out = cloneOut(mixedRun);
    mutateHtmlZip(join(out, 'html', 'index.html'), mutate);
    expect(() => verifyReports(out, MIXED_EXPECTED, mixedRun.exitCode, RUNTIME)).toThrow(pattern);
  });
});

describe('safety and bundling constraints', () => {
  test('detects a missing HTML attachment', () => {
    const out = cloneOut(mixedRun);
    const data = join(out, 'html', 'data');
    rmSync(data, { recursive: true, force: true });
    expect(() => verifyReports(out, MIXED_EXPECTED, mixedRun.exitCode, RUNTIME)).toThrow(
      /attachment/,
    );
  });
  test('never leaks raw report output or sentinel values in error messages', () => {
    const captureError = (fn: () => void): string => {
      try {
        fn();
      } catch (err) {
        return err instanceof Error ? err.message : String(err);
      }
      throw new Error('expected function to throw');
    };
    const sentinel = 'SECRET_SENTINEL_9f8a7b6c';
    const out = cloneOut(mixedRun);

    mutateJson(join(out, 'results.json'), (d) => {
      const t = findSpec(d, 'auth-login/valid').spec.tests[0];
      t.annotations[0].description = JSON.stringify({ bun: sentinel, execPath: sentinel });
      t.results[0].errors = [{ message: sentinel }];
    });
    expect(
      captureError(() => verifyReports(out, MIXED_EXPECTED, mixedRun.exitCode, RUNTIME)),
    ).not.toContain(sentinel);

    const outXml = cloneOut(mixedRun);
    writeFileSync(join(outXml, 'junit.xml'), `<broken>${sentinel}`, 'utf8');
    expect(
      captureError(() => verifyReports(outXml, MIXED_EXPECTED, mixedRun.exitCode, RUNTIME)),
    ).not.toContain(sentinel);

    const outHtml = cloneOut(mixedRun);
    writeFileSync(join(outHtml, 'html', 'index.html'), `<html>${sentinel}</html>`, 'utf8');
    expect(
      captureError(() => verifyReports(outHtml, MIXED_EXPECTED, mixedRun.exitCode, RUNTIME)),
    ).not.toContain(sentinel);
  });

  test('bundles cleanly and runs with --disallow-code-generation-from-strings=strict', async () => {
    const bundleDir = makeTempDir('pw-report-bundle-');
    const build = await Bun.build({
      entrypoints: [join(REPO_ROOT, 'src/runner/reports/index.ts')],
      outdir: bundleDir,
      target: 'bun',
    });
    expect(build.success).toBe(true);

    const proc = Bun.spawnSync(
      [
        process.execPath,
        '--disallow-code-generation-from-strings=strict',
        '-e',
        `import { verifyDiscovery, verifyReports } from ${JSON.stringify(join(bundleDir, 'index.js'))};
         const expected = ${JSON.stringify(MIXED_EXPECTED)};
         const runtime = ${JSON.stringify(RUNTIME)};
         verifyDiscovery(${JSON.stringify(mixedRun.discoveryFile)}, expected);
         verifyReports(${JSON.stringify(mixedRun.outDir)}, expected, ${mixedRun.exitCode}, runtime);
         console.log('STRICT_OK');`,
      ],
      { cwd: REPO_ROOT, stdout: 'pipe', stderr: 'pipe' },
    );
    expect(proc.exitCode).toBe(0);
    expect(proc.stdout.toString().trim()).toBe('STRICT_OK');
  });
});

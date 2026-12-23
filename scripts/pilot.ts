// Isolated acceptance test. All writes, admissions, commits and reverts happen
// inside a disposable synthetic repository, never in the invoking checkout.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { hashFile, readJson, readText, save, saveJson } from '../src/files';
import type { Job } from '../src/jobs';
import type { RunSummary } from '../src/runner/execute';
import { checkExports } from '../src/runner/redaction';
import { approvalPath, readManifest } from '../src/suite';

const root = mkdtempSync('/tmp/synthetic-pilot-');
const work = join(root, 'author');
const clean = join(root, 'replay');
const evidence = resolve('artifacts/pilots', crypto.randomUUID());
mkdirSync(evidence, { recursive: true, mode: 0o700 });
const program = 'bin/runner';
const scenario = 'scenarios/auth-login.test.md';
const actions = 'plans/auth-login.plan.json';
const steps: { operation: string; exit: number | null; elapsedMs: number; reference?: string }[] =
  [];
const started = Date.now();

function git(cwd: string, ...args: string[]) {
  const command = Bun.spawnSync(
    [
      '/usr/bin/git',
      '-c',
      'user.name=Synthetic pilot',
      '-c',
      'user.email=pilot@example.test',
      '-c',
      'commit.gpgSign=false',
      '-c',
      'core.hooksPath=/dev/null',
      ...args,
    ],
    {
      cwd,
      stdin: 'ignore',
      env: {
        HOME: root,
        PATH: '/usr/bin:/bin',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_ALLOW_PROTOCOL: 'file',
      },
    },
  );
  assert.equal(command.exitCode, 0, command.stderr.toString());
  return command.stdout.toString().trim();
}

function run(cwd: string, exit: number, ...args: string[]) {
  const start = Date.now();
  const result = Bun.spawnSync([join(cwd, program), ...args], {
    cwd,
    stdin: 'ignore',
    timeout: 600_000,
    env: {
      PATH: '/nonexistent',
      HOME: root,
      BUN_BIN: process.execPath,
      PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH,
    },
  });
  const output = (result.stdout.toString() + result.stderr.toString()).trim();
  const ref = output.match(/^[JR][0-9a-f]{32}\b/m)?.[0];
  steps.push({
    operation: args.join(' '),
    exit: result.exitCode,
    elapsedMs: Date.now() - start,
    reference: ref,
  });
  console.log(`${args[0]} (expected ${exit}, got ${result.exitCode}) ${output.split('\n')[0]}`);
  assert.equal(result.exitCode, exit, output);
  return ref;
}

function proposal(status: Job['status'], exit: number, ...args: string[]) {
  const id = run(work, exit, ...args);
  assert.ok(id?.startsWith('J'));
  return state(id!, status);
}
function state(id: string, status: Job['status']) {
  const job = readJson(join(work, 'artifacts/jobs', id, 'state.json')) as Job;
  assert.equal(job.status, status);
  return job;
}

function replay(cwd: string, build: string, exit: number, reason?: string) {
  const id = run(
    cwd,
    exit,
    'replay',
    '--scenario',
    'auth-login',
    '--build',
    build,
    ...(exit ? ['--browser', 'chromium'] : []),
  );
  assert.ok(id?.startsWith('R'));
  const dir = join(cwd, 'artifacts/runs', id!);
  const summary = readJson(join(dir, 'summary.json')) as RunSummary;
  assert.equal(summary.status, exit === 0 ? 'passed' : 'failed');
  assert.equal(summary.firstFailure?.reason, reason);
  assert.equal(summary.tests, exit === 0 ? 15 : 5);
  assert.equal(summary.commit, git(cwd, 'rev-parse', 'HEAD'));
  const provenance = readJson(join(dir, 'provenance.json')) as { modelCalls: number };
  assert.equal(provenance.modelCalls, 0);
  return summary;
}

function review(job: Job) {
  run(work, 0, 'verify-candidate', '--job', job.id);
  const checked = state(job.id, 'awaiting-review');
  const review = readJson(join(work, 'artifacts/jobs', job.id, 'review.json')) as {
    changes: { added: unknown[]; preserved: unknown[]; removed: unknown[] };
    results: RunSummary[];
    before?: { markdown: string; plan: string };
    after: { markdown: string; plan: string };
  };
  assert.deepEqual(
    review.results.slice(-2).map((r) => [r.purpose, r.status, r.tests]),
    [
      ['candidate', 'passed', 21],
      ['controls', 'passed', 27],
    ],
  );
  assert.equal(review.changes.removed.length, 0);
  if (job.kind === 'author') {
    assert.equal(review.changes.added.length, 12);
    assert.equal(review.before, undefined);
  } else {
    assert.equal(review.changes.added.length, 0);
    assert.equal(review.changes.preserved.length, 12);
    assert.equal(review.after.markdown, review.before?.markdown);
    assert.equal(
      review.after.plan,
      review.before?.plan.replace('"name": "Sign In"', '"name": "Log in"'),
    );
    assert.notEqual(review.after.plan, review.before?.plan);
    assert.deepEqual(checked.identity?.submissions, {
      original: 0,
      reproduction: 0,
      exploration: 1,
      empty: 1,
    });
    assert.equal(checked.identity?.oldCount, 0);
    assert.equal(checked.identity?.newCount, 1);
  }
  const decision = [
    'accept',
    '--job',
    job.id,
    '--reviewer',
    'synthetic-owner',
    '--build',
    job.build,
    '--digest',
  ];
  const before = hashFile(join(work, approvalPath));
  run(work, 2, ...decision, '0'.repeat(64));
  assert.equal(hashFile(join(work, approvalPath)), before);
  assert.equal(git(work, 'status', '--porcelain'), '');
  assert.ok(checked.review);
  run(work, 0, ...decision, checked.review);
  state(job.id, 'accepted');
  assert.equal(readText(join(work, scenario)), review.after.markdown);
  assert.equal(readText(join(work, actions)), review.after.plan);
  git(work, 'add', '--', scenario, actions, approvalPath);
  git(work, 'commit', '-qm', `Synthetic ${job.kind} decision for ${job.id}`);
  return git(work, 'rev-parse', 'HEAD');
}

function installBuiltRuntime(cwd: string) {
  // Simulate a mounted, prebuilt verifier with the very same locked packages.
  // Model programs and user homes are never copied into either checkout.
  for (const dir of ['node_modules', 'dist']) cpSync(dir, join(cwd, dir), { recursive: true });
}

function exercise() {
  mkdirSync(work, { mode: 0o700 });
  for (const file of [
    'bin',
    'ci',
    'contracts',
    'scripts',
    'src',
    'tests',
    'toolchain',
    'catalog',
    'baselines',
    'protected',
    'scenarios',
    'plans',
    'requirements',
    '.bun-version',
    '.gitignore',
    'bunfig.toml',
    'bun.lock',
    'package.json',
    'playwright.config.ts',
    'tsconfig.json',
    'Jenkinsfile',
  ])
    cpSync(file, join(work, file), { recursive: true });
  unlinkSync(join(work, scenario));
  unlinkSync(join(work, actions));
  const manifest = readManifest(work);
  delete manifest.entries['auth-login'];
  saveJson(join(work, approvalPath), manifest, true);
  git(work, 'init', '-q');
  git(work, 'add', '.');
  git(work, 'commit', '-qm', 'Approved local brief without a login scenario or action plan');
  installBuiltRuntime(work);
  const author = ['author', '--requirement', 'AUTH-01', '--harness', 'codex', '--peer', 'claude'];
  const outage = proposal('unresolved', 2, ...author, '--transport', 'disabled');
  assert.equal(outage.history.at(-1)?.reason, 'profile_disabled');
  const unsafe = proposal('validated', 0, ...author);
  save(
    join(work, 'artifacts/jobs', unsafe.id, 'candidate', 'unexpected.ts'),
    '// must never be loaded',
  );
  run(work, 2, 'verify-candidate', '--job', unsafe.id);
  assert.equal(state(unsafe.id, 'rejected').runs.length, 0);
  assert.equal(existsSync(join(work, actions)), false);
  const candidate = proposal('validated', 0, ...author);
  assert.equal(proposal('validated', 0, ...author).id, candidate.id);
  const originalCommit = review(candidate);
  replay(work, 'good', 0);
  state(candidate.id, 'replayed');
  const missing = replay(work, 'missing-button', 1, 'action:submit:missing-control');
  const abstained = proposal(
    'abstained',
    1,
    'diagnose',
    '--run',
    missing.id,
    '--harness',
    'claude',
  );
  assert.equal(abstained.rename, undefined);
  assert.equal(git(work, 'status', '--porcelain'), '');
  const failed = replay(work, 'renamed', 1, 'action:submit:missing-control');
  assert.equal(failed.firstFailure?.loginAttempts, 0);
  const originalPath = join(work, 'artifacts/runs', failed.id, 'summary.json');
  const originalDigest = hashFile(originalPath);
  const fix = proposal(
    'validated',
    0,
    'diagnose',
    '--run',
    failed.id,
    '--harness',
    'claude',
    '--peer',
    'agy',
  );
  const repairCommit = review(fix);
  const repairedHere = replay(work, 'renamed', 0);
  const completed = state(fix.id, 'replayed');
  assert.equal(completed.runs.at(-1)?.id, repairedHere.id);
  assert.equal(hashFile(originalPath), originalDigest);
  git(root, 'clone', '--quiet', '--no-local', work, clean);
  assert.equal(git(clean, 'rev-parse', 'HEAD'), repairCommit);
  assert.equal(git(clean, 'status', '--porcelain'), '');
  assert.equal(existsSync(join(clean, 'artifacts')), false);
  installBuiltRuntime(clean);
  const passed = replay(clean, 'renamed', 0);
  const defect = replay(clean, 'renamed+wrong-heading', 1, 'check:greeting:wrong-text');
  run(clean, 1, 'diagnose', '--run', defect.id, '--harness', 'agy');
  assert.equal(git(clean, 'status', '--porcelain'), '');
  git(clean, 'revert', '--no-edit', repairCommit);
  assert.equal(git(clean, 'diff', '--name-only', originalCommit, 'HEAD'), '');
  const restored = replay(clean, 'good', 0);
  assert.equal(git(clean, 'status', '--porcelain'), '');
  return {
    originalCommit,
    repairCommit,
    missingControl: missing.id,
    abstention: abstained.id,
    original: failed.id,
    authorReplay: repairedHere.id,
    repaired: passed.id,
    defect: defect.id,
    rollback: restored.id,
  };
}

console.log(`Synthetic pilot evidence ${evidence}`);
let result: ReturnType<typeof exercise> | undefined;
try {
  result = exercise();
} finally {
  try {
    for (const [dir, name] of [
      [work, 'author'],
      [clean, 'replay'],
    ] as const) {
      const data = join(dir, 'artifacts');
      if (existsSync(data)) {
        checkExports(data);
        cpSync(data, join(evidence, name), { recursive: true });
        const seals = join(dir, '.runner');
        if (existsSync(seals)) cpSync(seals, join(evidence, name, '.runner'), { recursive: true });
      }
    }
    saveJson(join(evidence, 'pilot.json'), {
      status: result ? 'passed' : 'incomplete',
      durationMs: Date.now() - started,
      transport: 'synthetic',
      externalInferences: 0,
      simulatedDecisions: true,
      steps,
      result,
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
console.log('Synthetic pilot passed', result);

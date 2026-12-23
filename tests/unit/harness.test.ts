import { afterAll, describe, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  HarnessJob,
  sha256,
  validateReceipts,
  type ExpectedReceipt,
  type Harness,
  type HarnessRequest,
  type JobOptions,
  type Profile,
} from '../../src/authoring/harness';

// Non-networked stand-in for all three CLIs. Behaviour comes from $HOME/scenario.json.
const FAKE = `#!${process.execPath}
// HARNESS-SYNTHETIC-FIXTURE
import { appendFileSync, copyFileSync, readFileSync, readdirSync, writeFileSync, unlinkSync, existsSync } from 'node:fs';
import { join } from 'node:path';
const argv = process.argv.slice(2);
const home = process.env.HOME;
const scenario = JSON.parse(readFileSync(join(home, 'scenario.json'), 'utf8'));
if (argv[0] === '--version') {
  console.log('fake-cli ' + (scenario.version ?? '1.2.3'));
  process.exit(0);
}
const harness = home.split('/').at(-1);
const child = process.env.HARNESS_CHILD === '1';
const prompt = harness === 'agy' ? argv.at(-1) : await Bun.stdin.text();
appendFileSync(join(home, 'log.jsonl'), JSON.stringify({ argv, prompt, child, env: Object.keys(process.env) }) + '\\n');
const mode = (child ? scenario.child : scenario.coordinator)?.[harness] ?? 'ok';
const launchers = prompt.split('\\n').filter((line) => /\\/call-(codex|claude|agy)$/.test(line));
if (!child) writeFileSync(join(scenario.shared, 'launchers'), launchers.join('\\n'));
const call = async (path, extra = []) => {
  const proc = Bun.spawn([path, ...extra], { stdout: 'pipe' });
  const text = await new Response(proc.stdout).text();
  appendFileSync(join(home, 'peer.jsonl'), JSON.stringify({ code: await proc.exited, text }) + '\\n');
};
if (mode === 'denied') {
  console.error('permission denied');
  process.exit(1);
}
if (mode === 'sleep') await Bun.sleep(60_000);
if (mode === 'flood') console.log('x'.repeat(400_000));
if (mode === 'orphan') {
  const proc = Bun.spawn(['/bin/sleep', '60'], { stdout: 'inherit' });
  proc.unref();
  writeFileSync(join(scenario.shared, 'orphan'), String(proc.pid));
}
if (mode === 'recurse') {
  for (const path of readFileSync(join(scenario.shared, 'launchers'), 'utf8').split('\\n')) await call(path);
}
if (launchers.length && mode !== 'skip') {
  for (const path of launchers) await call(path, mode === 'args' ? ['--extra'] : []);
  if (mode === 'twice') await call(launchers[0]);
}
if (mode.startsWith('tamper-')) {
  const control = readdirSync(scenario.root).find((name) => name.startsWith('hc-'));
  const receipts = join(scenario.root, control, 'receipts');
  const file = join(receipts, readdirSync(receipts)[0]);
  const receipt = JSON.parse(readFileSync(file, 'utf8'));
  if (mode === 'tamper-delete') unlinkSync(file);
  if (mode === 'tamper-duplicate') copyFileSync(file, join(receipts, 'copy.json'));
  if (mode === 'tamper-mismatch') writeFileSync(file, JSON.stringify({ ...receipt, inputHash: 'other' }));
  if (mode === 'tamper-stale') {
    writeFileSync(join(receipts, 'old.json'), JSON.stringify({ ...receipt, jobId: 'old', invocationId: 'old' }));
  }
  if (mode === 'tamper-malformed') writeFileSync(join(receipts, 'bad.json'), '{');
}
const value = { answer: mode === 'wrong' ? 'nope' : harness + (child ? '-child' : '') };
const cost = scenario.cost ? { total_cost_usd: scenario.cost } : {};
if (harness === 'codex') {
  writeFileSync('final.json', JSON.stringify(value));
  console.log(JSON.stringify({ type: 'thread.started' }));
  if (mode === 'unexpected-tool') console.log(JSON.stringify({type:'item.completed',item:{type:'command_execution'}}));
  console.log(JSON.stringify({ type: mode === 'failed-turn' ? 'turn.failed' : 'turn.completed' }));
} else if (harness === 'claude') {
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, structured_output: value, tool_use: mode === 'unexpected-tool' ? [{}] : [], permission_denials: mode === 'tool-denied' ? [{}] : [], ...cost }));
} else {
  console.log(JSON.stringify({ status: 'SUCCESS', structured_output: value, warnings: mode === 'warning' ? ['plan mode had no effect'] : [] }));
}
`;

const temporary: string[] = [];
afterAll(() => temporary.forEach((path) => rmSync(path, { recursive: true, force: true })));

interface Scenario {
  coordinator?: Partial<Record<Harness, string>>;
  child?: Partial<Record<Harness, string>>;
  version?: string;
  cost?: number;
}

function setup(coordinator: Harness, scenario: Scenario = {}, options: Partial<JobOptions> = {}) {
  const base = mkdtempSync(join(tmpdir(), 'ht-'));
  temporary.push(base);
  const root = join(base, 'r');
  const executable = join(base, 'fake-cli');
  writeFileSync(executable, FAKE);
  chmodSync(executable, 0o700);
  Bun.spawnSync(['/bin/mkdir', root]);
  const profiles = {} as Record<Harness, Profile>;
  for (const harness of ['codex', 'claude', 'agy'] as const) {
    const home = join(base, harness);
    Bun.spawnSync(['/bin/mkdir', home]);
    writeFileSync(join(home, 'scenario.json'), JSON.stringify({ ...scenario, root, shared: base }));
    profiles[harness] = {
      kind: 'synthetic',
      executable,
      sha256: sha256(FAKE),
      version: '1.2.3',
      home,
      coordinatorPermissionArgs: (paths) => paths.map((path) => `--allow=command(${path})`),
    };
  }
  const job = new HarnessJob({ coordinator, profiles, root, ...options });
  const lines = (harness: Harness, file = 'log.jsonl') => {
    const path = join(base, harness, file);
    if (!existsSync(path)) return [];
    return readFileSync(path, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
  };
  return { job, base, root, profiles, lines };
}

const request = (peers: Harness[] = [], prompt = 'synthetic input'): HarnessRequest<string> => ({
  operation: 'diagnose',
  redactedPrompt: prompt,
  schema: { type: 'object', properties: { answer: { type: 'string' } } },
  validate: (value) => {
    const { answer } = value as { answer: string };
    if (answer === 'nope') throw new Error('outside the domain');
    return answer;
  },
  ...(peers.length ? { peers: peers.map((harness) => ({ harness })) } : {}),
});

describe('direct calls', () => {
  const expected: Record<Harness, string[]> = {
    codex: ['exec', '--no-subagents', 'read-only', '--output-schema', '-'],
    claude: ['-p', 'dontAsk', '--tools', '', '--strict-mcp-config', '--json-schema'],
    agy: ['--no-server', '--sandbox', '--json-schema', '-p', 'synthetic input'],
  };
  test.each(['codex', 'claude', 'agy'] as const)('%s returns a validated result', async (name) => {
    const { job, lines } = setup(name);
    const result = await job.run(request());
    expect(result).toMatchObject({ status: 'accepted', value: name });
    const [call] = lines(name);
    for (const argument of expected[name]) expect(call.argv).toContain(argument);
    expect(call.prompt).toBe('synthetic input');
    // Nothing is inherited from the controller's environment.
    expect(call.env).not.toContain('USER');
  });
});

describe('terminal directions', () => {
  const directions: [Harness, Harness][] = [
    ['codex', 'claude'],
    ['codex', 'agy'],
    ['claude', 'codex'],
    ['claude', 'agy'],
    ['agy', 'codex'],
    ['agy', 'claude'],
  ];
  test.each(directions)('%s calls %s through the supervisor', async (lead, peer) => {
    const { job, lines } = setup(lead);
    const result = await job.run(request([peer]));
    if (result.status !== 'accepted') throw new Error(`${result.reason}: ${result.detail}`);
    expect(result.peers).toHaveLength(1);
    expect(result.peers[0]).toMatchObject({ harness: peer, value: `${peer}-child` });
    expect(result.peers[0].receipt).toMatchObject({
      parentId: result.receipt.invocationId,
      inputHash: sha256('synthetic input'),
      exitCode: 0,
    });
    // The child is data-only and gets no launcher.
    const [child] = lines(peer);
    expect(child.child).toBe(true);
    expect(child.prompt).not.toContain('call-');
    const [own] = lines(lead);
    expect(own.argv.join(' ')).toContain(
      { codex: 'network_access=true', claude: 'Bash(/', agy: 'command(/' }[lead],
    );
  });

  test.each([
    ['skip', 'missing_receipt'],
    ['args', 'missing_receipt'],
    ['denied', 'denied'],
    ['twice', 'duplicate_invocation'],
    ['tamper-delete', 'missing_receipt'],
    ['tamper-duplicate', 'duplicate_receipt'],
    ['tamper-mismatch', 'mismatched_receipt'],
    ['tamper-stale', 'stale_receipt'],
    ['tamper-malformed', 'malformed_receipt'],
  ])('coordinator %s is unresolved: %s', async (mode, reason) => {
    const { job } = setup('claude', { coordinator: { claude: mode } });
    expect(await job.run(request(['codex']))).toMatchObject({ status: 'unresolved', reason });
  });

  test.each([
    ['codex', 'failed-turn', 'safety_warning'],
    ['claude', 'tool-denied', 'denied'],
    ['codex', 'unexpected-tool', 'safety_warning'],
    ['claude', 'unexpected-tool', 'safety_warning'],
    ['agy', 'warning', 'safety_warning'],
    ['codex', 'denied', 'denied'],
    ['codex', 'wrong', 'invalid_result'],
  ] as const)('child %s %s rejects the whole job', async (peer, mode, reason) => {
    const lead = peer === 'claude' ? 'codex' : 'claude';
    const { job } = setup(lead, { child: { [peer]: mode } });
    expect(await job.run(request([peer]))).toMatchObject({ status: 'unresolved', reason });
  });

  test('a child that delegates is refused', async () => {
    const { job, lines } = setup('claude', { child: { codex: 'recurse' } });
    expect(await job.run(request(['codex']))).toMatchObject({ reason: 'recursion' });
    expect(lines('codex', 'peer.jsonl')[0].code).toBe(1);
  });

  test('each peer contributes once per job', async () => {
    const { job, lines } = setup('claude');
    await job.run(request(['codex']));
    const again = await job.run(request(['codex'], 'another input'));
    expect(again).toMatchObject({ reason: 'duplicate_invocation' });
    expect(lines('codex')).toHaveLength(1);
  });
});

describe('bounds', () => {
  test('a hung child is killed and stops the job', async () => {
    const { job } = setup(
      'claude',
      { child: { codex: 'sleep' } },
      { limits: { childDeadlineMs: 500 } },
    );
    expect(await job.run(request(['codex']))).toMatchObject({ reason: 'timeout' });
    expect(await job.run(request([], 'next'))).toMatchObject({ reason: 'budget_exhausted' });
  });

  test.each([
    ['sleep', { totalDeadlineMs: 1_000 }, 'timeout'],
    ['flood', {}, 'output_limit'],
  ])('%s hits its ceiling', async (mode, limits, reason) => {
    const { job } = setup('codex', { coordinator: { codex: mode } }, { limits });
    expect(await job.run(request())).toMatchObject({ reason });
  });

  test('a grandchild does not outlive the call', async () => {
    const { job, base } = setup('codex', { coordinator: { codex: 'orphan' } });
    expect((await job.run(request())).status).toBe('accepted');
    const pid = Number(readFileSync(join(base, 'orphan'), 'utf8'));
    const limit = Date.now() + 1000;
    while (Date.now() < limit) {
      try {
        process.kill(pid, 0);
      } catch {
        break;
      }
      await Bun.sleep(10);
    }
    expect(() => process.kill(pid, 0)).toThrow();
  });

  test('blocks the same model request twice', async () => {
    const { job } = setup('claude');
    await job.run(request());
    expect(await job.run(request())).toMatchObject({ reason: 'duplicate_request' });
  });

  test('refuses the next distinct request after the invocation limit', async () => {
    const { job } = setup('claude', {}, { limits: { maxCoordinatorInvocations: 1 } });
    await job.run(request());
    expect(await job.run(request([], 'b'))).toMatchObject({ reason: 'budget_exhausted' });
  });

  test('rejects a call exceeding the spend ceiling', async () => {
    const { job } = setup('claude', { cost: 2 }, { limits: { maxCostUsd: 1 } });
    expect(await job.run(request())).toMatchObject({ reason: 'budget_exhausted' });
  });

  test('refuses a child deadline above 90 seconds', () => {
    expect(() => setup('claude', {}, { limits: { childDeadlineMs: 90_001 } })).toThrow();
  });
});

describe('profiles', () => {
  const run = (
    change: (profile: Profile) => Profile | undefined,
    options?: Partial<JobOptions>,
  ) => {
    const { profiles, root, lines } = setup('claude');
    const changed = change(profiles.claude);
    const job = new HarnessJob({
      coordinator: 'claude',
      profiles: changed ? { claude: changed } : {},
      root,
      ...options,
    });
    return job.run(request()).then((result) => ({ result, calls: lines('claude').length }));
  };
  const live = { hostGate: () => true, limits: { maxCostUsd: 1 } };

  test.each([
    ['no profile', () => undefined, {}, 'profile_disabled'],
    ['changed binary', (p: Profile) => ({ ...p, sha256: '0' }), {}, 'profile_invalid'],
    ['wrong version', (p: Profile) => ({ ...p, version: '9.9.9' }), {}, 'profile_invalid'],
    [
      'foreign credential',
      (p: Profile) => ({ ...p, env: { OPENAI_API_KEY: 'x' } }),
      {},
      'profile_invalid',
    ],
    [
      'live without a host gate',
      (p: Profile) => ({ ...p, kind: 'live' as const }),
      {},
      'host_isolation_unqualified',
    ],
    [
      'live with a personal HOME',
      (p: Profile) => ({ ...p, kind: 'live' as const, home: homedir() }),
      live,
      'profile_invalid',
    ],
  ])('%s never launches a model call', async (_name, change, options, reason) => {
    const { result, calls } = await run(change, options);
    expect(result).toMatchObject({ status: 'unresolved', reason });
    expect(calls).toBe(0);
  });

  test('agy cannot lead without qualified command rules', async () => {
    const { profiles, root } = setup('agy');
    delete profiles.agy.coordinatorPermissionArgs;
    const job = new HarnessJob({ coordinator: 'agy', profiles, root });
    expect(await job.run(request(['codex']))).toMatchObject({ reason: 'unsupported_direction' });
  });
});

// Cases a real run cannot produce: the supervisor itself would have to write them.
test('receipt validation rejects stale, late and mismatched receipts', () => {
  const expected: ExpectedReceipt = {
    jobId: 'j',
    parentId: 'p',
    invocationId: 'i',
    target: 'codex',
    operation: 'repair',
    inputHash: sha256('a'),
    schemaHash: sha256('b'),
  };
  const good = {
    ...expected,
    route: 'child',
    binaryVersion: '1.2.3',
    binarySha256: sha256('worker'),
    supervisor: { build: 'test', bunRevision: Bun.revision },
    elapsedMs: 10,
    model: 'unknown',
    costUsd: 'unknown',
    events: ['turn.completed'],
    status: 'completed',
    exitCode: 0,
    startedAt: 10,
    finishedAt: 20,
    diagnostics: [],
    result: 1,
    outputHash: sha256('1'),
  };
  const check = (change: object) => () =>
    validateReceipts([expected], [{ ...good, ...change }], { notBefore: 10, deadline: 20 });
  expect(check({})).not.toThrow();
  const cases: [object, string][] = [
    [{ startedAt: 9, elapsedMs: 11 }, 'stale_receipt'],
    [{ finishedAt: 21, elapsedMs: 11 }, 'late_receipt'],
    [{ target: 'agy' }, 'mismatched_receipt'],
    [{ schemaHash: sha256('z') }, 'mismatched_receipt'],
    [{ result: 2 }, 'mismatched_receipt'],
    [{ status: 'unresolved' }, 'denied'],
    [{ startedAt: undefined }, 'malformed_receipt'],
    [{ finishedAt: 1 }, 'malformed_receipt'],
    [{ binarySha256: undefined }, 'malformed_receipt'],
    [{ elapsedMs: -2 }, 'malformed_receipt'],
    [{ supervisor: null }, 'malformed_receipt'],
    [{ costUsd: -1 }, 'malformed_receipt'],
    [{ route: 'direct' }, 'malformed_receipt'],
    [{ diagnostics: ['warning'] }, 'denied'],
  ];
  for (const [change, code] of cases) {
    expect(check(change)).toThrow(expect.objectContaining({ code }));
  }
});

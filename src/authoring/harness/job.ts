import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { buildInvocation, parseCompletion } from './adapters';
import { CHILD_MARKER, writeLaunchers } from './launcher';
import { runProcess } from './process';
import { sha256, validateReceipts, type ExpectedReceipt } from './receipts';
import {
  HARNESSES,
  HarnessFailure,
  OPERATIONS,
  PILOT_LIMITS,
  type FailureCode,
  type Harness,
  type HarnessRequest,
  type HarnessResult,
  type Limits,
  type PeerResult,
  type Profile,
  type Receipt,
  type Route,
} from './types';

/** External host-isolation gate. It must return true for a live profile to launch. */
export type HostGate = (harness: Harness, route: Route) => boolean | Promise<boolean>;

export interface JobOptions {
  coordinator: Harness;
  /** Omitted harnesses are disabled. */
  profiles?: Partial<Record<Harness, Profile>>;
  hostGate?: HostGate;
  limits?: Partial<Limits>;
  /** Controller-owned parent of job directories. Keep it short: it holds a Unix socket. */
  root?: string;
  supervisorBuild?: string;
}

const BUDGET_FAILURES: FailureCode[] = ['budget_exhausted', 'timeout', 'output_limit'];
const SYNTHETIC_MARKER = 'HARNESS-SYNTHETIC-FIXTURE';
const SYSTEM_PATH = '/usr/bin:/bin';
const OWN_PROVIDER: Record<Harness, RegExp> = {
  codex: /^(OPENAI|CODEX)_/,
  claude: /^(ANTHROPIC|CLAUDE)_/,
  agy: /^(GEMINI|GOOGLE|ANTIGRAVITY)_/,
};

interface Child extends ExpectedReceipt {
  reference: string;
  prompt: string;
  used: boolean;
  allocatedAt: number;
  done?: Promise<Receipt>;
  written?: string;
}

/** One authoring job: a named coordinator, its budgets, receipts and owned processes. */
export class HarnessJob {
  readonly id = crypto.randomUUID();
  readonly limits: Limits;
  private readonly deadline: number;
  private readonly abort = new AbortController();
  private readonly requests = new Set<string>();
  private readonly calledPeers = new Set<Harness>();
  private invocations = 0;
  private knownCost = 0;
  private unknownCost = false;
  private exhausted?: HarnessFailure;
  private running?: Promise<unknown>;

  constructor(private readonly options: JobOptions) {
    const limits = { ...PILOT_LIMITS, ...options.limits };
    for (const [key, value] of Object.entries(limits)) {
      const ceiling = PILOT_LIMITS[key as keyof Limits];
      if (value === undefined) continue;
      if (!Number.isFinite(value) || value < 0 || (ceiling !== undefined && value > ceiling)) {
        throw new HarnessFailure('invalid_request', `limit ${key} is outside the pilot bounds`);
      }
    }
    this.limits = limits;
    this.deadline = Date.now() + limits.totalDeadlineMs;
  }

  /** Never throws for a model, process or receipt failure: it returns `unresolved`. */
  async run<T>(request: HarnessRequest<T>): Promise<HarnessResult<T>> {
    let control = '';
    const unresolved = (failure: HarnessFailure): HarnessResult<T> => ({
      status: 'unresolved',
      jobId: this.id,
      reason: failure.code,
      detail: failure.message,
      receiptsDir: control && join(control, 'receipts'),
    });
    if (this.running) {
      return unresolved(new HarnessFailure('duplicate_invocation', 'this job is already running'));
    }
    const work = (async () => {
      try {
        const schema = this.admit(request);
        const root = this.options.root ?? tmpdir();
        control = await mkdtemp(join(root, 'hc-'));
        await mkdir(join(control, 'receipts'), { mode: 0o700 });
        return await this.execute(request, schema, control);
      } catch (error) {
        const failure =
          error instanceof HarnessFailure
            ? error
            : new HarnessFailure('launch_failed', (error as Error).message);
        // A spent budget stops the whole job, not only this request.
        if (BUDGET_FAILURES.includes(failure.code)) {
          this.exhausted = failure;
        }
        return unresolved(failure);
      }
    })();
    this.running = work;
    try {
      return await work;
    } finally {
      this.running = undefined;
    }
  }

  /** Terminates every owned process tree and refuses further requests. */
  async close(): Promise<void> {
    this.exhausted ??= new HarnessFailure('budget_exhausted', 'job closed');
    this.abort.abort();
    await this.running;
  }

  private admit<T>(request: HarnessRequest<T>): string {
    const invalid = (detail: string) => new HarnessFailure('invalid_request', detail);
    if (process.env[CHILD_MARKER] !== undefined) {
      throw new HarnessFailure('recursion', 'a child cannot start a harness job');
    }
    if (this.exhausted) {
      throw new HarnessFailure('budget_exhausted', `job stopped: ${this.exhausted.message}`);
    }
    if (Date.now() >= this.deadline) throw new HarnessFailure('timeout', 'job deadline passed');
    if (this.invocations >= this.limits.maxCoordinatorInvocations) {
      throw new HarnessFailure('budget_exhausted', 'no invocations left');
    }
    if (!OPERATIONS.includes(request.operation)) throw invalid('unknown operation');
    if (!HARNESSES.includes(this.options.coordinator)) throw invalid('unknown coordinator');
    const peers = request.peers ?? [];
    const names = peers.map((peer) => peer.harness);
    if (names.some((name) => !HARNESSES.includes(name) || name === this.options.coordinator)) {
      throw invalid('peers must be other known harnesses');
    }
    if (new Set(names).size !== names.length || names.some((n) => this.calledPeers.has(n))) {
      throw new HarnessFailure('duplicate_invocation', 'each peer may contribute once per job');
    }
    for (const prompt of [request.redactedPrompt, ...peers.map((p) => p.redactedPrompt)]) {
      if (prompt === undefined) continue;
      if (!prompt || Buffer.byteLength(prompt) > this.limits.maxPromptBytes) {
        throw invalid('prompt is empty or too large');
      }
    }
    const schema = JSON.stringify(request.schema);
    if (Buffer.byteLength(schema) > this.limits.maxPromptBytes) throw invalid('schema too large');
    const key = sha256(JSON.stringify([request.operation, request.redactedPrompt, schema, peers]));
    if (this.requests.has(key)) {
      throw new HarnessFailure('duplicate_request', 'identical request: no progress is possible');
    }
    this.requests.add(key);
    return schema;
  }

  private async qualify(harness: Harness, route: Route): Promise<Profile> {
    const profile = this.options.profiles?.[harness];
    if (!profile) throw new HarnessFailure('profile_disabled', `${harness} has no profile`);
    const invalid = (detail: string) =>
      new HarnessFailure('profile_invalid', `${harness}: ${detail}`);
    if (!isAbsolute(profile.executable) || !isAbsolute(profile.home)) {
      throw invalid('executable and home must be absolute');
    }
    const foreign = Object.keys(profile.env ?? {}).filter((name) =>
      HARNESSES.some((other) => other !== harness && OWN_PROVIDER[other].test(name)),
    );
    if (foreign.length) throw invalid(`another provider's variables: ${foreign.join(', ')}`);
    // Launch the resolved path that was hashed, so a later symlink swap changes nothing.
    const executable = await realpath(profile.executable).catch(() => {
      throw invalid('binary is unreadable');
    });
    const binary = await readFile(executable);
    if (sha256(binary) !== profile.sha256) throw invalid('binary differs from the pinned hash');

    if (profile.kind === 'synthetic') {
      if (!binary.includes(SYNTHETIC_MARKER)) throw invalid('not a synthetic fixture');
    } else {
      if (!(await this.options.hostGate?.(harness, route))) {
        throw new HarnessFailure(
          'host_isolation_unqualified',
          `${harness} ${route} is not qualified on this host`,
        );
      }
      const home = await realpath(profile.home);
      if (home === (await realpath(homedir()))) throw invalid('live home is a personal HOME');
      if (this.limits.maxCostUsd === undefined) throw invalid('live use needs a spend ceiling');
    }

    const probe = await this.spawn(profile, [executable, '--version'], profile.home, 10_000);
    const version = probe.stdout.match(/\d+\.\d+\.\d+[\w.-]*/)?.[0];
    if (probe.exitCode !== 0 || version !== profile.version) {
      throw invalid(`version is ${version ?? 'unreadable'}, pinned ${profile.version}`);
    }
    return { ...profile, executable };
  }

  private spawn(
    profile: Profile,
    argv: string[],
    cwd: string,
    timeoutMs: number,
    extra: { stdin?: string; env?: Record<string, string> } = {},
  ) {
    return runProcess({
      argv,
      cwd,
      stdin: extra.stdin,
      env: { ...profile.env, PATH: SYSTEM_PATH, HOME: profile.home, TMPDIR: cwd, ...extra.env },
      timeoutMs: Math.min(timeoutMs, this.deadline - Date.now()),
      maxOutputBytes: this.limits.maxOutputBytes,
      signal: this.abort.signal,
    });
  }

  /** Runs one CLI and records what happened. Failures become an `unresolved` receipt. */
  private async invoke<T>(
    bound: ExpectedReceipt,
    profile: Profile,
    route: Route,
    prompt: string,
    schema: string,
    validate: (value: unknown) => T,
    signal: { launchers?: string[] } = {},
  ): Promise<{ receipt: Receipt; value?: T; failure?: HarnessFailure }> {
    const startedAt = Date.now();
    const receipt: Receipt = {
      ...bound,
      route,
      supervisor: {
        build: this.options.supervisorBuild ?? 'unbundled',
        bunRevision: Bun.revision,
      },
      binaryVersion: profile.version,
      binarySha256: profile.sha256,
      status: 'unresolved',
      exitCode: null,
      startedAt,
      finishedAt: startedAt,
      elapsedMs: 0,
      model: 'unknown',
      costUsd: 'unknown',
      events: [],
      diagnostics: [],
      outputHash: null,
      result: null,
    };
    let value: T | undefined;
    let failure: HarnessFailure | undefined;
    let cwd: string | undefined;
    try {
      cwd = await mkdtemp(join(this.options.root ?? tmpdir(), 'hw-'));
      const call = buildInvocation(bound.target, {
        executable: profile.executable,
        prompt,
        schema,
        launchers: signal.launchers,
        profile,
      });
      for (const [name, content] of Object.entries(call.files)) {
        await writeFile(join(cwd, name), content, { flag: 'wx' });
      }
      const output = await this.spawn(
        profile,
        call.argv,
        cwd,
        route === 'child' ? this.limits.childDeadlineMs : this.limits.totalDeadlineMs,
        { stdin: call.stdin, env: route === 'child' ? { [CHILD_MARKER]: '1' } : undefined },
      );
      receipt.exitCode = output.exitCode;
      if (output.exitCode !== 0) {
        const denied = /denied|not permitted|permission/i.test(output.stderr);
        throw new HarnessFailure(
          denied ? 'denied' : 'launch_failed',
          `${bound.target} exited ${output.exitCode}`,
        );
      }
      let resultFile: string | undefined;
      if (call.resultFile) {
        const file = Bun.file(join(cwd, call.resultFile));
        if (await file.exists()) {
          const stat = await lstat(join(cwd, call.resultFile));
          if (!stat.isFile() || stat.nlink !== 1)
            throw new HarnessFailure('malformed_output', 'invalid result file');
          if (file.size > this.limits.maxOutputBytes) {
            throw new HarnessFailure('output_limit', 'result file exceeded the ceiling');
          }
          resultFile = await file.text();
        }
      }
      const completion = parseCompletion(
        bound.target,
        output.stdout,
        output.stderr,
        resultFile,
        signal.launchers,
      );
      receipt.model = completion.model;
      receipt.events = completion.events;
      receipt.costUsd = completion.costUsd;
      this.spend(completion.costUsd);
      try {
        value = validate(completion.value);
      } catch (error) {
        throw new HarnessFailure('invalid_result', (error as Error).message);
      }
      receipt.result = completion.value;
      receipt.outputHash = sha256(JSON.stringify(completion.value));
      receipt.status = 'completed';
    } catch (error) {
      failure =
        error instanceof HarnessFailure
          ? error
          : new HarnessFailure('launch_failed', (error as Error).message);
      receipt.diagnostics.push(failure.code);
    } finally {
      if (cwd) await rm(cwd, { recursive: true, force: true });
    }
    receipt.finishedAt = Date.now();
    receipt.elapsedMs = receipt.finishedAt - startedAt;
    return { receipt, value, failure };
  }

  private spend(cost: number | 'unknown') {
    if (cost === 'unknown') {
      this.unknownCost = true;
      return;
    }
    this.knownCost += cost;
    if (this.limits.maxCostUsd !== undefined && this.knownCost > this.limits.maxCostUsd) {
      throw new HarnessFailure('budget_exhausted', 'spend ceiling exceeded');
    }
  }

  private async execute<T>(
    request: HarnessRequest<T>,
    schema: string,
    control: string,
  ): Promise<HarnessResult<T>> {
    const { coordinator } = this.options;
    const { operation, validate } = request;
    const peers = request.peers ?? [];
    const route: Route = peers.length ? 'coordinator' : 'direct';
    const invocationId = crypto.randomUUID();
    const schemaHash = sha256(schema);
    const receiptsDir = join(control, 'receipts');

    const profile = await this.qualify(coordinator, route);
    const childProfiles = new Map<Harness, Profile>();
    for (const peer of peers) {
      childProfiles.set(peer.harness, await this.qualify(peer.harness, 'child'));
    }

    const children: Child[] = peers.map((peer) => {
      const prompt = peer.redactedPrompt ?? request.redactedPrompt;
      return {
        jobId: this.id,
        parentId: invocationId,
        invocationId: crypto.randomUUID(),
        target: peer.harness,
        operation,
        inputHash: sha256(prompt),
        schemaHash,
        reference: crypto.randomUUID(),
        prompt,
        used: false,
        allocatedAt: Date.now(),
      };
    });
    const bound = (child: Child): ExpectedReceipt => ({
      jobId: child.jobId,
      parentId: child.parentId,
      invocationId: child.invocationId,
      target: child.target,
      operation: child.operation,
      inputHash: child.inputHash,
      schemaHash: child.schemaHash,
    });

    let violation: HarnessFailure | undefined;
    let open = true;
    const launch = async (child: Child): Promise<Receipt> => {
      const result = await this.invoke(
        bound(child),
        childProfiles.get(child.target)!,
        'child',
        child.prompt,
        schema,
        validate,
      );
      if (result.failure) {
        violation ??= result.failure;
        // An exhausted budget ends the job, so take the coordinator's tree down too.
        if (BUDGET_FAILURES.includes(result.failure.code)) this.abort.abort();
      }
      child.written = JSON.stringify(result.receipt);
      await writeFile(join(receiptsDir, `${child.invocationId}.json`), child.written, {
        flag: 'wx',
      });
      return result.receipt;
    };
    const supervise = async (body: unknown): Promise<Response> => {
      const { reference, child: nested } = body as { reference?: string; child?: boolean };
      const child = children.find((item) => item.reference === reference);
      const refuse = (failure: HarnessFailure) => {
        violation ??= failure;
        return Response.json({ ok: false, code: failure.code }, { status: 403 });
      };
      if (nested) return refuse(new HarnessFailure('recursion', 'a child tried to delegate'));
      if (!child || !open) {
        return refuse(new HarnessFailure('denied', 'unknown or expired launch reference'));
      }
      if (child.used) {
        return refuse(new HarnessFailure('duplicate_invocation', `${child.target} called twice`));
      }
      child.used = true;
      this.calledPeers.add(child.target);
      child.done = launch(child);
      const receipt = await child.done;
      return Response.json(
        receipt.status === 'completed'
          ? { ok: true, value: receipt.result }
          : { ok: false, code: receipt.diagnostics[0] },
        { status: receipt.status === 'completed' ? 200 : 502 },
      );
    };

    let server: { stop(force?: boolean): unknown } | undefined;
    let sockets: string | undefined;
    let launcherDir: string | undefined;
    try {
      let launchers: string[] | undefined;
      let prompt = request.redactedPrompt;
      if (children.length) {
        const root = this.options.root ?? tmpdir();
        sockets = await mkdtemp(join(root, 'hs-'));
        launcherDir = await mkdtemp(join(root, 'hl-'));
        const socket = join(sockets, 's');
        if (Buffer.byteLength(socket) > 100) {
          throw new HarnessFailure('invalid_request', 'job root is too long for a Unix socket');
        }
        server = Bun.serve({
          unix: socket,
          idleTimeout: 0,
          maxRequestBodySize: 1024,
          fetch: async (incoming) => {
            try {
              return await supervise(await incoming.json());
            } catch (error) {
              violation ??= new HarnessFailure('denied', (error as Error).message);
              return Response.json({ ok: false, code: 'denied' }, { status: 400 });
            }
          },
        });
        const paths = await writeLaunchers(
          launcherDir,
          socket,
          new Map(children.map((child) => [child.target, child.reference])),
        );
        launchers = [...paths.values()];
        prompt = [
          prompt,
          '',
          'Run each command below exactly once, with no arguments. Each prints a peer result.',
          ...launchers,
        ].join('\n');
      }

      this.invocations += 1;
      const own = await this.invoke(
        {
          jobId: this.id,
          parentId: this.id,
          invocationId,
          target: coordinator,
          operation,
          inputHash: sha256(prompt),
          schemaHash,
        },
        profile,
        route,
        prompt,
        schema,
        validate,
        { launchers },
      );
      await writeFile(join(control, 'coordinator.json'), JSON.stringify(own.receipt), {
        flag: 'wx',
      });
      // The coordinator has exited: a child still running now can only be late.
      open = false;
      const pending = children.filter((c) => c.done && !c.written);
      if (pending.length) this.abort.abort();
      await Promise.all(children.map((c) => c.done));
      if (pending.length) {
        this.exhausted = new HarnessFailure('late_receipt', 'child outlived its coordinator');
        throw own.failure ?? this.exhausted;
      }
      if (violation) throw violation;
      if (own.failure) throw own.failure;

      const receipts = await this.collect(receiptsDir, children);
      validateReceipts(children.map(bound), receipts, {
        notBefore: Math.min(...children.map((c) => c.allocatedAt)),
        deadline: this.deadline,
      });
      const results: PeerResult<T>[] = children.map((child) => {
        const receipt = receipts.find((r) => (r as Receipt).invocationId === child.invocationId);
        return {
          harness: child.target,
          value: validate((receipt as Receipt).result),
          receipt: receipt as Receipt,
        };
      });
      return {
        status: 'accepted',
        jobId: this.id,
        value: own.value as T,
        receipt: own.receipt,
        peers: results,
        costUsd: this.unknownCost ? 'unknown' : this.knownCost,
        receiptsDir,
      };
    } finally {
      open = false;
      server?.stop(true);
      if (launcherDir) {
        await chmod(launcherDir, 0o700);
        await rm(launcherDir, { recursive: true, force: true });
      }
      if (sockets) await rm(sockets, { recursive: true, force: true });
    }
  }

  /** Reads the receipt directory and insists it holds only what the supervisor wrote. */
  private async collect(directory: string, children: Child[]): Promise<unknown[]> {
    const receipts: unknown[] = [];
    for (const name of await readdir(directory)) {
      const file = await lstat(join(directory, name));
      if (!file.isFile() || file.nlink !== 1 || file.size > this.limits.maxOutputBytes * 2)
        throw new HarnessFailure('malformed_receipt', 'invalid receipt file');
      const text = await readFile(join(directory, name), 'utf8');
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new HarnessFailure('malformed_receipt', `${name} is not JSON`);
      }
      const owner = children.find((child) => name === `${child.invocationId}.json`);
      // Unknown or rewritten files go to validation, which names what is wrong with them.
      if (owner && owner.written !== text) {
        throw new HarnessFailure('mismatched_receipt', `${name} changed after it was written`);
      }
      receipts.push(parsed);
    }
    return receipts;
  }
}

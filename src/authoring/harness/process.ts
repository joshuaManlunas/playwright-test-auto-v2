import { HarnessFailure } from './types';

export interface ProcessResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

export interface ProcessOptions {
  argv: string[];
  cwd: string;
  env: Record<string, string>;
  stdin?: string;
  timeoutMs: number;
  maxOutputBytes: number;
  signal: AbortSignal;
}

/**
 * Runs one owned process tree: argv only, its own process group, a deadline and an output
 * ceiling. The whole group is killed on any stop, and again after a normal exit so that no
 * grandchild outlives the call.
 */
export async function runProcess(options: ProcessOptions): Promise<ProcessResult> {
  if (options.signal.aborted) throw new HarnessFailure('timeout', 'job already stopped');
  if (options.timeoutMs <= 0) throw new HarnessFailure('timeout', 'no time left');

  const child = spawn(options);
  let stopped: HarnessFailure | undefined;
  const killGroup = () => {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      // The group is already gone.
    }
  };
  const stop = (failure: HarnessFailure) => {
    stopped ??= failure;
    killGroup();
  };
  const readers: ReadableStreamDefaultReader<Uint8Array>[] = [];
  const read = async (stream: ReadableStream<Uint8Array>) => {
    const reader = stream.getReader();
    readers.push(reader);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > options.maxOutputBytes) {
        stop(new HarnessFailure('output_limit', 'process output exceeded the ceiling'));
        break;
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString('utf8');
  };

  const timer = setTimeout(
    () => stop(new HarnessFailure('timeout', `deadline of ${options.timeoutMs} ms passed`)),
    options.timeoutMs,
  );
  const onAbort = () => stop(new HarnessFailure('timeout', 'job stopped'));
  options.signal.addEventListener('abort', onAbort, { once: true });
  let drain: ReturnType<typeof setTimeout> | undefined;
  try {
    const output = Promise.all([read(child.stdout), read(child.stderr)]);
    await child.exited;
    killGroup();
    // A descendant that left the group could hold the pipes open forever.
    drain = setTimeout(() => readers.forEach((r) => void r.cancel().catch(() => {})), 1000);
    const [stdout, stderr] = await output;
    if (stopped) throw stopped;
    return { exitCode: child.exitCode, stdout, stderr };
  } finally {
    clearTimeout(timer);
    clearTimeout(drain);
    options.signal.removeEventListener('abort', onAbort);
    killGroup();
  }
}

function spawn(options: ProcessOptions) {
  try {
    return Bun.spawn(options.argv, {
      cwd: options.cwd,
      env: options.env,
      stdin: options.stdin === undefined ? 'ignore' : Buffer.from(options.stdin),
      stdout: 'pipe',
      stderr: 'pipe',
      detached: true,
    });
  } catch (error) {
    throw new HarnessFailure('launch_failed', (error as Error).message);
  }
}

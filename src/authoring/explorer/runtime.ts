/**
 * Trusted Bun / Playwright CLI runtime boundary.
 *
 * - Runs only the exact verified absolute Bun executable with approved flags.
 * - Never forwards --disallow-code-generation-from-strings=strict to Playwright.
 * - Never uses a shell; passes argument arrays directly to Bun.spawn.
 * - Isolates HOME, TMPDIR, PWTEST_DAEMON_SESSION_DIR, PWTEST_SOCKETS_DIR, and config inside owned directories.
 * - Verifies the spawned daemon executable and session via /bin/ps.
 * - Cleans up only owned session data, owned daemon PID, and owned temporary directories.
 */

import { browserFlags, PINNED_BUN_VERSION, PINNED_PLAYWRIGHT_VERSION } from '../../platform';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import {
  EXPLORER_CONFIG_FILENAME,
  ExplorerError,
  type CliCommandResult,
  type CliTransport,
  type DaemonVerification,
  type ExplorerOptions,
} from './types';

const SAFE_ENV_PATH = '/usr/bin:/bin:/usr/sbin:/sbin';
const MAX_SOCKET_BASE_BYTES = 60;

/**
 * Fixed, read-only page inspection adapter evaluated by the trusted controller.
 * Never returns input/password values or hidden element values.
 */
export const TRUSTED_PAGE_METADATA_FN = `() => {
  const isVisible = (el) => {
    if (!el || el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
    if (el.tagName === 'INPUT' && (el.getAttribute('type') || '').toLowerCase() === 'hidden') return false;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const labelFor = (el) => {
    const aria = el.getAttribute('aria-label');
    if (aria && aria.trim()) return aria.trim();
    if ('labels' in el && el.labels && el.labels.length > 0) {
      const text = Array.from(el.labels).map((l) => (l.textContent || '').trim()).filter(Boolean).join(' ');
      if (text) return text;
    }
    return (el.textContent || '').replace(/\\s+/g, ' ').trim() || null;
  };
  const forms = Array.from(document.querySelectorAll('form')).map((f) => ({
    id: f.id || null,
    ariaLabel: f.getAttribute('aria-label') || null,
  }));
  const controls = [];
  for (const el of Array.from(document.querySelectorAll('input, textarea, select, button, [role="alert"]'))) {
    const tag = el.tagName.toLowerCase();
    const explicitRole = (el.getAttribute('role') || '').toLowerCase();
    let role = null;
    if (explicitRole === 'alert') role = 'alert';
    else if (tag === 'button' || explicitRole === 'button') role = 'button';
    else if (tag === 'input' || tag === 'textarea' || tag === 'select') {
      const t = (el.getAttribute('type') || 'text').toLowerCase();
      if (t === 'hidden') continue;
      if (t === 'submit' || t === 'button' || t === 'reset') role = 'button';
      else role = 'textbox';
    }
    if (!role) continue;
    const form = el.closest('form');
    const isEditable = tag === 'input' || tag === 'textarea' || tag === 'select';
    controls.push({
      tag,
      role,
      inputType: tag === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : null,
      id: el.id || null,
      name: el.getAttribute('name') || null,
      testId: el.getAttribute('data-testid') || el.getAttribute('data-test') || null,
      label: labelFor(el),
      formId: form ? (form.id || null) : null,
      formAriaLabel: form ? (form.getAttribute('aria-label') || null) : null,
      disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true'),
      visible: isVisible(el),
      hasValue: role === 'textbox' && isEditable ? String(el.value || '').length > 0 : null,
      text: role === 'alert' ? (el.textContent || '').replace(/\\s+/g, ' ').trim() : null,
    });
  }
  return {
    url: location.href,
    title: document.title,
    forms,
    controls,
  };
}`;

/**
 * Generates the exact isolated Playwright CLI launcher config.
 * Explicitly enables Chromium sandbox and full headless Chromium.
 */
export function buildExplorerLauncherConfig(): {
  browser: {
    browserName: 'chromium';
    launchOptions: {
      channel: 'chromium';
      headless: true;
      chromiumSandbox: true;
    };
  };
} {
  return {
    browser: {
      browserName: 'chromium',
      launchOptions: {
        channel: 'chromium',
        headless: true,
        chromiumSandbox: true,
      },
    },
  };
}

/**
 * Verifies the exact pinned Bun executable and returns its revision + acceptable daemon executables.
 */
export function verifyBunRuntime(
  bunBin: string,
  expectedBunRevision?: string,
): { bunRevision: string; allowedDaemonExecutables: string[] } {
  if (typeof bunBin !== 'string' || !isAbsolute(bunBin)) {
    throw new ExplorerError(
      'RUNTIME_MISMATCH',
      `bunBin must be an absolute path; received ${String(bunBin)}`,
    );
  }
  if (!existsSync(bunBin)) {
    throw new ExplorerError('RUNTIME_MISMATCH', `bunBin does not exist: ${bunBin}`);
  }
  const proc = Bun.spawnSync([bunBin, '--revision'], {
    env: { PATH: SAFE_ENV_PATH, CI: '1' },
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 5_000,
  });
  if (!proc.success) {
    throw new ExplorerError('RUNTIME_MISMATCH', `Failed to read Bun revision from ${bunBin}`);
  }
  const revision = proc.stdout.toString().trim();
  if (!revision.startsWith(`${PINNED_BUN_VERSION}+`) && revision !== PINNED_BUN_VERSION) {
    throw new ExplorerError(
      'RUNTIME_MISMATCH',
      `Expected Bun ${PINNED_BUN_VERSION}, received ${revision}`,
      { bunBin, revision },
    );
  }
  if (expectedBunRevision && !revision.startsWith(expectedBunRevision)) {
    throw new ExplorerError(
      'RUNTIME_MISMATCH',
      `Bun revision ${revision} does not match expected ${expectedBunRevision}`,
      { bunBin, revision, expectedBunRevision },
    );
  }
  const allowed = new Set<string>([bunBin]);
  try {
    allowed.add(realpathSync(bunBin));
  } catch {
    // Keep bunBin only if realpath cannot resolve.
  }
  // If controller itself is running under the same pinned Bun version, allow its resolved execPath
  // (e.g. bun.native behind a version-manager shim).
  if (process.versions.bun === PINNED_BUN_VERSION && isAbsolute(process.execPath)) {
    allowed.add(process.execPath);
    try {
      allowed.add(realpathSync(process.execPath));
    } catch {
      // Ignore realpath failure.
    }
  }
  return { bunRevision: revision, allowedDaemonExecutables: [...allowed] };
}

/**
 * Verifies node_modules/playwright/cli.js exists and matches the pinned Playwright version.
 */
export function verifyPlaywrightCliEntry(repoRoot: string): {
  cliEntryPath: string;
  playwrightVersion: string;
} {
  if (typeof repoRoot !== 'string' || !isAbsolute(repoRoot)) {
    throw new ExplorerError('INVALID_OPTIONS', 'repoRoot must be an absolute path');
  }
  const pkgPath = join(repoRoot, 'node_modules', 'playwright', 'package.json');
  const cliEntryPath = join(repoRoot, 'node_modules', 'playwright', 'cli.js');
  if (!existsSync(pkgPath) || !existsSync(cliEntryPath)) {
    throw new ExplorerError(
      'PACKAGE_MISMATCH',
      `Missing bundled Playwright CLI at ${cliEntryPath}`,
    );
  }
  let parsed: { version?: unknown };
  try {
    parsed = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: unknown };
  } catch {
    throw new ExplorerError('PACKAGE_MISMATCH', `Could not parse ${pkgPath}`);
  }
  if (parsed.version !== PINNED_PLAYWRIGHT_VERSION) {
    throw new ExplorerError(
      'PACKAGE_MISMATCH',
      `Expected playwright@${PINNED_PLAYWRIGHT_VERSION}, found ${String(parsed.version)}`,
    );
  }
  return { cliEntryPath: realpathSync(cliEntryPath), playwrightVersion: parsed.version };
}

/**
 * Creates a sanitized, minimal environment allowlist for the Playwright CLI subprocess.
 * Never reads user config directories or inherits unrelated credentials/secrets.
 */
export function buildChildEnv(params: {
  homeDir: string;
  tmpDir: string;
  sessionDir: string;
  socketDir: string;
  browsersPath: string;
  lang?: string;
}): Record<string, string> {
  return {
    CI: '1',
    PATH: SAFE_ENV_PATH,
    HOME: params.homeDir,
    TMPDIR: params.tmpDir,
    LANG: params.lang ?? 'en_US.UTF-8',
    PLAYWRIGHT_BROWSERS_PATH: params.browsersPath,
    PWTEST_DAEMON_SESSION_DIR: params.sessionDir,
    PWTEST_SOCKETS_DIR: params.socketDir,
  };
}

/**
 * Validates that a daemon command line reported by /bin/ps belongs to the approved Bun runtime,
 * runs playwright-core cliDaemon.js, and matches the exact owned session ID.
 */
export function validateDaemonCommandLine(params: {
  commandLine: string;
  sessionId: string;
  pid: number;
  allowedDaemonExecutables: readonly string[];
  bunRevision: string;
  playwrightVersion: string;
}): DaemonVerification {
  const line = params.commandLine.trim();
  const matchedExecutable = params.allowedDaemonExecutables.find((execPath) =>
    line.startsWith(`${execPath} `),
  );
  if (!matchedExecutable) {
    throw new ExplorerError(
      'DAEMON_MISMATCH',
      `Daemon PID ${params.pid} is not running the approved Bun executable`,
      { pid: params.pid, sessionId: params.sessionId },
    );
  }
  const daemonNeedle = `/cliDaemon.js ${params.sessionId} `;
  const daemonEndNeedle = `/cliDaemon.js ${params.sessionId}`;
  if (!line.includes(daemonNeedle) && !line.endsWith(daemonEndNeedle)) {
    throw new ExplorerError(
      'DAEMON_MISMATCH',
      `Daemon PID ${params.pid} does not match owned cliDaemon session ${params.sessionId}`,
      { pid: params.pid, sessionId: params.sessionId },
    );
  }
  return {
    sessionId: params.sessionId,
    pid: params.pid,
    executableMatched: matchedExecutable,
    bunRevision: params.bunRevision,
    playwrightVersion: params.playwrightVersion,
    verifiedAt: new Date().toISOString(),
  };
}

function createOwnedSocketDir(socketBaseDir: string): string {
  if (!isAbsolute(socketBaseDir)) {
    throw new ExplorerError('INVALID_OPTIONS', 'socketBaseDir must be an absolute path');
  }
  if (Buffer.byteLength(socketBaseDir, 'utf8') > MAX_SOCKET_BASE_BYTES) {
    throw new ExplorerError(
      'INVALID_OPTIONS',
      `socketBaseDir is too long for Unix domain sockets: ${socketBaseDir}`,
    );
  }
  const dir = join(socketBaseDir, `pws-${crypto.randomUUID().slice(0, 8)}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

/**
 * Constructs the production CLI transport backed by Bun.spawn with exact approved runtime & flags.
 */
export function createBunCliTransport(options: ExplorerOptions): CliTransport {
  if (typeof options.attemptRoot !== 'string' || options.attemptRoot.trim() === '') {
    throw new ExplorerError('INVALID_OPTIONS', 'attemptRoot must be a non-empty path');
  }
  const workDir = resolve(options.attemptRoot);
  const repoRoot = resolve(options.repoRoot);
  const { bunRevision, allowedDaemonExecutables } = verifyBunRuntime(
    options.bunBin,
    options.expectedBunRevision,
  );
  const { cliEntryPath, playwrightVersion } = verifyPlaywrightCliEntry(repoRoot);

  const browsersPath = resolve(
    options.browsersPath ?? (process.env.PLAYWRIGHT_BROWSERS_PATH || join(repoRoot, '.browsers')),
  );
  const homeDir = join(workDir, 'home');
  const tmpDir = join(workDir, 'tmp');
  const sessionDir = join(workDir, 'sessions');
  const playwrightCliDir = join(workDir, '.playwright-cli');
  const configPath = join(workDir, EXPLORER_CONFIG_FILENAME);
  const socketDir = createOwnedSocketDir(options.socketBaseDir ?? '/tmp');

  mkdirSync(workDir, { recursive: true, mode: 0o700 });
  mkdirSync(homeDir, { recursive: true, mode: 0o700 });
  mkdirSync(tmpDir, { recursive: true, mode: 0o700 });
  mkdirSync(sessionDir, { recursive: true, mode: 0o700 });
  writeFileSync(configPath, JSON.stringify(buildExplorerLauncherConfig(), null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });

  const env = buildChildEnv({
    homeDir,
    tmpDir,
    sessionDir,
    socketDir,
    browsersPath,
  });

  const ownedPaths = [socketDir, sessionDir, homeDir, tmpDir, playwrightCliDir, configPath];

  return {
    bunRevision,
    playwrightVersion,
    allowedDaemonExecutables,
    sessionDir,
    socketDir,
    configPath,
    workDir,

    async runCli(
      sessionId: string,
      args: readonly string[],
      timeoutMs: number,
    ): Promise<CliCommandResult> {
      const cmd = [
        options.bunBin,
        ...browserFlags,
        cliEntryPath,
        'cli',
        `-s=${sessionId}`,
        ...args,
        '--json',
      ];
      const proc = Bun.spawn(cmd, {
        cwd: workDir,
        env,
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
        timeout: timeoutMs,
      });
      const [exitCode, stdout, stderr] = await Promise.all([
        proc.exited,
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
      ]);
      return { exitCode, stdout, stderr };
    },

    verifyDaemon(sessionId: string, pid: number): DaemonVerification {
      if (!Number.isSafeInteger(pid) || pid <= 0) {
        throw new ExplorerError('DAEMON_MISMATCH', `Invalid daemon PID: ${String(pid)}`);
      }
      const ps = Bun.spawnSync(['/bin/ps', '-ww', '-p', String(pid), '-o', 'command='], {
        env: { PATH: SAFE_ENV_PATH, CI: '1' },
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
        timeout: 5_000,
      });
      if (!ps.success) {
        throw new ExplorerError(
          'DAEMON_MISMATCH',
          `Could not inspect daemon PID ${pid} via /bin/ps`,
          { pid, sessionId },
        );
      }
      return validateDaemonCommandLine({
        commandLine: ps.stdout.toString(),
        sessionId,
        pid,
        allowedDaemonExecutables,
        bunRevision,
        playwrightVersion,
      });
    },

    isProcessAlive(pid: number): boolean {
      if (!Number.isSafeInteger(pid) || pid <= 0) return false;
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    },

    stopOwnedDaemonProcess(pid: number): boolean {
      if (!Number.isSafeInteger(pid) || pid <= 0) return true;
      if (!this.isProcessAlive(pid)) return true;
      try {
        process.kill(pid, 'SIGTERM');
      } catch {
        return !this.isProcessAlive(pid);
      }
      return !this.isProcessAlive(pid);
    },

    cleanupOwnedPaths(): { removedPaths: string[]; errors: string[] } {
      const removedPaths: string[] = [];
      const errors: string[] = [];
      for (const path of ownedPaths) {
        try {
          if (existsSync(path)) {
            rmSync(path, { recursive: true, force: true });
            removedPaths.push(path);
          }
        } catch (err) {
          errors.push(
            `Failed to remove ${path}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
      return { removedPaths, errors };
    },
  };
}

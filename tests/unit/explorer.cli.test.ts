import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  ExplorerController,
  PINNED_BUN_VERSION,
  PINNED_PLAYWRIGHT_VERSION,
  withExplorer,
} from '../../src/authoring/explorer';

const REPO_ROOT = resolve(import.meta.dir, '../..');
const BROWSERS_PATH = process.env.PLAYWRIGHT_BROWSERS_PATH ?? resolve(REPO_ROOT, '.browsers');
const HAS_REAL_RUNTIME =
  existsSync(join(REPO_ROOT, 'node_modules/playwright/cli.js')) &&
  existsSync(BROWSERS_PATH) &&
  process.versions.bun === PINNED_BUN_VERSION;

function startSyntheticServer() {
  return Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === '/login') {
        const variant = url.searchParams.get('variant') ?? 'default';
        const buttonLabel = variant === 'renamed' ? 'Log in' : 'Sign In';
        const extraButton =
          variant === 'dup' ? `<button type="submit">${buttonLabel}</button>` : '';
        return new Response(
          `<!doctype html>
<html>
  <head><title>Sign In | Synthetic Pilot Banner</title></head>
  <body>
    <p>Unapproved internal copy that must be redacted</p>
    <form id="login-form">
      <label for="email">Email address</label>
      <input id="email" name="email" type="email" value="prefilled@example.invalid">
      <label for="password">Password</label>
      <input id="password" name="password" type="password" value="never-leak-this-secret">
      <input type="hidden" name="csrf" value="hidden-csrf-token">
      <button type="submit">${buttonLabel}</button>
      ${extraButton}
    </form>
    <div id="result"></div>
    <script>
      document.getElementById('login-form').addEventListener('submit', (event) => {
        event.preventDefault();
        const email = document.getElementById('email').value;
        const pass = document.getElementById('password').value;
        const out = document.getElementById('result');
        if (!email) out.innerHTML = '<div role="alert">Email is required</div>';
        else if (!pass) out.innerHTML = '<div role="alert">Password is required</div>';
        else out.innerHTML = '<div role="alert">Invalid email or password</div>';
      });
    </script>
  </body>
</html>`,
          { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } },
        );
      }
      return new Response('not found', { status: 404 });
    },
  });
}

if (!HAS_REAL_RUNTIME)
  throw new Error('Install the pinned Bun, Playwright and browsers for explorer tests');
describe('explorer real Playwright 1.66.1 CLI integration', () => {
  let server: ReturnType<typeof startSyntheticServer>;
  let origin: string;
  let tempRoot: string;

  beforeAll(() => {
    server = startSyntheticServer();
    origin = `http://127.0.0.1:${server.port}`;
    tempRoot = mkdtempSync(join(tmpdir(), 'explorer-cli-'));
  });

  afterAll(() => {
    server.stop(true);
    rmSync(tempRoot, { recursive: true, force: true });
  });

  it('opens Chromium under verified Bun daemon, redacts secrets, clears prefilled form, proves Email is required, and cleans up', async () => {
    const attemptRoot = join(tempRoot, 'attempt-default');
    const { result, cleanup } = await withExplorer(
      {
        origin,
        attemptRoot,
        bunBin: process.execPath,
        repoRoot: REPO_ROOT,
        browsersPath: BROWSERS_PATH,
        fixtures: { 'member.email': 'synthetic@example.invalid' },
      },
      async (explorer) => {
        await explorer.open('/login');
        return explorer.proveClearedFormSubmit();
      },
    );

    expect(result.proven).toBe(true);
    expect(result.daemon.bunRevision.startsWith(`${PINNED_BUN_VERSION}+`)).toBe(true);
    expect(result.daemon.playwrightVersion).toBe(PINNED_PLAYWRIGHT_VERSION);
    expect(result.initialPrefilled).toEqual({ email: true, password: true });
    expect(result.clearedVerified).toEqual({ email: true, password: true });
    expect(result.form.id).toBe('login-form');
    expect(result.form.isUnique).toBe(true);
    expect(result.controls.email.identity.locator).toEqual({
      by: 'label',
      text: 'Email address',
      within: 'form#login-form',
    });
    expect(result.controls.password.sensitive).toBe(true);
    expect(result.controls.submit.identity.locator).toEqual({
      by: 'role',
      role: 'button',
      name: 'Sign In',
      within: 'form#login-form',
    });
    expect(result.alert.text).toBe('Email is required');

    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('never-leak-this-secret');
    expect(serialized).not.toContain('prefilled@example.invalid');
    expect(serialized).not.toContain('hidden-csrf-token');
    expect(serialized).not.toContain('Unapproved internal copy');
    expect(serialized).not.toContain('Synthetic Pilot Banner');

    expect(cleanup.ok).toBe(true);
    expect(cleanup.sessionClosed).toBe(true);
    expect(cleanup.daemonStopped).toBe(true);
    expect(existsSync(join(attemptRoot, 'sessions'))).toBe(false);
    expect(existsSync(join(attemptRoot, 'explorer.json'))).toBe(false);
    expect(existsSync(join(attemptRoot, '.playwright-cli'))).toBe(false);
  }, 30_000);

  it('writes a sandboxed Chromium configuration for the actual CLI session', async () => {
    const attemptRoot = join(tempRoot, 'launch-config');
    await withExplorer(
      {
        origin,
        attemptRoot,
        bunBin: process.execPath,
        repoRoot: REPO_ROOT,
        browsersPath: BROWSERS_PATH,
      },
      async (explorer) => {
        await explorer.open('/login');
        const config = await Bun.file(join(attemptRoot, 'explorer.json')).json();
        expect(config.browser.launchOptions).toMatchObject({
          channel: 'chromium',
          chromiumSandbox: true,
        });
      },
    );
  }, 30_000);

  it('rejects off-origin goto and guarantees cleanup on failure', async () => {
    const attemptRoot = join(tempRoot, 'attempt-scope');
    const explorer = new ExplorerController({
      origin,
      attemptRoot,
      bunBin: process.execPath,
      repoRoot: REPO_ROOT,
      browsersPath: BROWSERS_PATH,
    });
    try {
      const obs = await explorer.open('/login');
      await expect(
        explorer.act({
          op: 'goto',
          observationId: obs.observationId,
          path: 'https://example.com/',
        }),
      ).rejects.toMatchObject({ code: 'OUT_OF_SCOPE_URL' });
    } finally {
      const cleanup = await explorer.close();
      expect(cleanup.ok).toBe(true);
      expect(cleanup.daemonStopped).toBe(true);
    }
  }, 30_000);

  it('removes a detached Chromium session on cancellation', async () => {
    const attemptRoot = join(tempRoot, 'cancel');
    const params = { origin, attemptRoot, repoRoot: REPO_ROOT, browsersPath: BROWSERS_PATH };
    const script = `
      import {withExplorer} from ${JSON.stringify(join(REPO_ROOT, 'src/authoring/explorer/index.ts'))};
      const timeout = setTimeout(()=>process.exit(3),20000);
      try {
        await withExplorer({... ${JSON.stringify(params)},bunBin:process.execPath},async ex=>{
          await ex.open('/login');
          console.log(ex.daemon.pid);
          return new Promise(()=>{});
        });
      }catch(error){if(error.code!=='SESSION_CLOSED')throw error;}
      finally{clearTimeout(timeout);}
    `;
    const child = Bun.spawn(
      [
        process.execPath,
        '--no-env-file',
        '--no-install',
        '--no-macros',
        '--no-addons',
        '-e',
        script,
      ],
      { cwd: REPO_ROOT, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', timeout: 25000 },
    );
    const chunk = await child.stdout.getReader().read();
    const pid = Number(new TextDecoder().decode(chunk.value).trim());
    expect(Number.isSafeInteger(pid) && pid > 0).toBe(true);
    child.kill('SIGTERM');
    expect(await child.exited, await new Response(child.stderr).text()).toBe(0);
    expect(() => process.kill(pid, 0)).toThrow();
    expect(existsSync(join(attemptRoot, 'sessions'))).toBe(false);
    expect(existsSync(join(attemptRoot, 'home'))).toBe(false);
  }, 30000);

  it('handles --disallow-code-generation-from-strings=strict in the controller process while launching Playwright cleanly', async () => {
    const attemptRoot = join(tempRoot, 'attempt-strict-flag');
    const probeScript = `
      import { withExplorer } from ${JSON.stringify(join(REPO_ROOT, 'src/authoring/explorer/index.ts'))};
      const { result, cleanup } = await withExplorer(
        {
          origin: ${JSON.stringify(origin)},
          attemptRoot: ${JSON.stringify(attemptRoot)},
          bunBin: process.execPath,
          repoRoot: ${JSON.stringify(REPO_ROOT)},
          browsersPath: ${JSON.stringify(BROWSERS_PATH)},
        },
        async (explorer) => {
          await explorer.open('/login');
          return explorer.proveClearedFormSubmit();
        },
      );
      console.log(JSON.stringify({ proven: result.proven, alert: result.alert.text, cleanupOk: cleanup.ok }));
    `;
    const proc = Bun.spawn(
      [
        process.execPath,
        '--no-env-file',
        '--no-install',
        '--no-macros',
        '--no-addons',
        '--disallow-code-generation-from-strings=strict',
        '-e',
        probeScript,
      ],
      {
        cwd: REPO_ROOT,
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
        timeout: 30_000,
      },
    );
    const [exitCode, stdout, stderr] = await Promise.all([
      proc.exited,
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ]);
    expect(exitCode, stderr).toBe(0);
    expect(JSON.parse(stdout.trim())).toEqual({
      proven: true,
      alert: 'Email is required',
      cleanupOk: true,
    });
  }, 30_000);
});

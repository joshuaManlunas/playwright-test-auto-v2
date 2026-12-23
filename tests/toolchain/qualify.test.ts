// Negative checks for the protected launcher, run by `./bin/runner qualify-toolchain`.
// Each probe works in a disposable copy of the toolchain under /tmp; the real root is only read.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

const REAL = join(import.meta.dir, '../..');
const TIMEOUT = 120_000;
const base = mkdtempSync('/tmp/pwq.');
afterAll(() => rmSync(base, { recursive: true, force: true }));

// Controller stand-in: each subcommand observes one property of the dispatched process.
const CLI = `export {};
const [op, ...rest] = process.argv.slice(2);
if (op === 'probe') {
  let codegen = 'allowed';
  try {
    new Function('return 1')();
  } catch (error) {
    codegen = (error as Error).name;
  }
  console.log(JSON.stringify({
    argv: [op, ...rest],
    env: process.env,
    cwd: process.cwd(),
    execPath: process.execPath,
    execArgv: process.execArgv,
    codegen,
    stdin: await Bun.stdin.text(),
  }));
}
if (op === 'fail') process.exit(7);
if (op === 'absent') await import(rest[0]!);
if (op === 'hang') {
  const sleeper = Bun.spawn(['/bin/sleep', '60']);
  console.log(JSON.stringify({ pid: process.pid, sleeper: sleeper.pid, home: process.env.HOME }));
  await sleeper.exited;
}
`;

function write(root: string, path: string, content: string, mode?: number) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
  if (mode) chmodSync(join(root, path), mode);
}

/** A trusted root containing the real launcher and a minimal project. */
function project(name: string) {
  const root = join(base, name);
  for (const path of ['bin/runner', 'scripts/toolchain', 'bunfig.toml', '.bun-version']) {
    cpSync(join(REAL, path), join(root, path), { recursive: true });
  }
  symlinkSync(join(REAL, 'node_modules'), join(root, 'node_modules'));
  cpSync(join(REAL, 'tsconfig.json'), join(root, 'tsconfig.json'));
  write(root, 'package.json', '{ "name": "probe", "private": true }\n');
  write(root, 'bun.lock', '{}\n');
  write(root, 'src/cli.ts', CLI);
  return root;
}

interface Run {
  env?: Record<string, string>;
  stdin?: string;
}

function launch(root: string, args: string[], { env = {}, stdin = '' }: Run = {}) {
  const result = Bun.spawnSync([join(root, 'bin/runner'), ...args], {
    cwd: base,
    env: { HOME: process.env.HOME!, BUN_BIN: process.execPath, ...env },
    stdin: Buffer.from(stdin),
    timeout: TIMEOUT,
  });
  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
    output: `${result.stdout}${result.stderr}`,
  };
}

/** A script that leaves a marker if anything ever executes it. */
const tripwire = (marker: string) => `#!/bin/sh\n: > '${marker}'\n`;

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

let built: string;
beforeAll(() => {
  built = project('built');
  const build = launch(built, ['build']);
  expect(build.output).not.toContain('runner:');
  expect(build.code).toBe(0);
}, TIMEOUT);

describe('startup', () => {
  test(
    'gives the controller a clean environment, exact argv, stdio and strict flags',
    () => {
      const marker = join(base, 'inherited');
      write(built, '.env', 'RUNNER_MARKER=from-env-file\n');
      write(base, 'preload.sh', tripwire(marker), 0o755);
      const args = ['probe', 'a b', '', '--', '--env-file=x', '$(id)', "'q'"];
      const run = launch(built, args, {
        stdin: 'piped',
        env: {
          RUNNER_MARKER: 'inherited',
          BUN_OPTIONS: '--preload=/nonexistent.ts',
          NODE_OPTIONS: '--require=/nonexistent.js',
          BASH_ENV: join(base, 'preload.sh'),
          ENV: join(base, 'preload.sh'),
          'BASH_FUNC_cd%%': `() { : > '${marker}'; }`,
          RUNNER_BUILD_ID: 'forged',
        },
      });
      rmSync(join(built, '.env'));
      expect(run.stderr).toBe('');
      const seen = JSON.parse(run.stdout);
      expect(seen.argv).toEqual(args);
      expect(seen.stdin).toBe('piped');
      expect(seen.codegen).toBe('EvalError');
      expect(seen.cwd).toEndWith('/built');
      for (const flag of ['--no-env-file', '--no-install', '--no-macros', '--no-addons']) {
        expect(seen.execArgv).toContain(flag);
      }
      // macOS adds __CF_USER_TEXT_ENCODING to every process.
      const keys = Object.keys(seen.env).filter((key) => key !== '__CF_USER_TEXT_ENCODING');
      expect(keys.sort()).toEqual([
        'CI',
        'HOME',
        'LANG',
        'PATH',
        'PLAYWRIGHT_BROWSERS_PATH',
        'RUNNER_BUILD_ID',
        'RUNNER_BUN_REVISION',
        'RUNNER_BUN_SHA256',
        'RUNNER_COMMIT',
        'TMPDIR',
      ]);
      expect(seen.env.PATH).toBe('/nonexistent');
      expect(seen.env.RUNNER_BUILD_ID).toMatch(/^[0-9a-f]{64}$/);
      expect(seen.env.RUNNER_COMMIT).toBe('unknown');
      expect(seen.env.HOME).toStartWith('/tmp/pwr.');
      expect(existsSync(seen.env.HOME)).toBe(false);
      expect(existsSync(marker)).toBe(false);
    },
    TIMEOUT,
  );

  test(
    'never runs a substitute found on PATH or in node_modules/.bin',
    () => {
      const marker = join(base, 'shadow');
      const shim = join(base, 'shim');
      for (const name of ['bun', 'env', 'git', 'shasum', 'uname', 'mktemp', 'rm', 'mkdir']) {
        write(shim, name, tripwire(marker), 0o755);
      }
      const run = launch(built, ['probe'], { env: { PATH: shim } });
      expect(run.code).toBe(0);
      expect(existsSync(marker)).toBe(false);
    },
    TIMEOUT,
  );

  test('refuses an unapproved runtime before executing it', () => {
    const marker = join(base, 'wrong-runtime');
    const fake = join(base, 'fake-bun');
    write(base, 'fake-bun', tripwire(marker), 0o755);
    for (const [bin, reason] of [
      [fake, 'digest is not approved'],
      ['bun', 'must be an absolute path'],
      [join(base, 'no-such-bun'), 'not found'],
    ] as const) {
      const run = launch(built, ['probe'], { env: { BUN_BIN: bin } });
      expect(run.code).not.toBe(0);
      expect(run.stderr).toContain(reason);
    }
    expect(existsSync(marker)).toBe(false);
  });

  test('rejects bad operations and arguments to build operations', () => {
    for (const args of [[], ['Build'], ['--help'], ['../x'], ['build', '--force']]) {
      expect(launch(built, args).code).toBe(2);
    }
  });
});

describe('build binding', () => {
  test(
    'blocks dispatch on drift but not on scenario changes',
    () => {
      write(built, 'scenarios/new.test.md', 'data\n');
      expect(launch(built, ['probe']).code).toBe(0);
      const drifts: [string, string][] = [
        ['src/cli.ts', '\n// edited'],
        ['dist/cli.js', '\n// tampered'],
        ['dist/extra.js', 'planted'],
        ['src/added.ts', 'export {};'],
        ['bun.lock', '\n'],
        ['bin/runner', '\n# edited'],
      ];
      for (const [path, addition] of drifts) {
        const file = join(built, path);
        const before = existsSync(file) ? readFileSync(file) : undefined;
        appendFileSync(file, addition);
        const run = launch(built, ['probe']);
        if (before) writeFileSync(file, before);
        else rmSync(file);
        expect(run.code, path).toBe(1);
        expect(run.stderr, path).toContain(`stale or altered (${path})`);
        expect(run.stdout, path).toBe('');
      }
      write(built, '.bun-version', '1.4.0\n');
      expect(launch(built, ['probe']).stderr).toContain('.bun-version does not match');
      write(built, '.bun-version', '1.5.0\n');
    },
    TIMEOUT,
  );

  test(
    'produces no dist and no dispatch after a type error or missing import',
    () => {
      const root = project('broken');
      expect(launch(root, ['probe']).stderr).toContain('no build manifest');
      for (const [source, reason] of [
        ["const n: number = 'no';\nexport { n };\n", 'TS2322'],
        ["import './missing';\n", 'missing'],
      ] as const) {
        expect(launch(root, ['build']).code).toBe(0);
        write(root, 'src/cli.ts', source);
        const build = launch(root, ['build']);
        expect(build.code).not.toBe(0);
        expect(build.output).toContain(reason);
        expect(existsSync(join(root, 'dist/cli.js'))).toBe(false);
        expect(launch(root, ['probe']).code).not.toBe(0);
        write(root, 'src/cli.ts', CLI);
      }
    },
    TIMEOUT,
  );

  test(
    'fails a missing runtime import without asking the registry',
    async () => {
      let requests = 0;
      const registry = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        fetch: () => {
          requests++;
          return new Response('no', { status: 404 });
        },
      });
      const root = project('noinstall');
      rmSync(join(root, 'node_modules'));
      mkdirSync(join(root, 'node_modules'));
      for (const dep of ['@types', 'bun-types', 'undici-types', 'typescript']) {
        symlinkSync(join(REAL, 'node_modules', dep), join(root, 'node_modules', dep));
      }
      cpSync(
        join(REAL, 'node_modules/playwright-core'),
        join(root, 'node_modules/playwright-core'),
        { recursive: true },
      );
      symlinkSync(join(REAL, 'node_modules/@typescript'), join(root, 'node_modules/@typescript'));
      write(
        root,
        'bunfig.toml',
        `env = false\n[install]\nauto = "disable"\nregistry = "${registry.url}"\n`,
      );
      expect(launch(root, ['build']).code).toBe(0);
      // Spawned asynchronously so the registry can answer if it is ever asked.
      const run = Bun.spawn([join(root, 'bin/runner'), 'absent', 'pwq-no-such-package'], {
        env: { BUN_BIN: process.execPath },
        stdout: 'pipe',
        stderr: 'pipe',
      });
      expect(await run.exited).not.toBe(0);
      expect(await new Response(run.stderr).text()).toContain('pwq-no-such-package');
      expect(requests).toBe(0);
      write(root, 'node_modules/playwright-core/cli.js', '// changed runtime');
      expect(launch(root, ['probe']).stderr).toContain(
        'stale or altered (node_modules/playwright-core/cli.js)',
      );
      await registry.stop(true);
    },
    TIMEOUT,
  );
});

describe('install', () => {
  test(
    'fails on dependency drift without touching the lock and runs no hooks',
    () => {
      const root = project('install');
      const marker = join(base, 'hook');
      rmSync(join(root, 'node_modules'));
      const hook = `/bin/sh -c ": > '${marker}'"`;
      for (const name of ['dep', 'other']) {
        write(
          root,
          `${name}/package.json`,
          JSON.stringify({ name, version: '1.0.0', scripts: { postinstall: hook } }),
        );
      }
      const manifest = (dependencies: Record<string, string>) =>
        write(
          root,
          'package.json',
          JSON.stringify({
            name: 'probe',
            private: true,
            scripts: { preinstall: hook, postinstall: hook },
            dependencies,
            trustedDependencies: Object.keys(dependencies),
          }),
        );
      manifest({ dep: 'file:./dep' });
      // Create the lock the way a trusted update would, then install through the launcher.
      rmSync(join(root, 'bun.lock'));
      const lock = Bun.spawnSync(
        [process.execPath, 'install', '--lockfile-only', '--ignore-scripts'],
        { cwd: root, env: { HOME: join(base, 'lock-home') } },
      );
      expect(lock.exitCode).toBe(0);
      const locked = readFileSync(join(root, 'bun.lock'), 'utf8');
      expect(launch(root, ['install']).code).toBe(0);
      expect(existsSync(join(root, 'node_modules/dep/package.json'))).toBe(true);

      manifest({ dep: 'file:./dep', other: 'file:./other' });
      const drift = launch(root, ['install']);
      expect(drift.code).not.toBe(0);
      expect(drift.output).toContain('frozen');
      expect(readFileSync(join(root, 'bun.lock'), 'utf8')).toBe(locked);
      expect(existsSync(marker)).toBe(false);
    },
    TIMEOUT,
  );
});

describe('supervision', () => {
  test(
    'propagates the controller exit status',
    () => {
      expect(launch(built, ['fail']).code).toBe(7);
    },
    TIMEOUT,
  );

  test(
    'on a signal kills the process group, removes the job home and exits 128+n',
    async () => {
      for (const [signal, code] of [
        ['SIGTERM', 143],
        ['SIGINT', 130],
        ['SIGHUP', 129],
      ] as const) {
        const run = Bun.spawn([join(built, 'bin/runner'), 'hang'], {
          env: { BUN_BIN: process.execPath },
          stdout: 'pipe',
        });
        const first = await run.stdout.getReader().read();
        const { pid, sleeper, home } = JSON.parse(new TextDecoder().decode(first.value));
        run.kill(signal);
        expect(await run.exited, signal).toBe(code);
        const deadline = Date.now() + 1500;
        while ((alive(pid) || alive(sleeper) || existsSync(home)) && Date.now() < deadline)
          await Bun.sleep(10);
        expect([alive(pid), alive(sleeper), existsSync(home)], signal).toEqual([
          false,
          false,
          false,
        ]);
      }
    },
    TIMEOUT,
  );
});

describe('unit test gate', () => {
  test(
    'accepts only a run where every test file executes and nothing is skipped',
    () => {
      const header = "import { test } from 'bun:test';\n";
      const pass = `${header}test('ok', () => {});\n`;
      const cases: [string, Record<string, string>, boolean][] = [
        ['all run', { 'a.test.ts': pass }, true],
        ['skip', { 'a.test.ts': `${pass}test.skip('s', () => {});\n` }, false],
        ['todo', { 'a.test.ts': `${pass}test.todo('t');\n` }, false],
        ['only', { 'a.test.ts': `${pass}test.only('o', () => {});\n` }, false],
        ['failure', { 'a.test.ts': `${header}test('no', () => { throw 1; });\n` }, false],
        ['idle file', { 'a.test.ts': pass, 'b.test.ts': 'export {};\n' }, false],
        ['empty', {}, false],
      ];
      const root = project('units');
      for (const [name, files, ok] of cases) {
        rmSync(join(root, 'tests'), { recursive: true, force: true });
        mkdirSync(join(root, 'tests/unit'), { recursive: true });
        for (const [file, body] of Object.entries(files)) write(root, `tests/unit/${file}`, body);
        const run = launch(root, ['test-unit']);
        expect(run.code === 0, `${name}: ${run.output}`).toBe(ok);
      }
      expect(readdirSync(join(root, 'tests/unit'))).toEqual([]);
    },
    TIMEOUT,
  );
});

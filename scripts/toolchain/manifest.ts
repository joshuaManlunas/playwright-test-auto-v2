// Binds dist/ to the trusted inputs it was built from. `write` runs after a build; `verify` runs
// before every dispatch and prints the build ID. Scenario data and git HEAD are deliberately
// absent: both change on acceptance without changing the verifier.
import { existsSync, lstatSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '../..');
const MANIFEST = 'dist/manifest.json';
const SOURCE_DIRS = ['bin', 'ci', 'contracts', 'scripts', 'src', 'tests', 'toolchain'];
const UNBOUND_DIRS = ['tests/unit', 'tests/toolchain'];
const CONFIG_FILES = ['.bun-version', 'bun.lock', 'bunfig.toml', 'package.json', 'tsconfig.json'];
const BROWSER_PINS = 'node_modules/playwright-core/browsers.json';

function fail(message: string): never {
  console.error(`runner: ${message}`);
  process.exit(1);
}

function files(dir: string): string[] {
  if (!existsSync(join(ROOT, dir))) return [];
  if (lstatSync(join(ROOT, dir)).isSymbolicLink()) fail(`trusted directory is a symlink: ${dir}`);
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.name === '.DS_Store' || UNBOUND_DIRS.includes(path)) return [];
    if (entry.isSymbolicLink()) fail(`symlink in a trusted directory: ${path}`);
    return entry.isDirectory() ? files(path) : [path];
  });
}

function digests(paths: string[]): Record<string, string> {
  return Object.fromEntries(
    paths.sort().map((path) => {
      if (lstatSync(join(ROOT, path)).isSymbolicLink()) fail(`trusted file is a symlink: ${path}`);
      const hash = new Bun.CryptoHasher('sha256').update(readFileSync(join(ROOT, path)));
      return [path, hash.digest('hex')];
    }),
  );
}

function describe() {
  const configs = readdirSync(ROOT).filter(
    (name) => name === 'Jenkinsfile' || name.endsWith('.config.ts'),
  );
  const browsers = JSON.parse(readFileSync(join(ROOT, BROWSER_PINS), 'utf8')) as {
    browsers: { name: string; revision: string }[];
  };
  return {
    schema: 1,
    platform: `${process.platform}-${process.arch}`,
    bun: { revision: process.env.RUNNER_BUN_REVISION, sha256: process.env.RUNNER_BUN_SHA256 },
    browsers: Object.fromEntries(browsers.browsers.map((b) => [b.name, b.revision])),
    sources: digests([
      ...CONFIG_FILES,
      ...configs,
      ...SOURCE_DIRS.flatMap(files),
      ...['playwright', 'playwright-core', '@playwright/test'].flatMap((pkg) =>
        files('node_modules/' + pkg),
      ),
    ]),
    outputs: digests(files('dist').filter((path) => path !== MANIFEST)),
  };
}

const mode = process.argv[2];
if (mode === 'write') {
  const current = describe();
  if (!current.outputs['dist/cli.js']) fail('build produced no dist/cli.js');
  writeFileSync(join(ROOT, MANIFEST), `${JSON.stringify(current, null, 2)}\n`);
} else if (mode === 'verify') {
  if (!existsSync(join(ROOT, MANIFEST))) fail('no build manifest; run ./bin/runner build');
  const recorded = readFileSync(join(ROOT, MANIFEST), 'utf8');
  const current = describe();
  if (recorded !== `${JSON.stringify(current, null, 2)}\n`) {
    const previous = JSON.parse(recorded) as Partial<typeof current>;
    const changed = (['sources', 'outputs'] as const).flatMap((group) => {
      const before = previous[group] ?? {};
      return Object.keys({ ...before, ...current[group] }).filter(
        (path) => before[path] !== current[group][path],
      );
    });
    fail(`build is stale or altered (${changed.join(', ') || 'platform or pins'}); rebuild`);
  }
  console.log(new Bun.CryptoHasher('sha256').update(recorded).digest('hex'));
} else {
  fail('usage: manifest.ts write|verify');
}

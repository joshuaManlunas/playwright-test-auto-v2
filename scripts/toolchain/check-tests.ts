// Rejects a `bun test` run that did not execute everything: exit status alone allows skips,
// todos and files that register no tests.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

function fail(message: string): never {
  console.error(`runner: ${message}`);
  process.exit(1);
}

const [report, dir] = process.argv.slice(2);
if (!report || !dir) fail('usage: check-tests.ts <junit.xml> <test-dir>');

const xml = readFileSync(report, 'utf8');
const totals = /<testsuites\b([^>]*)>/.exec(xml)?.[1] ?? fail('unreadable test report');
const count = (name: string) => Number(new RegExp(`\\b${name}="(\\d+)"`).exec(totals)?.[1]);
const tests = count('tests');
if (!(tests > 0)) fail('no tests executed');
if (count('failures') !== 0) fail(`${count('failures')} tests failed`);
if (count('skipped') !== 0 || /<skipped\b/.test(xml)) fail('tests were skipped or left as todo');

const root = resolve('.');
// A file that registers no tests still gets a suite, with tests="0".
const reported = new Set(
  [...xml.matchAll(/<testsuite\b([^>]*)>/g)]
    .filter((suite) => !/\btests="0"/.test(suite[1]!))
    .map((suite) => /\bfile="([^"]+)"/.exec(suite[1]!)?.[1]),
);
const idle = (readdirSync(resolve(dir), { recursive: true }) as string[])
  .filter((name) => /[._](test|spec)\.[cm]?[jt]sx?$/.test(name))
  .map((name) => relative(root, join(resolve(dir), name)))
  .filter((path) => !reported.has(path));
if (idle.length) fail(`test files ran no tests: ${idle.join(', ')}`);
console.log(`runner: ${tests} tests executed, none skipped`);

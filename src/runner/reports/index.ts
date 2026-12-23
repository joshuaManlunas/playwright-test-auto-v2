import { join } from 'node:path';
import { verifyHtmlReport } from './html';
import { verifyDiscoveryJson, verifyResultsJson } from './json';
import { verifyJunitXml } from './junit';
import { type Expected, fail, validateExpected, validateRuntime } from './schema';

export type { Expected };

export function verifyDiscovery(jsonFile: string, expected: Expected[]): void {
  const expectedIndex = validateExpected(expected);
  verifyDiscoveryJson(jsonFile, expectedIndex);
}

export function verifyReports(
  dir: string,
  expected: Expected[],
  exitCode: number,
  runtime: { bun: string; execPath: string },
): void {
  const expectedIndex = validateExpected(expected);
  const validatedRuntime = validateRuntime(runtime);

  if (typeof exitCode !== 'number' || !Number.isInteger(exitCode)) {
    fail('exit: exitCode must be an integer');
  }
  const expectedExitCode = expectedIndex.expectedFailures > 0 ? 1 : 0;
  if (exitCode !== expectedExitCode) {
    fail(`exit: unexpected process exit code (expected ${expectedExitCode}, got ${exitCode})`);
  }

  const jsonFiles = verifyResultsJson(join(dir, 'results.json'), expectedIndex, validatedRuntime);
  verifyJunitXml(join(dir, 'junit.xml'), expectedIndex, validatedRuntime, jsonFiles);
  verifyHtmlReport(join(dir, 'html', 'index.html'), expectedIndex, validatedRuntime, jsonFiles);
}

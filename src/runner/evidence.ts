import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { JSONReport } from '@playwright/test/reporter';
import { readJson } from '../files';
import { runtime, revision } from '../platform';
import { assertRedacted } from './redaction';
import type { Input } from './inventory';

// The general report reconciler also qualifies external Playwright probes.
// These extra requirements apply only to our registered application cases.
export function verifyWorkerEvidence(dir: string, input: Input, report: JSONReport) {
  const driver = readJson(join(dir, 'driver.json')) as {
    runtime: typeof runtime;
    revision: string;
    versions: Record<string, string>;
  };
  if (!isDeepStrictEqual(driver.runtime, runtime) || driver.revision !== revision)
    throw new Error('Unqualified Playwright driver');
  for (const suite of report.suites)
    for (const spec of suite.specs)
      for (const test of spec.tests) {
        const one = (type: string) => {
          const matches = test.annotations.filter((item) => item.type === type);
          if (matches.length !== 1 || !matches[0]?.description)
            throw new Error('Missing worker evidence for ' + type);
          return matches[0].description;
        };
        if (
          one('browser') !== driver.versions[test.projectName] ||
          one('variant') !== input.entries.find((item) => item.title === spec.title)?.variant
        )
          throw new Error('Worker browser or application variant disagrees with the inventory');
        const result = test.results[0]!;
        for (const attachment of result.attachments) {
          if (attachment.body) assertRedacted(Buffer.from(attachment.body, 'base64'));
        }
        if (result.status !== 'failed') continue;
        const reason = one('failure');
        if (
          result.errors.length !== 1 ||
          result.errors[0]?.message?.split('\n')[0] !== 'Error: ' + reason
        )
          throw new Error('Failure reason disagrees with the browser error');
        const screens = result.attachments.filter(
          (a) => a.name === 'failure-screen' && a.contentType === 'image/png',
        );
        if (screens.length !== 1 || !screens[0]?.body?.startsWith('iVBORw0KGgo'))
          throw new Error('Missing masked failure screenshot');
        if (reason.endsWith(':screenshot-mismatch')) {
          for (const kind of ['expected', 'actual', 'diff']) {
            if (
              !result.attachments.some(
                (a) => a.name.endsWith('-' + kind + '.png') && a.contentType === 'image/png',
              )
            )
              throw new Error('Missing screenshot comparison artifact');
          }
        }
      }
}

import { expect, test } from 'bun:test';
import { settle, WAIT } from '../../src/runner/browser/locate';

test('a rejected query preserves the last observed locator failure', 2 * WAIT, async () => {
  let attempts = 0;
  const check = settle(async () => {
    if (++attempts === 1) return 'invisible';
    throw new Error('query interrupted');
  });
  await expect(check).rejects.toMatchObject({ code: 'invisible' });
  expect(attempts).toBeGreaterThan(1);
});

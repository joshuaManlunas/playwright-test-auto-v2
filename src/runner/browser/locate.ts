import { setTimeout as delay } from 'node:timers/promises';
import type { Locator, Page } from '@playwright/test';
import type { Locator as Target } from '../../../contracts/v2';
import { fail, type FailureCode } from './failure';

export const WAIT = 5000;
const POLL_INTERVALS = [100, 250, 500];

/** Keep every browser call inside its step, even when a probe crosses the deadline. */
export async function settle(probe: () => Promise<FailureCode | 'ok'>): Promise<void> {
  const deadline = performance.now() + WAIT;
  let last: FailureCode = 'infrastructure';
  // toPass races the callback against its deadline and can leave queries running
  // after the assertion closes. Keep its backoff but await each probe in full.
  for (let attempt = 0; performance.now() < deadline; attempt++) {
    let result: FailureCode | 'ok';
    try {
      result = await probe();
    } catch {
      // An interrupted query supplies no new observation.
      result = last;
    }
    const remaining = deadline - performance.now();
    if (remaining <= 0) break;
    if (result === 'ok') return;
    last = result;
    const interval = POLL_INTERVALS[attempt] ?? 1000;
    if (interval >= remaining) break;
    await delay(interval);
  }
  fail(last);
}

type Root = Page | Locator;

function query(root: Root, target: Target, includeHidden: boolean): Locator {
  return target.by === 'label'
    ? root.getByLabel(target.text, { exact: true })
    : root.getByRole(target.role, { name: target.name, exact: true, includeHidden });
}

/** Exactly one match, inside exactly one scope. Never picks among several. */
export async function unique(
  page: Page,
  target: Target,
  { root = page as Root, includeHidden = false } = {},
): Promise<Locator> {
  let found: Locator | undefined;
  await settle(async () => {
    let scope = root;
    if (target.within) {
      const landmark = root.getByRole(target.within);
      const scopes = await landmark.count();
      if (scopes !== 1) return scopes ? 'duplicate-scope' : 'missing-scope';
      scope = landmark;
    }
    found = query(scope, target, includeHidden);
    const count = await found.count();
    if (count === 1) return 'ok';
    if (count > 1) return 'duplicate-control';
    // Role queries skip hidden elements, so look again to tell hidden from absent.
    return !includeHidden && (await query(scope, target, true).count())
      ? 'invisible'
      : 'missing-control';
  });
  return found ?? fail('infrastructure');
}

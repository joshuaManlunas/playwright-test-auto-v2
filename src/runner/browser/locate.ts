import { expect, type Locator, type Page } from '@playwright/test';
import type { Locator as Target } from '../../../contracts/v2';
import { fail, type FailureCode } from './failure';

export const WAIT = 5000;

/** Retries `probe` until it reports no failure, then fails with the last one seen. */
export async function settle(probe: () => Promise<FailureCode | 'ok'>): Promise<void> {
  let last = 'infrastructure' as FailureCode | 'ok';
  try {
    // A failed inner expect creates a permanent HTML error even if polling
    // succeeds later. Retry a condition, keeping only its final assertion.
    await expect(async () => {
      last = await probe();
      if (last !== 'ok') fail(last);
    }).toPass({ timeout: WAIT });
  } catch {
    fail(last === 'ok' ? 'infrastructure' : last);
  }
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

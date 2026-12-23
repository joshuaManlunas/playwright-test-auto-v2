import { test as base, type TestInfo } from '@playwright/test';
import { startPortal } from '../fixture';
import { runtime } from '../platform';
import { executeCase } from './browser';
import type { Run } from './browser/actions';
import { Session } from './browser/session';
import { input } from './input';
import { isVisual } from './inventory';

function release(info: TestInfo, close: () => void) {
  try {
    close();
  } catch {
    info.annotations.push({ type: 'failure', description: 'case:cleanup:cleanup-failed' });
    throw new Error('Fixture cleanup failed');
  }
}

// Keep setup, diagnostics and teardown in Playwright's fixture lifecycle, even
// when the test body fails. Only scenario actions and checks are test steps.
const test = base.extend<{ pilot: Run }>({
  pilot: async ({ page, browser }, use, info) => {
    const entry = input.entries.find((candidate) => candidate.title === info.title);
    if (!entry) throw new Error('Unregistered test');
    const { item, variant, consoleErrors } = entry;
    const policy = consoleErrors === undefined ? input.policy : { ...input.policy, consoleErrors };
    info.annotations.push({ type: 'runtime', description: JSON.stringify(runtime) });
    info.annotations.push({ type: 'browser', description: browser.version() });
    info.annotations.push({ type: 'variant', description: variant });
    const portal = startPortal(variant);
    const session = new Session(page, policy, portal.origin);
    try {
      try {
        portal.assertReady();
      } catch {
        info.annotations.push({ type: 'failure', description: 'case:setup:reset-failed' });
        throw new Error('Fixture reset failed');
      }
      await session.start();
      await use({ item, page, policy, portal, session });
    } finally {
      try {
        try {
          info.annotations.push({
            type: 'login-attempts',
            description: String(portal.loginAttempts),
          });
          await session.report(info);
          if (info.status === 'failed' && !page.isClosed()) {
            const mask = policy.protectedLabels.map((text) =>
              page.getByLabel(text, { exact: true }),
            );
            await info.attach('failure-screen', {
              body: await page.screenshot({ mask, animations: 'disabled', timeout: 3000 }),
              contentType: 'image/png',
            });
          }
        } finally {
          await session.close();
        }
      } finally {
        release(info, portal.close);
      }
    }
  },
});

export function register(visual: boolean) {
  for (const { item, title } of input.entries) {
    if (isVisual(item) === visual) test(title, async ({ pilot }, info) => executeCase(pilot, info));
  }
}

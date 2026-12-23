import { existsSync } from 'node:fs';
import { expect, type Page, type TestInfo } from '@playwright/test';
import type { Check } from '../../../contracts/v2';
import { dataRows, pageOf, resolve, type Run } from './actions';
import { coded, fail } from './failure';
import { settle, unique, WAIT } from './locate';

function namedPage(run: Run, target: string): Page {
  if (target !== 'page' && target !== 'child') return fail('invalid-case');
  return pageOf(run, target === 'child' ? 'child' : undefined);
}

/** Summary cards inside main, avatar in the top navigation, sidebar left of main. */
async function dashboardLayout(page: Page): Promise<void> {
  const landmark = async (role: 'main' | 'navigation' | 'complementary') => {
    const found = page.getByRole(role);
    await settle(async () => {
      const count = await found.count();
      return count === 1 ? 'ok' : count ? 'duplicate-scope' : 'missing-scope';
    });
    return found;
  };
  const main = await landmark('main');
  const navigation = await landmark('navigation');
  const sidebar = await landmark('complementary');
  const avatar = await unique(page, { by: 'role', role: 'img' }, { root: navigation });
  const cards = main.getByRole('article');

  await settle(async () => {
    const count = await cards.count();
    if (count < 2) return 'missing-control';
    const shown = [avatar, ...(await cards.all())];
    for (const element of shown) if (!(await element.isVisible())) return 'invisible';
    const boxes = await Promise.all(
      [main, navigation, sidebar, ...shown].map((element) => element.boundingBox()),
    );
    if (boxes.some((box) => !box || box.width <= 0 || box.height <= 0)) return 'invisible';
    const [content, top, side] = boxes.map((box) => box as NonNullable<typeof box>);
    if (!content || !top || !side) return 'invisible';
    const ordered = side.x + side.width <= content.x && top.y + top.height <= content.y;
    return ordered ? 'ok' : 'wrong-layout';
  });
}

async function screenshot(page: Page, info: TestInfo, run: Run, name: string): Promise<void> {
  if (!run.policy.baselines.includes(name)) fail('invalid-case');
  const absent = !existsSync(info.snapshotPath(name, { kind: 'screenshot' }));
  if (absent && info.config.updateSnapshots === 'none') fail('missing-baseline');
  await coded(absent ? 'missing-baseline' : 'screenshot-mismatch', () =>
    expect(page).toHaveScreenshot(name, {
      maxDiffPixelRatio: 0.001,
      threshold: 0.2,
      animations: 'disabled',
      timeout: WAIT,
    }),
  );
}

export async function verify(run: Run, info: TestInfo, check: Check): Promise<void> {
  const { expected } = check;
  switch (check.check) {
    case 'titleContains': {
      const page = namedPage(run, check.target);
      const literal = new RegExp(expected.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      await coded('wrong-title', () => expect(page).toHaveTitle(literal, { timeout: WAIT }));
      return;
    }
    case 'pathEquals': {
      const page = namedPage(run, check.target);
      try {
        await expect(page).toHaveURL(
          (url) => url.origin === run.portal.origin && url.pathname === expected,
          { timeout: WAIT },
        );
      } catch {
        fail(new URL(page.url()).origin === run.portal.origin ? 'wrong-path' : 'wrong-origin');
      }
      return;
    }
    case 'visible': {
      if (expected !== 'true') fail('invalid-case');
      const element = await resolve(run, check.target);
      await coded('invisible', () => expect(element).toBeVisible({ timeout: WAIT }));
      return;
    }
    case 'visibleText': {
      const element = await resolve(run, check.target);
      try {
        await expect(element).toBeVisible({ timeout: WAIT });
        await expect(element).toHaveText(expected, { timeout: WAIT });
      } catch {
        fail((await element.isVisible().catch(() => false)) ? 'wrong-text' : 'invisible');
      }
      return;
    }
    case 'firstRow': {
      const table = await resolve(run, check.target);
      await coded('invisible', () => expect(table).toBeVisible({ timeout: WAIT }));
      const page = pageOf(run, run.item.targets[check.target]?.page);
      const rows = dataRows(page, table);
      await settle(async () => ((await rows.count()) ? 'ok' : 'missing-row'));
      const identity = rows.first().getByRole('cell').first();
      await coded('wrong-row', () => expect(identity).toHaveText(expected, { timeout: WAIT }));
      return;
    }
    case 'geometry':
      if (expected !== 'dashboard') fail('invalid-case');
      return dashboardLayout(namedPage(run, check.target));
    case 'screenshot':
      return screenshot(namedPage(run, check.target), info, run, expected);
  }
}

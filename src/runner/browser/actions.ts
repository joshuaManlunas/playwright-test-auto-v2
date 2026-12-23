import { expect, type Page, type Route } from '@playwright/test';
import type { Action, CompiledCase, Policy } from '../../../contracts/v2';
import { coded, fail, Failure } from './failure';
import { settle, unique, WAIT } from './locate';
import type { Session } from './session';

export interface Run {
  page: Page;
  item: CompiledCase;
  policy: Policy;
  portal: { origin: string; values: Record<string, string> };
  session: Session;
}

export const targetOf = ({ item }: Run, key: string) => item.targets[key] ?? fail('invalid-case');

export const pageOf = ({ page, session }: Run, name: 'child' | undefined): Page =>
  name ? (session.child ?? fail('popup-missing')) : page;

/** The unique element for a target key, on whichever page the target names. */
export async function resolve(run: Run, key: string, includeHidden = false) {
  const target = targetOf(run, key);
  return unique(pageOf(run, target.page), target, { includeHidden });
}

export const dataRows = (page: Page, table: ReturnType<Page['locator']>) =>
  table.getByRole('row').filter({ has: page.getByRole('cell') });

function inputValue({ item, portal }: Run, column: string): string {
  const raw = item.values[column];
  if (raw === undefined) return fail('missing-value');
  if (raw === '' || item.inputs[column] === 'literal') return raw;
  if (item.inputs[column] !== 'fixture') return fail('invalid-case');
  return portal.values[raw] ?? fail('missing-value');
}

async function fill(run: Run, action: Extract<Action, { op: 'fill' }>): Promise<void> {
  const field = await resolve(run, action.target);
  const value = inputValue(run, action.column);
  await coded('not-actionable', async () => {
    await expect(field).toBeEditable({ timeout: WAIT });
    await expect(field).toBeVisible({ timeout: WAIT });
    // locator.fill() puts the value in the step title, which reporters persist. evaluate() does not.
    await field.evaluate(
      (element, next) => {
        const input = element as HTMLInputElement;
        const prototype =
          input instanceof HTMLTextAreaElement
            ? HTMLTextAreaElement.prototype
            : HTMLInputElement.prototype;
        input.focus();
        Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(input, next);
        input.dispatchEvent(new InputEvent('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      },
      value,
      { timeout: WAIT },
    );
  });
}

async function click(run: Run, key: string): Promise<void> {
  const control = await resolve(run, key);
  await coded('not-actionable', () => control.click({ timeout: WAIT }));
}

async function submitWhilePending(
  run: Run,
  action: Extract<Action, { op: 'submitWhilePending' }>,
): Promise<void> {
  const page = pageOf(run, targetOf(run, action.target).page);
  const path = run.policy.requests[action.request] ?? fail('route-not-approved');
  const url = `${run.portal.origin}${path}`;
  const gate = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  let held = false;
  const hold = async (route: Route) => {
    if (route.request().method() === 'POST') {
      held = true;
      entered.resolve();
      await gate.promise;
    }
    await route.fallback();
  };
  await page.route(url, hold);
  const response = page.waitForResponse(
    (candidate) => candidate.url() === url && candidate.request().method() === 'POST',
    { timeout: WAIT * 3 },
  );
  response.catch(() => {});
  try {
    await click(run, action.target);
    const timeout = setTimeout(() => entered.reject(new Failure('request-missing')), WAIT);
    try {
      await entered.promise;
    } finally {
      clearTimeout(timeout);
    }
    const indicator = await resolve(run, action.indicator, true).catch((error: unknown) => {
      // An absent indicator is its own failure; duplicates keep their code.
      if (error instanceof Failure && error.code === 'missing-control') fail('indicator-missing');
      throw error;
    });
    await coded('indicator-invisible', () => expect(indicator).toBeVisible({ timeout: WAIT }));
  } finally {
    // Release the single in-flight request even if the progress check fails.
    // Settle the resulting navigation before the fixture captures evidence.
    gate.resolve();
    if (held) {
      await coded('infrastructure', async () => (await response).finished());
      const destination = run.item.checks.find(
        (check) =>
          check.after === action.id && check.check === 'pathEquals' && check.target === 'page',
      );
      if (destination) {
        await page
          .waitForURL((url) => url.pathname === destination.expected, { timeout: WAIT })
          .catch(() => {}); // The declared path check owns a wrong destination.
      }
    }
    await page.unroute(url, hold);
  }
  const target = targetOf(run, action.indicator);
  await coded('indicator-stuck', async () => {
    await page.waitForLoadState('load', { timeout: WAIT });
    const scope = target.within ? page.getByRole(target.within) : page;
    const indicator =
      target.by === 'label'
        ? scope.getByLabel(target.text, { exact: true })
        : scope.getByRole(target.role, { name: target.name, exact: true });
    await expect(indicator).toHaveCount(0, { timeout: WAIT });
  });
}

async function openPopup(run: Run, action: Extract<Action, { op: 'openPopup' }>): Promise<void> {
  const { page, session, portal, policy } = run;
  const table = await resolve(run, action.table);
  await coded('invisible', () => expect(table).toBeVisible({ timeout: WAIT }));
  const rows = dataRows(page, table);
  await settle(async () => ((await rows.count()) ? 'ok' : 'missing-row'));
  // Row order is a stated requirement; the link must still be unique within that row.
  const link = await unique(page, targetOf(run, action.target), { root: rows.first() });

  if (!policy.routes.includes('/other')) fail('route-not-approved');
  await coded('infrastructure', () => session.openOtherTab('/other'));

  const before = page.url();
  const popup = page.waitForEvent('popup', { timeout: WAIT });
  popup.catch(() => {});
  await coded('not-actionable', () => link.click({ timeout: WAIT }));
  const child = await coded('popup-missing', () => popup);
  session.child = child;
  await coded('popup-load', () => child.waitForLoadState('load', { timeout: WAIT }));
  if (new URL(child.url()).origin !== portal.origin) fail('wrong-origin');

  const unchanged =
    (await page.evaluate(() => location.href)) === before && (await table.isVisible());
  if (!unchanged) fail('opener-changed');
}

export async function perform(run: Run, action: Action): Promise<void> {
  const { page, policy, portal } = run;
  switch (action.op) {
    case 'goto': {
      if (!policy.routes.includes(action.path)) fail('route-not-approved');
      const response = await coded('infrastructure', () =>
        page.goto(`${portal.origin}${action.path}`, { timeout: WAIT * 2 }),
      );
      if (!response?.ok()) fail('http-error');
      const url = new URL(page.url());
      if (url.origin !== portal.origin) fail('wrong-origin');
      if (url.pathname !== action.path) fail('wrong-path');
      return;
    }
    case 'fill':
      return fill(run, action);
    case 'click':
      return click(run, action.target);
    case 'submitWhilePending':
      return submitWhilePending(run, action);
    case 'openPopup':
      return openPopup(run, action);
  }
}

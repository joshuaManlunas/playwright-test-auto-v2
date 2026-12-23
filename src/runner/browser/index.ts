import { test, type TestInfo } from '@playwright/test';
import { perform, type Run } from './actions';
import { verify } from './checks';
import { fail, Failure } from './failure';

export type { FailureCode } from './failure';

/** Each row is already expanded by the controller. Never filter a check away here. */
export async function executeCase(run: Run, info: TestInfo): Promise<void> {
  const { item, session } = run;
  const steps = new Set(item.steps.map((s) => s.id));
  if (
    !item.checks.length ||
    steps.size !== item.steps.length ||
    item.checks.some((c) => !steps.has(c.after) || (c.when !== 'all' && c.when !== item.outcome))
  )
    fail('invalid-case');

  const step = (name: string, body: () => Promise<void>) =>
    test.step(name, async () => {
      session.step = name;
      try {
        await body();
        session.assertClean();
      } catch (error) {
        const code =
          session.violation() ?? (error instanceof Failure ? error.code : 'infrastructure');
        const description = `${name}:${code}`;
        info.annotations.push(
          { type: 'failure-time', description: new Date().toISOString() },
          { type: 'failure', description },
        );
        // The raw Playwright cause may contain a fixture value. Export only the stable code.
        const report = new Error(description);
        throw report;
      }
    });
  for (const action of item.steps) {
    await step(`action:${action.id}`, () => perform(run, action));
    for (const check of item.checks.filter((c) => c.after === action.id)) {
      await step(`check:${check.id}`, async () => {
        await verify(run, info, check);
        // Flush diagnostics before deciding the final check.
        if (check === item.checks.at(-1)) await run.page.evaluate(() => 0);
      });
    }
  }
}

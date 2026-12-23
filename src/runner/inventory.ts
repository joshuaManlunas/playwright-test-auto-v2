import type { Compiled, CompiledCase, Policy } from '../../contracts/v2';
import { projects, type Project, runtime } from '../platform';
import type { Expected } from './reports';

export type Selection = {
  app?: string;
  env?: string;
  tag?: string;
  scenario?: string;
  browser?: string;
};
export type Entry = {
  item: CompiledCase;
  title: string;
  variant: string;
  consoleErrors?: boolean;
};
export type Input = {
  entries: Entry[];
  policy: Policy;
  projects: Project[];
  runtime: typeof runtime;
};

export function select(suite: Compiled[], selection: Selection): Compiled[] {
  const { app = 'portal', env = 'test', tag, scenario, browser } = selection;
  if (app !== 'portal' || env !== 'test') throw new Error('Only portal/test is enabled');
  if (browser && !projects.some((p) => p === browser)) throw new Error('Unknown browser');
  const selected = suite.filter(
    ({ scenario: data }) =>
      data.app === app && (!tag || data.tags.includes(tag)) && (!scenario || data.id === scenario),
  );
  if (!selected.length) throw new Error('Selection matched no approved scenario');
  return selected;
}

export const isVisual = (item: CompiledCase) => item.checks.some((c) => c.check === 'screenshot');
export const orderedSteps = (item: CompiledCase) =>
  item.steps.flatMap(({ id }) => [
    `action:${id}`,
    ...item.checks.filter((c) => c.after === id).map((c) => `check:${c.id}`),
  ]);

export function expectedTests(input: Input, failures: Record<string, string> = {}): Expected[] {
  const result: Expected[] = [];
  for (const { item, title } of input.entries) {
    const browsers = input.projects.filter((project) => project === 'chromium' || !isVisual(item));
    if (!browsers.length) throw new Error(`${item.id} requires Chromium`);
    for (const project of browsers)
      result.push({
        project,
        title,
        steps: orderedSteps(item),
        failure: failures[title],
      });
  }
  if (!result.length) throw new Error('Empty inventory');
  if (Object.keys(failures).some((title) => !input.entries.some((e) => e.title === title)))
    throw new Error('Unmatched control');
  return result;
}

export function inventory(
  suite: Compiled[],
  policy: Policy,
  variant = 'good',
  browser?: string,
): Input {
  const selected = projects.filter((project) => !browser || project === browser);
  const entries = suite.flatMap(({ cases }) =>
    cases.map((item) => ({ item, title: item.id, variant })),
  );
  return { entries, policy, projects: selected, runtime };
}

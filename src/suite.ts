import metadata from '../package.json';
import { join } from 'node:path';
import { z } from 'zod';
import { PolicySchema, RequirementId, type Compiled, type Policy } from '../contracts/v2';
import { RequirementSchema, type Requirement } from '../contracts/authoring';
import { compileSuite } from './compiler';
import { hashData, hashFile, readJson } from './files';
import { baselineDir } from './platform';
import { isVisual, select, type Selection } from './runner/inventory';

export const approvalPath = 'protected/approvals.json';
export const runnerVersion = metadata.version;
export function loadPolicy(root = '.') {
  return PolicySchema.parse(readJson(join(root, 'catalog/portal.json')));
}
export function requirement(id: string, root = '.'): Requirement {
  RequirementId.parse(id);
  const result = RequirementSchema.parse(readJson(join(root, 'requirements', id + '.json')));
  if (result.id !== id) throw new Error('Requirement ID does not match filename');
  return result;
}
export function validateScope(pair: Compiled, brief: Requirement, policy: Policy) {
  const { scenario, plan, cases } = pair;
  if (
    scenario.id !== brief.scenario ||
    scenario.app !== brief.app ||
    scenario.fixture !== brief.fixture ||
    scenario.requirement !== brief.id ||
    !brief.routes.every((r) => policy.routes.includes(r))
  )
    throw new Error(`${scenario.id}: requirement scope mismatch`);
  const paths = [
    ...plan.steps.flatMap((step) => (step.op === 'goto' ? [step.path] : [])),
    ...cases.flatMap((item) =>
      item.checks.filter((c) => c.check === 'pathEquals').map((c) => c.expected),
    ),
  ];
  if (paths.some((p) => !brief.routes.includes(p)))
    throw new Error(`${scenario.id}: route outside approved requirement`);
  for (const step of plan.steps) {
    if (step.op === 'openPopup' && !brief.effects.includes('open-preview'))
      throw new Error('Preview is not permitted');
    if (
      ['click', 'fill', 'submitWhilePending'].includes(step.op) &&
      !brief.effects.includes('synthetic-sign-in')
    )
      throw new Error('Sign-in is not permitted');
  }
}

export type Decision = {
  reviewer: string;
  kind: 'synthetic-reference' | 'local-review';
  job?: string;
  evidence?: string;
};
export function binding(data: Compiled, decision: Decision, root = '.', pairRoot = root) {
  const { scenario, cases } = data;
  const source = requirement(scenario.requirement, root);
  const policy = loadPolicy(root);
  validateScope(data, source, policy);
  return {
    revision: source.revision,
    tags: scenario.tags,
    requirement: hashFile(join(root, 'requirements', source.id + '.json')),
    scenario: hashFile(join(pairRoot, 'scenarios', scenario.id + '.test.md')),
    plan: hashFile(join(pairRoot, 'plans', scenario.id + '.plan.json')),
    schema: hashFile(join(root, 'contracts/v2.ts')),
    policy: hashFile(join(root, 'catalog/portal.json')),
    routes: source.routes,
    fixture: hashData([scenario.fixture, policy.fixtures[scenario.fixture]]),
    baselines: cases.filter(isVisual).flatMap((item) =>
      item.checks
        .filter((c) => c.check === 'screenshot')
        .map((c) => {
          const path = join(baselineDir, c.expected);
          return { path, sha256: hashFile(join(root, path)) };
        }),
    ),
    runnerVersion,
    inventory: cases.map((c) => ({ id: c.id, checks: c.checks.map((k) => k.id) })),
    decision,
  };
}
export type Approval = ReturnType<typeof binding>;
export type Manifest = { schema: 2; entries: Record<string, Approval> };
export function readManifest(root = '.'): Manifest {
  const file = readJson(join(root, approvalPath)) as Manifest;
  if (file?.schema !== 2 || typeof file.entries !== 'object' || !file.entries)
    throw new Error('Missing approval manifest');
  return file;
}
const DecisionSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    reviewer: z.literal('local-fixture-only'),
    kind: z.literal('synthetic-reference'),
  }),
  z.strictObject({
    reviewer: z.string().min(1).max(80),
    kind: z.literal('local-review'),
    job: z.string().regex(/^J[0-9a-f]{32}$/),
    evidence: z.string().regex(/^[0-9a-f]{64}$/),
  }),
]);
export type ApprovedSuite = { policy: Policy; suite: Compiled[]; base: string; manifest: Manifest };
export function loadApproved(selection: Selection = {}, root = '.'): ApprovedSuite {
  const policy = loadPolicy(root);
  const manifest = readManifest(root);
  // Select against the protected tag index first. A proposed file may have
  // removed the very tag that should bring it into this validation.
  const requested = Object.keys(manifest.entries).filter(
    (id) =>
      (!selection.scenario || selection.scenario === id) &&
      (!selection.tag || manifest.entries[id]!.tags.includes(selection.tag)),
  );
  const scoped = selection.scenario || selection.tag;
  // A present scenario with a missing approval can also belong to the
  // requested group. Inspect unindexed data before counting matches.
  const include = (id: string) =>
    selection.scenario
      ? selection.scenario === id
      : requested.includes(id) || !Object.hasOwn(manifest.entries, id);
  const all = compileSuite(root, policy, scoped ? include : undefined);
  const ids = all.map((pair) => pair.scenario.id);
  const unpaired = requested.filter((id) => !ids.includes(id));
  if (unpaired.length) throw new Error(`Missing approved scenario: ${unpaired.join(', ')}`);
  const matches = all.filter(
    ({ scenario }) =>
      !selection.tag || requested.includes(scenario.id) || scenario.tags.includes(selection.tag),
  );
  const suite = select(matches, { ...selection, tag: undefined });
  const errors: string[] = [];
  for (const pair of suite) {
    const id = pair.scenario.id;
    const record = manifest.entries[id];
    try {
      if (!record) throw new Error('Missing approval');
      const decision = DecisionSchema.parse(record.decision);
      const current = binding(pair, decision, root);
      if (hashData(record) !== hashData(current)) throw new Error('Stale approval binding');
    } catch (error) {
      errors.push(
        `scenarios/${id}.test.md:1: ${error instanceof Error ? error.message : 'Invalid binding'}`,
      );
    }
  }
  if (errors.length) throw new Error(errors.join('\n'));
  return { suite, policy, base: hashData(manifest), manifest };
}

export function impact(
  suite: Compiled[],
  change: { requirement?: string; route?: string; fixture?: string },
  root = '.',
) {
  const affected = suite.filter(({ scenario }) => {
    const brief = requirement(scenario.requirement, root);
    return (
      change.requirement === brief.id ||
      change.fixture === brief.fixture ||
      (change.route && brief.routes.includes(change.route))
    );
  });
  return (affected.length ? affected : suite).map((s) => s.scenario.id);
}

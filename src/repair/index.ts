import { isDeepStrictEqual } from 'node:util';
import type { Compiled, Policy } from '../../contracts/v2';
import { RenameSchema, type Rename } from '../../contracts/authoring';
import { environmentFailure } from '../runner/browser/failure';
import type { RunSummary } from '../runner/execute';

export function classify(status: RunSummary['status'], reason?: string) {
  if (!reason) return 'infrastructure';
  const cause = environmentFailure(reason);
  if (cause) return cause;
  if (status === 'infrastructure') return 'infrastructure';
  if (status !== 'failed') return 'uncertain';
  if (reason === 'action:submit:missing-control') return 'locator';
  if (
    reason.startsWith('check:') ||
    /:(indicator-missing|indicator-invisible|indicator-stuck|opener-changed|page-error|console-error)$/.test(
      reason,
    )
  )
    return 'product';
  return 'uncertain';
}

export interface Identity {
  form: string;
  role: string;
  oldCount: number;
  newCount: number;
  visible: boolean;
  enabled: boolean;
  unique: boolean;
  alias: string;
  reproduced: boolean;
  submissions: { original: number; reproduction: number; exploration: number; empty: number };
}

// An assertion's identity includes its exact expected value, order, input data
// and target. A new check with the same id cannot conceal removed coverage.
export function assertions(pair: Compiled) {
  return pair.cases.flatMap((item) =>
    item.checks.map((check, order) => ({
      id: `${item.id}/${check.id}`,
      order,
      check,
      outcome: item.outcome,
      inputs: Object.fromEntries(Object.keys(item.inputs).map((name) => [name, item.values[name]])),
      binding: item.targets[check.target] ?? check.target,
    })),
  );
}
export function coverageDiff(before: Compiled | undefined, after: Compiled) {
  const old = before ? assertions(before) : [];
  const current = assertions(after);
  const matched = (entry: (typeof old)[number]) =>
    old.some((o) => o.id === entry.id && isDeepStrictEqual(o, entry));
  return {
    added: current.filter((c) => !matched(c)),
    preserved: current.filter(matched),
    removed: old.filter((c) => !current.some((e) => c.id === e.id && isDeepStrictEqual(c, e))),
  };
}

export function renamePlan(
  base: Compiled,
  source: string,
  proposal: Rename,
  identity: Identity,
  policy: Policy,
) {
  const edit = RenameSchema.parse(proposal);
  const { plan, scenario } = base;
  const step = plan.steps.find((s) => s.id === edit.step);
  if (
    edit.scenario !== scenario.id ||
    scenario.id !== 'auth-login' ||
    step?.op !== 'click' ||
    step.id !== 'submit'
  )
    throw new Error('Only the login submit action may be repaired');
  const key = step.target;
  const target = plan.targets[key];
  const uses = plan.steps.filter(
    (s) =>
      ('target' in s && s.target === key) ||
      (s.op === 'submitWhilePending' && s.indicator === key) ||
      (s.op === 'openPopup' && s.table === key),
  );
  if (uses.length !== 1 || scenario.checks.some((check) => check.target === key))
    throw new Error('Shared or checked target cannot be repaired');
  const aliases = policy.aliases[key] ?? [];
  if (
    target?.by !== 'role' ||
    target.role !== 'button' ||
    target.page ||
    target.within ||
    target.name !== edit.from ||
    edit.to === edit.from ||
    ![edit.from, edit.to].every(
      (name) => aliases.includes(name) && !policy.protectedLabels.includes(name),
    )
  )
    throw new Error('Protected copy or unapproved change');
  if (
    identity.role !== target.role ||
    identity.alias !== edit.to ||
    identity.form !== 'login-form' ||
    identity.oldCount !== 0 ||
    identity.newCount !== 1 ||
    !identity.visible ||
    !identity.enabled ||
    !identity.unique ||
    !identity.reproduced ||
    identity.submissions.original !== 0 ||
    identity.submissions.reproduction !== 0 ||
    identity.submissions.exploration !== 1 ||
    identity.submissions.empty !== 1
  )
    throw new Error('Insufficient evidence of equivalent control');
  // Preserve the original byte layout, then check against an independent typed edit.
  const name = JSON.stringify(edit.from);
  const lines = source.split('\n');
  const candidates = lines.flatMap((line, i) => (line.includes(`"name": ${name}`) ? [i] : []));
  if (candidates.length !== 1) throw new Error('Ambiguous name edit');
  const index = candidates[0]!;
  lines[index] = lines[index]!.replace(`"name": ${name}`, `"name": ${JSON.stringify(edit.to)}`);
  const next = lines.join('\n');
  const wanted = structuredClone(plan);
  wanted.targets[key] = { ...target, name: edit.to };
  if (!isDeepStrictEqual(JSON.parse(next), wanted)) throw new Error('Unexpected plan diff');
  return next;
}

export function verifyRename(
  base: Compiled,
  source: string,
  markdown: string,
  candidate: Compiled,
  plan: string,
  proposedMarkdown: string,
  edit: Rename,
  identity: Identity,
  policy: Policy,
) {
  if (
    source === plan ||
    proposedMarkdown !== markdown ||
    renamePlan(base, source, edit, identity, policy) !== plan ||
    !isDeepStrictEqual(candidate.scenario, base.scenario) ||
    !isDeepStrictEqual(JSON.parse(plan), candidate.plan) ||
    !isDeepStrictEqual(assertions(candidate), assertions(base))
  )
    throw new Error('Repair changes more than the action label');
}

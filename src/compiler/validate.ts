import {
  Text,
  type Check,
  type CompiledCase,
  type Locator,
  type Plan,
  type Policy,
  type Scenario,
} from '../../contracts/v2';
import { CompileError } from './errors';
import { planLine } from './plan';
import type { ScenarioLines } from './scenario';

export interface Sources {
  id: string;
  files: { scenario: string; plan: string };
  json: string;
  scenario: Scenario;
  lines: ScenarioLines;
  plan: Plan;
  policy: Policy;
}

/** Cross-checks scenario, plan and policy, then expands rows into cases. */
export function buildCases(sources: Sources): CompiledCase[] {
  const { id, files, json, scenario, lines, plan, policy } = sources;
  const errors: string[] = [];
  const inScenario = (line: number, message: string) =>
    errors.push(`${files.scenario}:${line}: ${message}`);
  const inPlan = (pattern: string, message: string) =>
    errors.push(`${files.plan}:${planLine(json, pattern)}: ${message}`);

  if (scenario.id !== id) inScenario(2, `scenario id must match the file name '${id}'`);
  if (plan.scenario !== id) inPlan('"scenario"', `plan scenario must be '${id}'`);
  if (scenario.app !== policy.app) inScenario(2, `app must be '${policy.app}'`);
  const fixtureKeys = Object.hasOwn(policy.fixtures, scenario.fixture)
    ? policy.fixtures[scenario.fixture]
    : undefined;
  if (!fixtureKeys) inScenario(2, `unknown fixture '${scenario.fixture}'`);
  for (const [name, kind] of Object.entries(scenario.inputs)) {
    if (kind === 'literal' && policy.credentials.includes(name))
      inScenario(2, `credential '${name}' cannot be a literal`);
  }

  const stepIds = scenario.steps.map((step) => step.id);
  const planIds = plan.steps.map((step) => step.id);
  if (stepIds.join() !== planIds.join())
    inPlan('"steps"', `plan steps must be ${stepIds.join(', ')} once and in order`);

  const popups = plan.steps.flatMap((step, index) => (step.op === 'openPopup' ? [index] : []));
  if (popups.length > 1) inPlan('"openPopup"', 'only one openPopup is allowed');
  const popupAt = popups[0] ?? Infinity;

  const used = new Set<string>();
  const filled = new Set<string>();
  /** Resolves a target used at a step, rejecting stale names and child pages that do not exist yet. */
  const resolve = (name: string, at: number, report: (message: string) => void) => {
    const locator = Object.hasOwn(plan.targets, name) ? plan.targets[name] : undefined;
    if (!locator) report(`unknown target '${name}'`);
    else if (locator.page === 'child' && at < popupAt)
      report(`target '${name}' is on the child page before it opens`);
    used.add(name);
    return locator;
  };
  const isRole = (locator: Locator | undefined, role: string) =>
    !locator || (locator.by === 'role' && locator.role === role);

  plan.steps.forEach((step, index) => {
    const report = (message: string) => inPlan(`"${step.id}"`, `step '${step.id}': ${message}`);
    if (step.op === 'goto') {
      if (!policy.routes.includes(step.path)) report('unapproved route');
      return;
    }
    // The popup target itself lives on the opener, so it resolves before the child exists.
    const at = step.op === 'openPopup' ? -1 : index;
    const locator = resolve(step.target, at, report);
    if (step.op === 'fill') {
      filled.add(step.column);
      const kind = Object.hasOwn(scenario.inputs, step.column)
        ? scenario.inputs[step.column]
        : undefined;
      if (!kind) report(`undeclared column '${step.column}'`);
      if (locator && locator.by !== 'label' && locator.role !== 'textbox')
        report('fill needs a label or textbox target');
      const label = locator?.by === 'label' ? locator.text : locator?.name;
      if (kind === 'literal' && (!label || policy.protectedLabels.includes(label)))
        report('a protected or unnamed field cannot take a literal');
    } else if (step.op === 'submitWhilePending') {
      if (!Object.hasOwn(policy.requests, step.request)) report('unregistered request');
      if (!isRole(resolve(step.indicator, index, report), 'progressbar'))
        report('indicator must be a progressbar');
    } else if (step.op === 'openPopup') {
      if (!isRole(locator, 'link')) report('popup target must be a link');
      if (!isRole(resolve(step.table, -1, report), 'table')) report('table must be a table');
    }
  });
  for (const name of Object.keys(scenario.inputs)) {
    if (!filled.has(name)) inScenario(2, `input '${name}' is never filled`);
  }

  const outcomes = new Set(scenario.rows.map((row) => row.outcome));
  scenario.checks.forEach((check, index) => {
    const report = (message: string) =>
      inScenario(lines.checks[index]!, `check '${check.id}': ${message}`);
    const at = stepIds.indexOf(check.after);
    if (at < 0) report(`unknown step '${check.after}'`);
    if (check.when !== 'all' && !outcomes.has(check.when))
      report(`no case has outcome '${check.when}'`);
    if (check.expected !== '$message' && check.expected.includes('$message'))
      report('$message must be the whole expected value');
    const onPage = check.target === 'page' || check.target === 'child';
    if (check.check === 'titleContains' || check.check === 'pathEquals') {
      if (!onPage) report('target must be page or child');
      if (check.target === 'child' && at < popupAt) report('child page is not open yet');
    } else if (check.check === 'geometry' || check.check === 'screenshot') {
      if (check.target !== 'page') report('target must be page');
    } else {
      const locator = resolve(check.target, at, report);
      if (check.check === 'firstRow' && !isRole(locator, 'table'))
        report('firstRow needs a table target');
    }
  });
  for (const name of Object.keys(plan.targets)) {
    if (!used.has(name)) inPlan(`"${name}"`, `unused target '${name}'`);
  }

  const expectedProblem = (check: Check): string | undefined => {
    const value = check.expected;
    if (check.check === 'pathEquals' && !policy.routes.includes(value)) return 'unapproved route';
    if (check.check === 'visible' && value !== 'true') return "expected must be 'true'";
    if (check.check === 'firstRow' && value !== policy.document)
      return `expected must be '${policy.document}'`;
    if (check.check === 'geometry' && value !== 'dashboard') return "expected must be 'dashboard'";
    if (
      check.check === 'screenshot' &&
      (value !== 'dashboard-after-login.png' || !policy.baselines.includes(value))
    )
      return 'unapproved baseline';
    return undefined;
  };

  const cases = scenario.rows.map((row, rowIndex): CompiledCase => {
    const caseId = `${scenario.id}/${row.row}`;
    const report = (message: string) => inScenario(lines.rows[rowIndex]!, `${caseId}: ${message}`);
    for (const [name, kind] of Object.entries(scenario.inputs)) {
      const value = row[name]!;
      // The rejected value is never echoed: it may be a pasted secret.
      if (kind === 'fixture' && value !== '' && !fixtureKeys?.includes(value))
        report(`column '${name}' is not a registered fixture key`);
    }

    const applicable = scenario.checks
      .map((check, index) => ({ check, index, at: stepIds.indexOf(check.after) }))
      .filter(({ check }) => check.when === 'all' || check.when === row.outcome)
      .sort((a, b) => a.at - b.at);
    const message = row.message ?? '';
    const usesMessage = applicable.some(({ check }) => check.expected === '$message');
    if (usesMessage && !message) report('a message is required');
    if (!usesMessage && message) report('message is not used by any check');
    if (message.includes('$message')) report('message cannot substitute');

    const checks = applicable.map(({ check, index }) => {
      const resolved =
        check.expected === '$message' ? { ...check, expected: message } : { ...check };
      // Text rules apply to the substituted value too.
      if (check.expected === '$message' && message && !Text.safeParse(message).success)
        report('message is not valid expected text');
      const problem = expectedProblem(resolved);
      if (problem) inScenario(lines.checks[index]!, `${caseId}: check '${check.id}': ${problem}`);
      return resolved;
    });

    const terminal = applicable.filter(({ at }) => at === stepIds.length - 1);
    if (!terminal.length) report('no check after the last step');
    if (
      row.outcome === 'success' &&
      !terminal.some(({ check }) => check.check === 'pathEquals' && check.target === 'page')
    )
      report('success needs a pathEquals check on page after the last step');
    for (const step of plan.steps) {
      if (
        step.op === 'openPopup' &&
        !applicable.some(
          ({ check, at }) =>
            check.check === 'firstRow' && check.target === step.table && at < popupAt,
        )
      )
        report(`openPopup needs an earlier firstRow check on '${step.table}'`);
    }

    return {
      id: caseId,
      scenario: scenario.id,
      row: row.row!,
      outcome: row.outcome!,
      inputs: { ...scenario.inputs },
      values: { ...row },
      steps: structuredClone(plan.steps),
      targets: structuredClone(plan.targets),
      checks,
    };
  });

  if (errors.length) throw new CompileError([...new Set(errors)]);
  return cases;
}

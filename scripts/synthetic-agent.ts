// HARNESS-SYNTHETIC-FIXTURE. This local wire-protocol fixture runs in a separate,
// disposable home. It has no imports of scenario data, plans, policy, or models.
import type { Requirement } from '../contracts/authoring';
import type { Plan, Scenario, Check, Action, Locator } from '../contracts/v2';

type Request = {
  operation: string;
  brief: Requirement;
  controls: { email: string; password: string; submit: string };
  observationId: string;
  candidates: { candidateId: string; role: string; hasValue: boolean }[];
  category: string;
  run: string;
  from: string;
  alias: string;
};
function draft({ brief, controls }: Request) {
  const { id: requirement, scenario: id, fixture, app, outcomes: o } = brief;
  const scenario: Scenario = {
    schema: 2,
    id,
    requirement,
    app,
    fixture,
    inputs: {},
    tags: [],
    title: '',
    rows: [],
    steps: [],
    checks: [],
  };
  const plan: Plan = { schema: 2, scenario: id, steps: [], targets: {} };
  function step(action: Action, text: string) {
    plan.steps.push(action);
    scenario.steps.push({ id: action.id, text });
  }
  function check(
    id: string,
    when: string,
    check: Check['check'],
    target: string,
    expected: string,
  ) {
    scenario.checks.push({ id, when, check, target, expected, after: plan.steps.at(-1)!.id });
  }
  function role(role: Extract<Locator, { by: 'role' }>['role'], name?: string) {
    return { by: 'role' as const, role, ...(name ? { name } : {}) };
  }
  const path = brief.routes[0]!;
  if (id === 'auth-login' || id === 'auth-pending') {
    const pending = id === 'auth-pending';
    scenario.inputs = { email: 'fixture', password: 'fixture' };
    scenario.title = pending
      ? 'Show progress until sign-in completes'
      : 'Sign in with valid and invalid credentials';
    scenario.tags = pending ? ['auth', 'pending'] : ['smoke', 'auth'];
    const member = { email: 'member.email', password: 'member.password' };
    scenario.rows = pending
      ? [{ row: 'member', ...member, outcome: 'success' }]
      : [
          { row: 'valid', ...member, outcome: 'success', message: o.greeting },
          {
            row: 'wrong-password',
            ...member,
            password: 'wrong.password',
            outcome: 'denied',
            message: o.denial,
          },
          {
            row: 'unknown-user',
            ...member,
            email: 'absent.email',
            outcome: 'denied',
            message: o.denial,
          },
          {
            row: 'empty-password',
            ...member,
            password: '',
            outcome: 'required',
            message: o.passwordRequired,
          },
          {
            row: 'empty-email',
            ...member,
            email: '',
            outcome: 'required',
            message: o.emailRequired,
          },
        ];
    step({ id: 'open', op: 'goto', path }, 'Open the sign-in page.');
    if (!pending) check('title', 'all', 'titleContains', 'page', o.title!);
    for (const name of ['email', 'password'] as const) {
      const target = name + 'Field';
      step({ id: name, op: 'fill', target, column: name }, 'Enter the ' + name + ' for this row.');
      plan.targets[target] = { by: 'label', text: controls?.[name] ?? name };
    }
    plan.targets.submitButton = role('button', pending ? undefined : controls?.submit);
    if (pending) {
      plan.targets.progress = role('progressbar', o.progress);
      step(
        {
          id: 'submit',
          op: 'submitWhilePending',
          target: 'submitButton',
          request: 'sign-in',
          indicator: 'progress',
        },
        'Hold the sign-in request, check progress, release it and check that progress ends.',
      );
    } else step({ id: 'submit', op: 'click', target: 'submitButton' }, 'Submit the sign-in form.');
    plan.targets.welcome = { ...role('heading'), within: 'main' };
    check('destination', 'success', 'pathEquals', 'page', o.destination!);
    check('greeting', 'success', 'visibleText', 'welcome', pending ? o.greeting! : '$message');
    if (!pending) {
      plan.targets.avatar = { ...role('img', o.avatar), within: 'navigation' };
      plan.targets.notice = role('alert');
      check('identity', 'success', 'visible', 'avatar', 'true');
      check('rejection', 'denied', 'visibleText', 'notice', '$message');
      check('validation', 'required', 'visibleText', 'notice', '$message');
    }
  } else if (id === 'dashboard-layout' || id === 'dashboard-pixels') {
    const visual = id === 'dashboard-pixels';
    scenario.tags = ['dashboard', visual ? 'visual' : 'layout'];
    scenario.title = visual
      ? 'Match the fixed desktop Chromium dashboard reference'
      : 'Keep the summary cards below navigation and right of the sidebar';
    scenario.rows = [{ row: 'desktop', outcome: 'ready' }];
    step(
      { id: 'open', op: 'goto', path },
      'Open the seeded dashboard at the approved desktop viewport.',
    );
    if (visual) check('pixels', 'ready', 'screenshot', 'page', o.baseline!);
    else {
      plan.targets.avatar = { ...role('img', o.avatar), within: 'navigation' };
      check('identity', 'all', 'visible', 'avatar', 'true');
      check('layout', 'ready', 'geometry', 'page', o.layout!);
    }
  } else if (id === 'document-preview') {
    scenario.tags = ['documents', 'popup'];
    scenario.title = 'Preview the first document and keep the list open';
    scenario.rows = [{ row: 'first-document', outcome: 'ready' }];
    step({ id: 'open', op: 'goto', path }, 'Open the list and identify the first document.');
    plan.targets.documents = role('table', 'Documents');
    check('first', 'all', 'firstRow', 'documents', o.first!);
    plan.targets.previewLink = role('link', 'Preview');
    step(
      {
        id: 'preview',
        op: 'openPopup',
        target: 'previewLink',
        opener: 'page',
        child: 'child',
        table: 'documents',
      },
      'Open Preview on that row in its own tab.',
    );
    plan.targets.viewer = { ...role('region', o.viewer), page: 'child' };
    check('document', 'ready', 'pathEquals', 'child', o.destination!);
    check('viewer', 'ready', 'visible', 'viewer', 'true');
    check('opener', 'ready', 'pathEquals', 'page', o.opener!);
    check('list', 'ready', 'visible', 'documents', 'true');
  } else return { kind: 'abstain', reason: 'insufficient-evidence' } as const;
  return { kind: 'draft', scenario, plan } as const;
}
function answer(request: Request) {
  const { operation, brief } = request;
  switch (operation) {
    case 'plan-coverage': {
      const proposal = draft(request);
      const cases =
        proposal.scenario?.rows.map(({ row, outcome, email, password }) => ({
          id: row,
          outcome,
          fixtures: [email, password].filter(Boolean),
          source: brief.id,
        })) ?? [];
      return {
        requirement: brief.id,
        cases,
        uncovered: [],
        questions: cases.length ? [] : ['Which outcomes are required?'],
      };
    }
    case 'explore': {
      const item =
        request.candidates.find((c) => c.role === 'textbox' && c.hasValue) ??
        request.candidates.find((c) => c.role === 'button')!;
      return {
        observationId: request.observationId,
        candidateId: item.candidateId,
        op: item.role === 'button' ? 'click' : 'fill',
      };
    }
    case 'bind-steps':
      return draft(request);
    case 'diagnose':
      return { category: request.category, evidence: [request.run] };
    case 'repair':
      return {
        kind: 'rename',
        scenario: brief.scenario,
        step: 'submit',
        from: request.from,
        to: request.alias,
      };
    default:
      throw new Error('Unsupported synthetic operation');
  }
}

const argv = process.argv.slice(2);
const provider = process.env.SYNTHETIC_PROVIDER;
if (argv[0] === '--version') {
  console.log('synthetic wire fixture 1.0.0');
} else {
  const input = provider === 'agy' ? argv.at(-1)! : await Bun.stdin.text();
  const [message, ...commands] = input.split('\n');
  const result = answer(JSON.parse(message!) as Request);
  for (const path of commands.filter((line) => line.startsWith('/'))) {
    if (
      process.env.HARNESS_CHILD ||
      !/^\/(?:private\/)?tmp\/(?:pilot-[\w-]+\/|pwr\.[\w-]+\/tmp\/)?hl-[\w-]+\/call-(codex|claude|agy)$/.test(
        path,
      )
    )
      throw new Error('Invalid synthetic peer path');
    const proc = Bun.spawn([path], { stdin: 'ignore', stdout: 'pipe', stderr: 'ignore' });
    const response = (await new Response(proc.stdout).json()) as { ok: boolean };
    if ((await proc.exited) !== 0 || !response.ok) throw new Error('Missing peer response');
  }
  if (provider === 'codex') {
    await Bun.write('final.json', JSON.stringify(result));
    console.log(JSON.stringify({ type: 'turn.completed' }));
  } else if (provider === 'claude') {
    console.log(
      JSON.stringify({
        type: 'result',
        subtype: 'success',
        is_error: false,
        structured_output: result,
        model: 'synthetic',
        total_cost_usd: 0,
      }),
    );
  } else if (provider === 'agy') {
    console.log(
      JSON.stringify({
        status: 'SUCCESS',
        structured_output: result,
        model: 'synthetic',
        total_cost_usd: 0,
      }),
    );
  } else throw new Error('Unknown synthetic profile');
}

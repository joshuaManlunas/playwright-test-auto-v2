import { join } from 'node:path';
import type { Arguments } from '../arguments';
import { compilePair, renderScenario } from '../compiler';
import { hashData, json, saveJson } from '../files';
import {
  acceptedPair,
  allocate,
  stageEvidence,
  transition,
  writeCandidate,
  type Job,
} from '../jobs';
import { classify, renamePlan, type Identity } from '../repair';
import { inventory } from '../runner/inventory';
import { readRun, runBrowser, type RunSummary } from '../runner/execute';
import { loadApproved, loadPolicy, requirement } from '../suite';
import { Coordinator, Abstain, Unresolved } from './coordinator';
import { observe } from './observe';
import type { Requirement } from '../../contracts/authoring';
import { ExplorerError } from './explorer';

async function generate(job: Job, brief: Requirement, model: Coordinator, dir: string) {
  const policy = loadPolicy();
  const previous = acceptedPair(brief);
  const known = previous?.pair.cases.map((c) => c.row) ?? [];
  const coverage = await model.ask('plan-coverage', {
    brief,
    known,
    fixtures: policy.fixtures[brief.fixture],
  });
  if (
    coverage.requirement !== brief.id ||
    coverage.cases.some(
      (c) =>
        c.source !== brief.id ||
        c.fixtures.some((key) => !policy.fixtures[brief.fixture]?.includes(key)),
    )
  )
    throw new Error('Unbound coverage');
  saveJson(join(dir, 'coverage.json'), {
    ...coverage,
    newRows: coverage.cases.filter((c) => !known.includes(c.id)).map((c) => c.id),
    reused: coverage.cases.filter((c) => known.includes(c.id)).map((c) => c.id),
  });
  if (coverage.questions.length || coverage.uncovered.length || !coverage.cases.length)
    throw new Abstain(`Unsupported requirement ${brief.id}. Review the coverage questions.`);
  const controls =
    brief.fixture === 'login-actors' ? (await observe(job.build, dir, model)).controls : undefined;
  const draft = await model.ask('bind-steps', { brief, coverage, controls }, true);
  if (draft.kind === 'abstain') throw new Abstain(draft.reason);
  const markdown = renderScenario(draft.scenario);
  const plan = json(draft.plan);
  const candidate = compilePair(brief.scenario, markdown, plan, policy);
  if (
    hashData(coverage.cases.map((c) => [c.id, c.outcome])) !==
    hashData(candidate.cases.map((c) => [c.row, c.outcome]))
  )
    throw new Error('Coverage and proposed rows disagree');
  writeCandidate(job, markdown, plan);
}

async function repair(
  job: Job,
  brief: Requirement,
  model: Coordinator,
  dir: string,
  original: RunSummary,
) {
  const category = classify(original.status, original.firstFailure?.reason);
  const failure = original.firstFailure;
  const diagnosis = await model.ask('diagnose', {
    run: original.id,
    category,
    reason: failure?.reason,
  });
  if (diagnosis.category !== category || !diagnosis.evidence.includes(original.id))
    throw new Abstain('Conflicting diagnosis');
  if (category !== 'locator' || !failure || brief.scenario !== 'auth-login')
    throw new Abstain(`${category}: preserve the original test`);
  if (failure.loginAttempts !== 0) throw new Abstain('Cannot exclude a previous sign-in attempt');
  const { suite, policy, base } = loadApproved({ scenario: brief.scenario });
  const old = acceptedPair(brief)!;
  const submit = old.pair.plan.targets.submitButton;
  if (submit?.by !== 'role' || !submit.name || submit.role !== 'button')
    throw new Abstain('Missing action identity');
  const input = inventory(suite, policy, original.build, failure.project);
  input.entries = input.entries.filter((e) => e.item.id === failure.title);
  const repeat = await runBrowser(input, { purpose: 'reproduction', base, build: original.build });
  if (
    repeat.status !== 'failed' ||
    repeat.firstFailure?.reason !== failure.reason ||
    repeat.firstFailure.loginAttempts !== 0
  )
    throw new Abstain('Miss did not reproduce');
  job.runs.push({ id: repeat.id, hash: hashData(repeat) });
  const observed = await observe(original.build, dir);
  const initial = observed.observations[0];
  if (!initial) throw new Abstain('Missing initial observation');
  const alias = observed.controls.submit;
  const buttons = initial.candidates.filter((c) => c.role === 'button');
  const matches = buttons.filter((c) => c.name === alias);
  const button = matches[0];
  if (matches.length !== 1 || !button) throw new Abstain('No unique equivalent control');
  const identity: Identity = {
    role: button.role,
    form: button.identity.form?.id ?? '',
    oldCount: buttons.filter((c) => c.name === submit.name).length,
    newCount: matches.length,
    visible: button.visible,
    enabled: button.enabled,
    unique: button.identity.uniqueInScope,
    alias,
    reproduced: true,
    submissions: {
      original: failure.loginAttempts,
      reproduction: repeat.firstFailure.loginAttempts,
      ...observed.submissions,
    },
  };
  const edit = await model.ask(
    'repair',
    { brief, from: submit.name, alias, step: 'submit', identity, run: original.id },
    true,
  );
  if (edit.kind === 'abstain') throw new Abstain(edit.reason);
  const plan = renamePlan(old.pair, old.plan, edit, identity, policy);
  job.rename = edit;
  job.identity = identity;
  writeCandidate(job, old.markdown, plan);
}

export async function propose(args: Extract<Arguments, { command: 'author' | 'diagnose' }>) {
  const original = args.command === 'diagnose' ? readRun(args.run) : undefined;
  if (original && (original.purpose !== 'replay' || original.status === 'passed'))
    throw new Error('Diagnosis requires a failed replay');
  const scenario = original?.firstFailure?.title.split('/')[0];
  if (original && !scenario) {
    console.log('abstained: infrastructure failure before a case could be identified');
    process.exitCode = 1;
    return;
  }
  const brief =
    args.command === 'author'
      ? requirement(args.requirement)
      : requirement(loadApproved({ scenario }).suite[0]!.scenario.requirement);
  const { job, reused } = allocate(brief, original?.build ?? 'good', original?.id);
  if (reused) {
    console.log(`${job.id} existing proposal. ${job.status}`);
    return;
  }
  console.log(`${job.id} new proposal. ${args.transport} transport for ${args.harness}.`);
  const dir = stageEvidence(job);
  const model = new Coordinator(args, dir);
  try {
    if (original) {
      if (
        original.base !== job.base ||
        original.commit !== job.commit ||
        original.verifier !== job.verifier
      )
        throw new Error('Stale failing run');
      await repair(job, brief, model, dir, original);
    } else await generate(job, brief, model, dir);
    console.log(job.status);
  } catch (error) {
    const status =
      error instanceof Abstain
        ? 'abstained'
        : error instanceof Unresolved || error instanceof ExplorerError
          ? 'unresolved'
          : 'rejected';
    const message = error instanceof Error ? error.message : status;
    transition(job, status, message);
    console.log(status, message);
    process.exitCode = status === 'abstained' ? 1 : 2;
  } finally {
    await model.close();
  }
}

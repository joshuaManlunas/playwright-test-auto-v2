import { existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import type { Arguments } from './arguments';
import { hashData, readText, save, saveJson } from './files';
import {
  candidateDir,
  checkCandidate,
  describeChecks,
  jobDir,
  pairFiles,
  readJob,
  transition,
  type Job,
} from './jobs';
import { coverageDiff } from './repair';
import { negativeInventory } from './runner/controls';
import { readRun, runBrowser, type RunSummary } from './runner/execute';
import { inventory } from './runner/inventory';
import { approvalPath, binding, loadApproved, readManifest } from './suite';

function packet(job: Job) {
  const { brief, old, data, markdown, plan } = checkCandidate(job);
  const changes = coverageDiff(old?.pair, data);
  const results = job.runs.map(({ id, hash }) => {
    const r = readRun(id);
    if (
      hashData(r) !== hash ||
      r.base !== job.base ||
      r.commit !== job.commit ||
      r.verifier !== job.verifier ||
      r.build !== job.build
    )
      throw new Error('Verification evidence changed');
    return r;
  });
  return {
    job: job.id,
    build: job.build,
    source: job.commit,
    base: job.base,
    verifier: job.verifier,
    bindings: binding(
      data,
      { reviewer: 'pending', kind: 'local-review', job: job.id },
      '.',
      candidateDir(job.id),
    ),
    requirement: brief,
    proposal: job.kind,
    original: job.original ? readRun(job.original) : undefined,
    evidence: job.evidence,
    edit: job.rename,
    identity: job.identity,
    changes,
    inventory: describeChecks(data),
    before: old ? { markdown: old.markdown, plan: old.plan } : undefined,
    after: { markdown, plan },
    results,
    rollback:
      'Revert the reviewed pair and its manifest together. Replay the selected application build.',
  };
}
const reviewFile = (job: Job) => join(jobDir(job.id), 'review.json');

function record(job: Job, result: RunSummary) {
  job.runs.push({ id: result.id, hash: hashData(result) });
  if (result.status !== 'passed')
    throw new Error(`Candidate evidence failed: ${result.id} (${result.status})`);
}

// Both verification and admission re-read the entire pair and its protected base.
export async function verifyCandidate(id: string) {
  const job = readJob(id);
  if (job.status !== 'validated') throw new Error('Expected a validated candidate');
  const lock = join(jobDir(id), 'verify.lock');
  save(lock, job.id);
  try {
    const { data, policy } = checkCandidate(job);
    const source = inventory([data], policy, job.build);
    const positives = structuredClone(source);
    if (job.scenario === 'auth-login') {
      const valid = source.entries.find((e) => e.item.row === 'valid');
      if (!valid) throw new Error('Missing valid login case');
      positives.entries.push({
        ...valid,
        title: valid.title + '@rerender',
        variant: job.build === 'renamed' ? 'renamed+rerender' : 'rerender',
      });
      const related = loadApproved({ scenario: 'auth-pending' }).suite;
      positives.entries.push(...inventory(related, policy, job.build).entries);
    }
    const opts = { build: job.build, base: job.base };
    record(job, await runBrowser(positives, { ...opts, purpose: 'candidate' }));
    const controls = negativeInventory(source);
    record(
      job,
      await runBrowser(controls.input, {
        ...opts,
        purpose: 'controls',
        failures: controls.failures,
      }),
    );
    const review = packet(job);
    saveJson(reviewFile(job), review);
    job.review = hashData(review);
    transition(job, 'verified');
    transition(job, 'awaiting-review');
    console.log(`${id} awaiting-review ${job.review}`);
    console.log(reviewFile(job));
  } catch (error) {
    if (job.status === 'validated' || job.status === 'verified')
      transition(job, 'rejected', error instanceof Error ? error.message : 'Evidence failed');
    throw error;
  } finally {
    unlinkSync(lock);
  }
}

export function reject(id: string) {
  const lock = '.runner/approval.lock';
  save(lock, id);
  try {
    const job = readJob(id);
    if (existsSync(join(jobDir(id), 'verify.lock'))) throw new Error('Verification still active');
    transition(job, 'rejected', 'Rejected by local reviewer');
    console.log(`${id} rejected`);
  } finally {
    unlinkSync(lock);
  }
}

export function accept(args: Extract<Arguments, { command: 'accept' }>) {
  const lock = '.runner/approval.lock';
  save(lock, args.job);
  try {
    const job = readJob(args.job);
    if (
      job.status !== 'awaiting-review' ||
      !job.review ||
      args.digest !== job.review ||
      args.build !== job.build
    )
      throw new Error('Approval must name the verified job, review digest and build');
    if (
      hashData(packet(job)) !== job.review ||
      hashData(JSON.parse(readText(reviewFile(job), 8 * 1024 * 1024))) !== job.review
    )
      throw new Error('Review packet changed');
    const { data, old, markdown, plan } = checkCandidate(job);
    const files = pairFiles(job.scenario);
    const before = readText(approvalPath);
    const manifest = readManifest();
    manifest.entries[job.scenario] = binding(
      data,
      { reviewer: args.reviewer, kind: 'local-review', job: job.id, evidence: job.review },
      '.',
      candidateDir(job.id),
    );
    // The protected record is written last. A partial write never validates.
    const rollback: (() => void)[] = [];
    try {
      for (const [path, text, previous] of [
        [files.scenario, markdown, old?.markdown],
        [files.plan, plan, old?.plan],
      ] as const) {
        if (previous === text) continue;
        if (previous !== undefined && readText(path) !== previous)
          throw new Error('Source changed during review');
        save(path, text, previous !== undefined);
        rollback.push(() =>
          previous === undefined ? unlinkSync(path) : save(path, previous, true),
        );
      }
      if (readText(approvalPath) !== before)
        throw new Error('Approval record changed during review');
      saveJson(approvalPath, manifest, true);
      rollback.push(() => save(approvalPath, before, true));
      loadApproved({ scenario: job.scenario });
      transition(job, 'accepted');
    } catch (error) {
      for (const restore of rollback.reverse()) restore();
      throw error;
    }
    console.log(
      `${job.id} accepted locally by ${args.reviewer}. Review and commit the pair with ${approvalPath}.`,
    );
  } finally {
    unlinkSync(lock);
  }
}

export function markReplayed(result: RunSummary, scenarios: string[]) {
  if (result.status !== 'passed' || result.purpose !== 'replay') return;
  const manifest = readManifest();
  for (const scenario of scenarios) {
    const id = manifest.entries[scenario]?.decision.job;
    if (!id || !existsSync(join(jobDir(id), 'state.json'))) continue;
    const job = readJob(id);
    if (
      job.status === 'accepted' &&
      job.build === result.build &&
      job.commit !== result.commit &&
      job.review === manifest.entries[scenario]?.decision.evidence
    ) {
      job.runs.push({ id: result.id, hash: hashData(result) });
      transition(job, 'replayed');
    }
  }
}

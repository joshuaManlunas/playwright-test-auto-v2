import { existsSync, lstatSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Requirement, Rename } from '../contracts/authoring';
import type { Compiled } from '../contracts/v2';
import type { Identity } from './repair';
import { compilePair, compileSuite } from './compiler';
import { artifactHashes, hashData, hashFile, readJson, readText, save, saveJson } from './files';
import { binding, loadPolicy, readManifest, requirement, validateScope } from './suite';
import { verifyRename } from './repair';
import { readRun } from './runner/execute';

export type Status =
  | 'draft'
  | 'validated'
  | 'verified'
  | 'awaiting-review'
  | 'accepted'
  | 'replayed'
  | 'abstained'
  | 'unresolved'
  | 'rejected';
export interface Job {
  id: string;
  status: Status;
  scenario: string;
  requirement: string;
  revision: number;
  base: string;
  commit: string;
  verifier: string;
  build: string;
  source: string;
  key: string;
  active: string;
  kind: 'author' | 'repair';
  original?: string;
  originalHash?: string;
  history: { status: Status; time: string; reason?: string }[];
  rename?: Rename;
  identity?: Identity;
  evidence?: string;
  candidate?: string;
  review?: string;
  runs: { id: string; hash: string }[];
}
const terminal: Status[] = ['replayed', 'abstained', 'unresolved', 'rejected', 'accepted'];
const next: Partial<Record<Status, Status>> = {
  draft: 'validated',
  validated: 'verified',
  verified: 'awaiting-review',
  'awaiting-review': 'accepted',
  accepted: 'replayed',
};
export function jobDir(id: string) {
  if (!/^J[a-f0-9]{32}$/.test(id)) throw new Error('Invalid proposal ID');
  return resolve('artifacts', 'jobs', id);
}
export const candidateDir = (id: string) => join(jobDir(id), 'candidate');
const stateFile = (id: string) => join(jobDir(id), 'state.json');
const sealFile = (id: string) => resolve('.runner', 'jobs', id);
const activeFile = (job: Job) => resolve('.runner', 'active', job.active);
const now = () => new Date().toISOString();

export function readJob(id: string): Job {
  const job = readJson(stateFile(id)) as Job;
  if (
    job.id !== id ||
    !/^[0-9a-f]{64}$/.test(job.active) ||
    hashData(job) !== readText(sealFile(id))
  )
    throw new Error('Invalid proposal state');
  return job;
}
export function transition(job: Job, status: Status, reason?: string) {
  if (
    next[job.status] !== status &&
    (terminal.includes(job.status) || !['abstained', 'unresolved', 'rejected'].includes(status))
  )
    throw new Error(`Invalid transition from ${job.status} to ${status}`);
  const current = readJob(job.id);
  if (current.status !== job.status) throw new Error('Proposal changed during operation');
  job.history.push({ status, time: now(), reason });
  job.status = status;
  saveJson(stateFile(job.id), job, true);
  save(sealFile(job.id), hashData(job), true);
  if (
    terminal.includes(status) &&
    existsSync(activeFile(job)) &&
    readText(activeFile(job)) === job.id
  )
    unlinkSync(activeFile(job));
}
function source(brief: Requirement) {
  return hashData({ brief, policy: loadPolicy(), schema: hashFile('contracts/v2.ts') });
}
export function allocate(brief: Requirement, build: string, original?: string) {
  const base = hashData(readManifest());
  const commit = process.env.RUNNER_COMMIT ?? 'unknown';
  if (commit === 'unknown') throw new Error('Authoring requires a versioned base');
  const verifier = process.env.RUNNER_BUILD_ID ?? 'development';
  const id = 'J' + crypto.randomUUID().replaceAll('-', '');
  const active = hashData([brief.scenario, base, commit]);
  const origin = original ? readRun(original) : undefined;
  const key = hashData([
    brief.id,
    brief.revision,
    active,
    build,
    origin?.firstFailure?.reason,
    origin?.firstFailure?.title,
  ]);
  const job: Job = {
    id,
    scenario: brief.scenario,
    requirement: brief.id,
    revision: brief.revision,
    status: 'draft',
    base,
    commit,
    verifier,
    build,
    source: source(brief),
    key,
    active,
    kind: original ? 'repair' : 'author',
    original,
    originalHash: origin ? hashData(origin) : undefined,
    history: [{ status: 'draft', time: now() }],
    runs: [],
  };
  try {
    save(activeFile(job), id);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const existing = readJob(readText(activeFile(job)));
    if (existing.key === key && existing.verifier === verifier && existing.source === job.source)
      return { job: existing, reused: true };
    throw new Error(`Active proposal ${existing.id} must be resolved or rejected first`, {
      cause: error,
    });
  }
  try {
    saveJson(stateFile(id), job);
    save(sealFile(id), hashData(job));
  } catch (error) {
    unlinkSync(activeFile(job));
    throw error;
  }
  return { job, reused: false };
}

export function checkBase(job: Job) {
  const brief = requirement(job.requirement);
  if (
    (process.env.RUNNER_COMMIT ?? 'unknown') !== job.commit ||
    (process.env.RUNNER_BUILD_ID ?? 'development') !== job.verifier ||
    source(brief) !== job.source ||
    hashData(readManifest()) !== job.base ||
    brief.scenario !== job.scenario ||
    brief.revision !== job.revision ||
    (job.original && hashData(readRun(job.original)) !== job.originalHash)
  )
    throw new Error('Stale proposal base, verifier, source or failure evidence');
  return brief;
}
export function pairFiles(id: string, root = '.') {
  return {
    scenario: join(root, 'scenarios', id + '.test.md'),
    plan: join(root, 'plans', id + '.plan.json'),
  };
}
export function acceptedPair(brief: Requirement) {
  const id = brief.scenario;
  const record = readManifest().entries[id];
  const files = pairFiles(id);
  if (!record) {
    if (existsSync(files.scenario) || existsSync(files.plan))
      throw new Error('Unapproved pair already exists');
    return undefined;
  }
  const markdown = readText(files.scenario);
  const plan = readText(files.plan);
  const pair = compilePair(id, markdown, plan, loadPolicy());
  const current = binding(pair, record.decision);
  // A reviewed requirement can have advanced while its old pair is still present.
  const updated = brief.revision > record.revision;
  const prior = updated
    ? {
        ...current,
        revision: record.revision,
        requirement: record.requirement,
        routes: record.routes,
      }
    : current;
  if (hashData(prior) !== hashData(record)) throw new Error('Stale approved pair');
  return { markdown, plan, pair };
}

export function writeCandidate(job: Job, markdown: string, plan: string) {
  const dir = candidateDir(job.id);
  const files = pairFiles(job.scenario, dir);
  save(files.scenario, markdown);
  save(files.plan, plan);
  job.candidate = hashData(artifactHashes(dir));
  job.evidence = hashData(artifactHashes(join(jobDir(job.id), 'evidence')));
  const result = checkCandidate(job);
  transition(job, 'validated');
  return result;
}
export function checkCandidate(job: Job) {
  const brief = checkBase(job);
  const policy = loadPolicy();
  const dir = candidateDir(job.id);
  if (!lstatSync(dir).isDirectory() || readdirSync(dir).sort().join(',') !== 'plans,scenarios')
    throw new Error('Unexpected candidate files');
  if (
    hashData(artifactHashes(dir)) !== job.candidate ||
    hashData(artifactHashes(join(jobDir(job.id), 'evidence'))) !== job.evidence
  )
    throw new Error('Proposal data or evidence changed');
  const pairs = compileSuite(dir, policy);
  const data = pairs[0]!;
  if (pairs.length !== 1 || data.scenario.id !== brief.scenario)
    throw new Error('Unexpected candidate scope');
  validateScope(data, brief, policy);
  const old = acceptedPair(brief);
  const files = pairFiles(job.scenario, dir);
  const markdown = readText(files.scenario);
  const plan = readText(files.plan);
  if (job.kind === 'repair') {
    if (!old || !job.rename || !job.identity || !job.original)
      throw new Error('Missing repair identity');
    verifyRename(
      old.pair,
      old.plan,
      old.markdown,
      data,
      plan,
      markdown,
      job.rename,
      job.identity,
      policy,
    );
  }
  return { brief, data, old, markdown, plan, policy };
}
export function stageEvidence(job: Job) {
  const path = join(jobDir(job.id), 'evidence');
  mkdirSync(path, { mode: 0o700 });
  return path;
}

export function describeChecks(pair: Compiled) {
  return pair.cases.map((c) => ({
    case: c.id,
    steps: c.steps.map((s) => s.id),
    checks: c.checks,
    targets: c.targets,
  }));
}

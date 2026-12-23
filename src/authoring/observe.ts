import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ExplorerError, withExplorer, type Observation } from './explorer';
import { startPortal } from '../fixture';
import { saveJson } from '../files';
import { revision } from '../platform';
import { Abstain, type Coordinator } from './coordinator';

function requestAction(coordinator: Coordinator) {
  return async ({ observationId, candidates }: Observation) => {
    const action = await coordinator.ask('explore', {
      observationId,
      candidates: candidates.map(({ candidateId, role, hasValue, name }) => ({
        candidateId,
        role,
        hasValue,
        name,
      })),
    });
    if (action.fixtureKey !== undefined) throw new Abstain('Exploration can only clear inputs');
    return action;
  };
}

export async function observe(build: string, dir: string, coordinator?: Coordinator) {
  const portal = startPortal(build);
  let attemptRoot: string | undefined;
  try {
    attemptRoot = mkdtempSync(join(tmpdir(), 'explore-'));
    portal.assertReady();
    const { result, cleanup } = await withExplorer(
      {
        origin: portal.origin,
        bunBin: process.execPath,
        repoRoot: process.cwd(),
        expectedBunRevision: revision,
        attemptRoot,
        maxActions: 3,
      },
      async (explorer) => {
        await explorer.open('/login');
        const proof = await explorer.proveClearedFormSubmit(
          coordinator && requestAction(coordinator),
        );
        const { email, password, submit } = proof.controls;
        return {
          controls: { email: email.name, password: password.name, submit: submit.name },
          observations: Object.values(proof.observations),
          daemon: proof.daemon,
        };
      },
    );
    const submissions = { exploration: portal.loginAttempts, empty: portal.emptySubmissions };
    saveJson(join(dir, 'observations.json'), { ...result, submissions, cleanup });
    if (submissions.exploration !== 1 || submissions.empty !== 1)
      throw new Abstain('Expected one validation request with both fields empty');
    return { ...result, submissions };
  } catch (error) {
    if (
      error instanceof ExplorerError &&
      ['AMBIGUOUS_CONTROL', 'ACTION_REJECTED', 'POSTCONDITION_FAILED'].includes(error.code)
    )
      throw new Abstain(error.message);
    throw error;
  } finally {
    if (attemptRoot) rmSync(attemptRoot, { recursive: true, force: true });
    portal.close();
  }
}

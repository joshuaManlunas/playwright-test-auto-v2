import { chmodSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { z } from 'zod';
import { onInterrupt } from './interrupt';
import { operations, modelSchema } from '../../contracts/authoring';
import { assertRedacted, checkExports } from '../runner/redaction';
import { digest, readText, save, saveJson } from '../files';
import { HarnessJob, HARNESSES, type Harness, type Profile, type Operation } from './harness';

export type ModelOptions = {
  harness: Harness;
  peer?: Harness[];
  transport: 'disabled' | 'synthetic';
};
type Result<T extends Operation> = z.infer<(typeof operations)[T]>;

export class Unresolved extends Error {}
export class Abstain extends Error {}

function syntheticProfiles(root: string) {
  // The trusted fixture is a self-contained stand-in for the three wire formats.
  // No vendor executable or inherited sign-in is reachable from this command.
  const program = `#!${process.execPath}\n${readText('scripts/synthetic-agent.ts')}`;
  const executable = join(root, 'synthetic.ts');
  save(executable, program);
  chmodSync(executable, 0o500);
  const profiles: Partial<Record<Harness, Profile>> = {};
  for (const provider of HARNESSES) {
    const home = join(root, provider);
    mkdirSync(home, { mode: 0o700 });
    profiles[provider] = {
      kind: 'synthetic',
      executable,
      sha256: digest(program),
      version: '1.0.0',
      home,
      env: { SYNTHETIC_PROVIDER: provider },
      coordinatorPermissionArgs: () => [],
    };
  }
  return profiles;
}

export class Coordinator {
  private readonly root = mkdtempSync('/tmp/pilot-');
  private readonly job: HarnessJob;
  private calls = 0;
  private readonly unregister: () => void;
  constructor(
    private readonly options: ModelOptions,
    private readonly evidenceDir: string,
  ) {
    const profiles = options.transport === 'synthetic' ? syntheticProfiles(this.root) : {};
    this.job = new HarnessJob({
      coordinator: options.harness,
      profiles,
      root: this.root,
      supervisorBuild: process.env.RUNNER_BUILD_ID,
    });
    this.unregister = onInterrupt(() => {
      void this.job.close();
    });
  }
  async ask<T extends Operation>(operation: T, context: object, peer = false): Promise<Result<T>> {
    const redactedPrompt = JSON.stringify({ operation, ...context });
    assertRedacted(Buffer.from(redactedPrompt));
    const request = await this.job.run({
      operation,
      redactedPrompt,
      schema: modelSchema(operation),
      validate: (value) => operations[operation].parse(value) as Result<T>,
      peers: peer ? this.options.peer?.map((harness) => ({ harness })) : [],
    });
    const file = join(this.evidenceDir, `${++this.calls}-${operation}.json`);
    if (request.status !== 'accepted') {
      saveJson(file, { operation, status: 'unresolved', reason: request.reason });
      throw new Unresolved(request.reason);
    }
    saveJson(file, {
      transport: this.options.transport,
      receipt: request.receipt,
      peers: request.peers.map((p) => p.receipt),
      cost: request.costUsd,
    });
    checkExports(this.evidenceDir);
    if (request.peers.some((p) => !isDeepStrictEqual(p.value, request.value)))
      throw new Abstain('Conflicting proposals');
    return request.value;
  }
  async close() {
    await this.job.close();
    this.unregister();
    rmSync(this.root, { recursive: true, force: true });
  }
}

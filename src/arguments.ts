import { z } from 'zod';
import { Id, RequirementId } from '../contracts/v2';
import { variants } from './fixture/variants';
import { projects } from './platform';

const job = z.string().regex(/^J[a-f0-9]{32}$/);
const run = z.string().regex(/^R[a-f0-9]{32}$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const harness = z.enum(['codex', 'claude', 'agy']);
const selection = {
  app: z.literal('portal').optional(),
  env: z.literal('test').optional(),
  tag: Id.optional(),
  scenario: Id.optional(),
  browser: z.enum(projects).optional(),
};
const build = z.enum(variants);
const peers = z
  .string()
  .transform((s) => s.split(','))
  .pipe(z.array(harness).min(1).max(2));
const model = {
  harness,
  peer: peers.optional(),
  transport: z.enum(['synthetic', 'disabled']).default('synthetic'),
};
const options = z.discriminatedUnion('command', [
  z.strictObject({ command: z.literal('validate'), ...selection }),
  z.strictObject({ command: z.literal('replay'), ...selection, build: build.default('good') }),
  z.strictObject({
    command: z.literal('controls'),
    ...selection,
    build: z.enum(['good', 'renamed']).default('good'),
  }),
  z.strictObject({
    command: z.literal('impact'),
    requirement: RequirementId.optional(),
    route: z
      .string()
      .regex(/^\/[a-z0-9/-]+$/)
      .optional(),
    fixture: Id.optional(),
  }),
  z.strictObject({
    command: z.literal('explore'),
    build: z.enum(['good', 'renamed']).default('good'),
  }),
  z.strictObject({ command: z.literal('author'), requirement: RequirementId, ...model }),
  z.strictObject({ command: z.literal('diagnose'), run, ...model }),
  z.strictObject({ command: z.literal('verify-candidate'), job }),
  z.strictObject({ command: z.literal('reject'), job }),
  z.strictObject({ command: z.literal('accept'), job, reviewer: Id, digest, build }),
  z.strictObject({ command: z.literal('test') }),
  z.strictObject({ command: z.literal('help') }),
]);

export function parseArgs([command, ...args]: string[]) {
  const values: Record<string, string> = Object.create(null);
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i]!;
    const value = args[i + 1];
    const name = flag.slice(2);
    if (
      !/^--[a-z]+$/.test(flag) ||
      !value ||
      value.startsWith('-') ||
      Object.hasOwn(values, name) ||
      name === 'command'
    )
      throw new Error('Expected unique named options with one value each');
    values[name] = value;
  }
  const parsed = options.safeParse({ command, ...values });
  if (!parsed.success)
    throw new Error('Unknown command, missing option or invalid value. See ./bin/runner help');
  const optionsForCommand = parsed.data;
  if (
    'peer' in optionsForCommand &&
    optionsForCommand.peer &&
    (optionsForCommand.peer.includes(optionsForCommand.harness) ||
      new Set(optionsForCommand.peer).size !== optionsForCommand.peer.length)
  )
    throw new Error('Each peer must be distinct from the coordinator and other peers');
  return optionsForCommand;
}
export type Arguments = ReturnType<typeof parseArgs>;

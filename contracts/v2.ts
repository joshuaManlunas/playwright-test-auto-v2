import { z } from 'zod';

// The protected controller forbids runtime code generation, including schema JITs.
z.config({ jitless: true });
export const Id = z
  .string()
  .max(64)
  .regex(/^[a-z][a-z0-9-]*$/)
  .refine(safeKey);
export const Key = z
  .string()
  .max(64)
  .regex(/^[a-z][a-zA-Z0-9-]*$/)
  .refine(safeKey);
export function safeKey(key: string) {
  return key !== 'prototype' && !Object.hasOwn(Object.prototype, key);
}
export const Text = z
  .string()
  .trim()
  .min(1)
  .max(256)
  .regex(/^[^\p{Cc}<>|]+$/u);
export const RequirementId = z
  .string()
  .max(64)
  .regex(/^[A-Z][A-Z0-9]*-[0-9]+$/);
const Route = z
  .string()
  .max(128)
  .regex(/^\/[a-z0-9-]+(?:\/[a-z0-9-]+)*$/);
const Header = {
  schema: z.literal(2),
  id: Id,
  requirement: RequirementId,
  app: Id,
  fixture: Id,
  inputs: z.record(Key, z.enum(['fixture', 'literal'])),
  tags: z.array(Id).min(1).max(16),
};
export const HeaderSchema = z.strictObject(Header);
export const CheckSchema = z.strictObject({
  id: Id,
  after: Id,
  when: Id,
  check: z.enum([
    'titleContains',
    'pathEquals',
    'visibleText',
    'visible',
    'firstRow',
    'geometry',
    'screenshot',
  ]),
  target: Key,
  expected: Text,
});
export const ScenarioSchema = z.strictObject({
  ...Header,
  title: Text,
  steps: z
    .array(z.strictObject({ id: Id, text: Text }))
    .min(1)
    .max(32),
  rows: z
    .array(z.record(Key, z.string().max(256)))
    .min(1)
    .max(100),
  checks: z.array(CheckSchema).min(1).max(64),
});
const target = Key.refine((t) => t !== 'page' && t !== 'child');
const locatorScope = {
  within: z.enum(['main', 'navigation', 'complementary']).optional(),
  page: z.literal('child').optional(),
};
export const LocatorSchema = z.discriminatedUnion('by', [
  z.strictObject({ by: z.literal('label'), text: Text, ...locatorScope }),
  z.strictObject({
    by: z.literal('role'),
    role: z.enum([
      'button',
      'heading',
      'img',
      'alert',
      'progressbar',
      'table',
      'link',
      'region',
      'article',
      'textbox',
    ]),
    name: Text.optional(),
    ...locatorScope,
  }),
]);
export const ActionSchema = z.discriminatedUnion('op', [
  z.strictObject({ id: Id, op: z.literal('goto'), path: Route }),
  z.strictObject({ id: Id, op: z.literal('fill'), target, column: Key }),
  z.strictObject({ id: Id, op: z.literal('click'), target }),
  z.strictObject({
    id: Id,
    op: z.literal('submitWhilePending'),
    target,
    request: z.literal('sign-in'),
    indicator: target,
  }),
  z.strictObject({
    id: Id,
    op: z.literal('openPopup'),
    target,
    opener: z.literal('page'),
    child: z.literal('child'),
    table: target,
  }),
]);
export const PlanSchema = z.strictObject({
  schema: z.literal(2),
  scenario: Id,
  steps: z.array(ActionSchema).min(1).max(32),
  targets: z.record(target, LocatorSchema),
});
export const PolicySchema = z.strictObject({
  app: Id,
  routes: z.array(Route),
  fixtures: z.record(Id, z.array(z.string())),
  credentials: z.array(Key),
  requests: z.record(Id, Route),
  baselines: z.array(Text),
  document: Text,
  protectedLabels: z.array(Text),
  aliases: z.record(Key, z.array(Text)),
  consoleErrors: z.boolean(),
  exclusions: z.array(z.strictObject({ code: Id, expires: z.iso.date() })),
});
export type Policy = z.infer<typeof PolicySchema>;
export type Scenario = z.infer<typeof ScenarioSchema>;
export type Plan = z.infer<typeof PlanSchema>;
export type Action = z.infer<typeof ActionSchema>;
export type Locator = z.infer<typeof LocatorSchema>;
export type Check = z.infer<typeof CheckSchema>;
export type CompiledCase = {
  id: string;
  scenario: string;
  row: string;
  outcome: string;
  inputs: Scenario['inputs'];
  values: Record<string, string>;
  steps: Action[];
  targets: Record<string, Locator>;
  checks: Check[];
};
export type Compiled = { scenario: Scenario; plan: Plan; cases: CompiledCase[] };

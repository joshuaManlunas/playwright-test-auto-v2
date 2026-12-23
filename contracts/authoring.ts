import { z } from 'zod';
import { Id, Key, PlanSchema, RequirementId, ScenarioSchema, Text } from './v2';

export const RequirementSchema = z.strictObject({
  schema: z.literal(2),
  id: RequirementId,
  revision: z.number().int().positive(),
  scenario: Id,
  app: z.literal('portal'),
  fixture: Id,
  personas: z.array(Id).min(1),
  routes: z.array(z.string().regex(/^\/[a-z0-9/-]+$/)).min(1),
  effects: z.array(z.enum(['synthetic-sign-in', 'open-preview'])),
  brief: z.string().min(1).max(4096),
  outcomes: z.record(Key, Text),
});
export type Requirement = z.infer<typeof RequirementSchema>;
export const RenameSchema = z.strictObject({
  kind: z.literal('rename'),
  scenario: Id,
  step: Id,
  from: Text,
  to: Text,
});
export type Rename = z.infer<typeof RenameSchema>;
export const AbstainSchema = z.strictObject({
  kind: z.literal('abstain'),
  reason: z.enum([
    'ambiguous',
    'missing',
    'contract-change',
    'regression',
    'insufficient-evidence',
  ]),
});
export const CoverageSchema = z.strictObject({
  requirement: RequirementId,
  cases: z
    .array(
      z.strictObject({
        id: Id,
        fixtures: z.array(z.string().max(64)),
        outcome: Id,
        source: RequirementId,
      }),
    )
    .max(100),
  uncovered: z.array(Text),
  questions: z.array(Text),
});
export const ExplorationSchema = z.strictObject({
  observationId: z.string().min(1).max(200),
  candidateId: z.string().min(1).max(128),
  op: z.enum(['click', 'fill']),
  fixtureKey: z.string().max(64).optional(),
});
export const DiagnosisSchema = z.strictObject({
  category: z.enum(['locator', 'product', 'fixture', 'infrastructure', 'uncertain']),
  evidence: z.array(z.string().min(1).max(128)).min(1),
});
export const DraftSchema = z.strictObject({
  kind: z.literal('draft'),
  scenario: ScenarioSchema,
  plan: PlanSchema,
});
export const operations = {
  'plan-coverage': CoverageSchema,
  explore: ExplorationSchema,
  'bind-steps': z.union([DraftSchema, AbstainSchema]),
  diagnose: DiagnosisSchema,
  repair: z.union([RenameSchema, AbstainSchema]),
};
export function modelSchema(operation: keyof typeof operations) {
  return z.toJSONSchema(operations[operation], { target: 'draft-7' });
}

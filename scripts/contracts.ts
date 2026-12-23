import { z } from 'zod';
import { modelSchema, operations } from '../contracts/authoring';
import { ActionSchema, CheckSchema, PlanSchema, ScenarioSchema } from '../contracts/v2';
import { json, readText, save } from '../src/files';

const schemas = {
  plan: z.toJSONSchema(PlanSchema),
  scenario: z.toJSONSchema(ScenarioSchema),
  ...Object.fromEntries(
    (Object.keys(operations) as Array<keyof typeof operations>).map((name) => [
      name,
      modelSchema(name),
    ]),
  ),
};
const files: Record<string, string> = {
  'contracts/v2.json': json(schemas),
  'docs/operations.md': [
    '# Authoring operations',
    '',
    'Generated from the same versioned validators that the controller applies to proposals. Use the [full schemas](../contracts/v2.json) for field constraints.',
    '',
    '| Operation | Accepted object fields |',
    '| --- | --- |',
    ...Object.entries(schemas).map(([key, schema]) => {
      const branches = ('anyOf' in schema ? schema.anyOf : [schema]) as {
        properties: Record<string, unknown>;
      }[];
      return (
        '| `' +
        key +
        '` | ' +
        branches.map((b) => Object.keys(b.properties).join(', ')).join(' or ') +
        ' |'
      );
    }),
    '',
    '## Browser actions',
    '',
    ...ActionSchema.options.map(
      (action) =>
        '- `' +
        action.shape.op.value +
        '` takes ' +
        Object.keys(action.shape)
          .filter((k) => k !== 'op')
          .map((k) => '`' + k + '`')
          .join(', ') +
        '.',
    ),
    '',
    '## Assertions',
    '',
    CheckSchema.shape.check.options.map((k) => '`' + k + '`').join(', ') + '.',
    '',
  ].join('\n'),
};
for (const [path, text] of Object.entries(files)) {
  if (process.argv[2] === '--check') {
    if (readText(path) !== text) throw new Error(`Stale generated contract: ${path}`);
  } else save(path, text, true);
}

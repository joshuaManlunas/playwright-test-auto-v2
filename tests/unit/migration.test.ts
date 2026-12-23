import { expect, test } from 'bun:test';
import { compileSuite } from '../../src/compiler';
import { PolicySchema } from '../../contracts/v2';
import policy from '../../catalog/portal.json';
import migration from '../../catalog/migration.json';

test('every original pilot outcome has a named check in the new inventory', () => {
  const suite = compileSuite('.', PolicySchema.parse(policy));
  const inventory = Object.fromEntries(
    suite.flatMap(({ cases }) =>
      cases.map(({ id, checks }) => [id, checks.map((check) => check.id)]),
    ),
  );
  expect(inventory).toMatchObject(migration.requiredChecks);
});

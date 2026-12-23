import { afterAll, describe, expect, test } from 'bun:test';
import {
  cpSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import policy from '../../catalog/portal.json';
import type { Policy } from '../../contracts/v2';
import { CompileError, compilePair, compileSuite, renderScenario } from '../../src/compiler';

const root = join(import.meta.dir, '../..');
const markdown = await Bun.file(join(root, 'scenarios/auth-login.test.md')).text();
const json = await Bun.file(join(root, 'plans/auth-login.plan.json')).text();
const login = () => compilePair('auth-login', markdown, json, policy);

const preview = {
  markdown: `---
schema: 2
id: preview
requirement: DOC-1
app: portal
fixture: documents
inputs: {}
tags: [docs]
---

# Preview the first document

## Steps

1. \`open\` Open documents.
2. \`view\` Preview the first one.

## Cases

| row | outcome |
|---|---|
| first | ready |

## Checks

| id | after | when | check | target | expected |
|---|---|---|---|---|---|
| identity | open | all | firstRow | docs | DOC-001 |
| path | view | all | pathEquals | child | /documents/001 |
| viewer | view | all | visible | viewer | true |
`,
  json: JSON.stringify({
    schema: 2,
    scenario: 'preview',
    steps: [
      { id: 'open', op: 'goto', path: '/documents' },
      {
        id: 'view',
        op: 'openPopup',
        target: 'link',
        opener: 'page',
        child: 'child',
        table: 'docs',
      },
    ],
    targets: {
      docs: { by: 'role', role: 'table' },
      link: { by: 'role', role: 'link', name: 'Preview' },
      viewer: { by: 'role', role: 'region', name: 'Document viewer', page: 'child' },
    },
  }),
};

function errorsOf(work: () => unknown): string {
  try {
    work();
  } catch (error) {
    if (error instanceof CompileError) return error.message;
    throw error;
  }
  throw new Error('expected a CompileError');
}

describe('compilePair', () => {
  test('expands the login sample into five cases and twelve checks', () => {
    const { cases } = login();
    expect(cases.map((c) => c.id)).toEqual(
      ['valid', 'wrong-password', 'unknown-user', 'empty-password', 'empty-email'].map(
        (row) => `auth-login/${row}`,
      ),
    );
    expect(cases.flatMap((c) => c.checks)).toHaveLength(12);
    expect(cases[0]!.checks.map((c) => c.id)).toEqual([
      'title',
      'destination',
      'greeting',
      'identity',
    ]);
    expect(cases[1]!.checks[1]!.expected).toBe('Invalid email or password');
    expect(cases[3]!.values.password).toBe('');
  });

  test('compiles a popup with child-page checks', () => {
    const { cases } = compilePair('preview', preview.markdown, preview.json, policy);
    expect(cases[0]!.checks.map((c) => c.id)).toEqual(['identity', 'path', 'viewer']);
  });

  const scenarioFaults: [string, string, string, RegExp][] = [
    ['missing cell', '| valid | member.email |', '| valid |', /test\.md:26: expected 5 cells/],
    ['unregistered fixture key', 'wrong.password |', 'hunter2 |', /login\/wrong-password: column/],
    ['duplicate row', '| unknown-user |', '| valid |', /duplicate row id 'valid'/],
    [
      'unused branch',
      '| denied | visibleText |',
      '| locked | visibleText |',
      /no case has outcome 'locked'/,
    ],
    ['stale step', '| open | all', '| load | all', /unknown step 'load'/],
    ['stale target', '| avatar | true', '| face | true', /unknown target 'face'/],
    ['unapproved destination', '| /dashboard |', '| /admin |', /unapproved route/],
    [
      'missing destination',
      '| destination | submit | success | pathEquals | page | /dashboard |\n',
      '',
      /success needs a pathEquals/,
    ],
    [
      'unbound message',
      '| validation | submit | required | visibleText | notice | $message |\n',
      '',
      /message is not used/,
    ],
    ['missing message', '| Password is required |', '| |', /empty-password: a message is required/],
    ['YAML alias', 'tags: [smoke, auth]', 'tags: [&a smoke, *a]', /anchors are not allowed/],
    ['YAML tag', 'app: portal', 'app: !!str portal', /tags are not allowed/],
    ['duplicate YAML key', 'app: portal', 'app: portal\napp: portal', /duplicated mapping key/],
    ['prototype key', 'app: portal', '__proto__: {}\napp: portal', /unsafe key/],
    ['raw HTML', '# Sign in', '<!-- hidden -->\n\n# Sign in', /raw HTML/],
    ['duplicate section', '## Checks', '## Cases', /expected ## Checks/],
    ['literal credential', 'password: fixture', 'password: literal', /cannot be a literal/],
  ];
  test.each(scenarioFaults)('rejects %s', (_, from, to, expected) => {
    expect(markdown).toContain(from);
    expect(
      errorsOf(() => compilePair('auth-login', markdown.replace(from, to), json, policy)),
    ).toMatch(expected);
  });

  const planFaults: [string, string, string, RegExp][] = [
    [
      'duplicate JSON key',
      '"path": "/login"',
      '"path": "/x", "p\\u0061th": "/login"',
      /duplicate JSON key 'path'/,
    ],
    ['extra property', '"op": "click",', '"op": "click", "force": true,', /force/],
    ['reordered steps', '"id": "email"', '"id": "other"', /once and in order/],
    [
      'dead target',
      '"targets": {',
      '"targets": { "extra": { "by": "label", "text": "x" },',
      /unused target 'extra'/,
    ],
    [
      'unfilled input',
      '"column": "password"',
      '"column": "email"',
      /input 'password' is never filled/,
    ],
    [
      'early child target',
      '"name": "User avatar"',
      '"name": "User avatar", "page": "child"',
      /before it opens/,
    ],
  ];
  test.each(planFaults)('rejects %s', (_, from, to, expected) => {
    expect(json).toContain(from);
    expect(
      errorsOf(() => compilePair('auth-login', markdown, json.replace(from, to), policy)),
    ).toMatch(expected);
  });

  test.each(['Email address', undefined])('refuses a literal on a protected textbox %p', (name) => {
    const { scenario, plan } = login();
    delete scenario.inputs.email;
    scenario.inputs.other = 'literal';
    for (const row of scenario.rows) {
      delete row.email;
      row.other = 'sample';
    }
    plan.steps[1] = { id: 'email', op: 'fill', target: 'emailField', column: 'other' };
    plan.targets.emailField = { by: 'role', role: 'textbox', name };
    expect(() =>
      compilePair('auth-login', renderScenario(scenario), JSON.stringify(plan), policy),
    ).toThrow('cannot take a literal');
  });

  test('requires row identity before a popup', () => {
    const late = preview.markdown.replace('| identity | open |', '| identity | view |');
    expect(errorsOf(() => compilePair('preview', late, preview.json, policy))).toMatch(
      /earlier firstRow/,
    );
  });
});

describe('renderScenario', () => {
  test('preserves escaped pipes, markdown and backslashes in literal input', () => {
    const { scenario, plan } = login();
    delete scenario.inputs.email;
    scenario.inputs.query = 'literal';
    for (const row of scenario.rows) {
      delete row.email;
      row.query = 'a|b *c* \\d';
    }
    plan.steps[1] = { id: 'email', op: 'fill', target: 'emailField', column: 'query' };
    plan.targets.emailField = { by: 'label', text: 'Search' };
    const result = compilePair(scenario.id, renderScenario(scenario), JSON.stringify(plan), policy);
    expect(result.scenario).toEqual(scenario);
    expect(result.cases[0]!.values.query).toBe('a|b *c* \\d');
  });

  test('round-trips a scenario with no inputs', () => {
    const { scenario } = compilePair('preview', preview.markdown, preview.json, policy);
    expect(compilePair('preview', renderScenario(scenario), preview.json, policy).scenario).toEqual(
      scenario,
    );
  });

  test.each([' padded ', 'two\nlines', 'a\\|b', '<b>x</b>'])('refuses lossy value %j', (value) => {
    const { scenario } = login();
    scenario.rows[0]!.email = value;
    expect(() => renderScenario(scenario)).toThrow(CompileError);
  });
});

describe('compileSuite', () => {
  const temporary = mkdtempSync(join(tmpdir(), 'compiler-'));
  afterAll(() => rmSync(temporary, { recursive: true, force: true }));
  const suite = (name: string) => {
    const path = join(temporary, name);
    for (const directory of ['scenarios', 'plans']) {
      mkdirSync(join(path, directory), { recursive: true });
    }
    cpSync(join(root, 'scenarios/auth-login.test.md'), join(path, 'scenarios/auth-login.test.md'));
    cpSync(join(root, 'plans/auth-login.plan.json'), join(path, 'plans/auth-login.plan.json'));
    return path;
  };

  test('reads matched pairs', () => {
    expect(compileSuite(suite('good'), policy as Policy)).toHaveLength(1);
  });

  test('aggregates orphans, duplicate ids and links', () => {
    const path = suite('bad');
    writeFileSync(join(path, 'plans/orphan.plan.json'), json);
    writeFileSync(join(path, 'scenarios/copy.test.md'), markdown);
    writeFileSync(join(path, 'scenarios/lonely.test.md'), markdown);
    writeFileSync(join(path, 'plans/copy.plan.json'), json);
    symlinkSync(join(path, 'plans/copy.plan.json'), join(path, 'plans/linked.plan.json'));
    linkSync(join(path, 'plans/orphan.plan.json'), join(temporary, 'hard'));
    const errors = errorsOf(() => compileSuite(path, policy));
    for (const expected of [
      /plans\/orphan\.plan\.json:1: orphan/,
      /lonely\.test\.md:1: scenario has no plan/,
      /duplicate scenario id 'auth-login'/,
      /linked\.plan\.json:1: links/,
      /orphan\.plan\.json:1: links/,
    ]) {
      expect(errors).toMatch(expected);
    }
  });

  test('rejects oversized and invalid UTF-8 files', () => {
    const path = suite('bytes');
    writeFileSync(join(path, 'scenarios/auth-login.test.md'), new Uint8Array([0xff, 0xfe, 0xfd]));
    writeFileSync(join(path, 'plans/auth-login.plan.json'), ' '.repeat(70_000));
    const errors = errorsOf(() => compileSuite(path, policy));
    expect(errors).toMatch(/not valid UTF-8/);
    expect(errors).toMatch(/exceeds 65536 bytes/);
  });
});

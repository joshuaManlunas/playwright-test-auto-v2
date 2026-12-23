import { expect, test } from 'bun:test';
import { readText } from '../../src/files';
import { classify, renamePlan, verifyRename, coverageDiff } from '../../src/repair';
import { loadApproved } from '../../src/suite';
import { compilePair } from '../../src/compiler';

const {
  suite: [pair],
  policy,
} = loadApproved({ scenario: 'auth-login' });
const raw = readText('plans/auth-login.plan.json');
const markdown = readText('scenarios/auth-login.test.md');
const edit = {
  kind: 'rename',
  scenario: 'auth-login',
  step: 'submit',
  from: 'Sign In',
  to: 'Log in',
} as const;
const identity = {
  form: 'login-form',
  role: 'button',
  oldCount: 0,
  newCount: 1,
  visible: true,
  enabled: true,
  unique: true,
  alias: 'Log in',
  reproduced: true,
  submissions: { original: 0, reproduction: 0, exploration: 1, empty: 1 },
};
test('changes exactly the submit name and preserves every row and assertion', () => {
  const next = renamePlan(pair!, raw, edit, identity, policy);
  expect(next).toBe(raw.replace('"name": "Sign In"', '"name": "Log in"'));
  const after = compilePair('auth-login', markdown, next, policy);
  expect(coverageDiff(pair!, after).preserved).toHaveLength(12);
  expect(() =>
    verifyRename(pair!, raw, markdown, after, next, markdown, edit, identity, policy),
  ).not.toThrow();
});
test.each([
  { oldCount: 1 },
  { newCount: 2 },
  { visible: false },
  { enabled: false },
  { reproduced: false },
  { submissions: { ...identity.submissions, original: 1 } },
  { submissions: { ...identity.submissions, reproduction: 1 } },
  { submissions: { ...identity.submissions, exploration: 2 } },
  { submissions: { ...identity.submissions, empty: 0 } },
  { unique: false },
  { form: 'other' },
  { role: 'link' },
  { alias: 'Sign me in' },
])('rejects insufficient identity %j', (change) => {
  expect(() => renamePlan(pair!, raw, edit, { ...identity, ...change }, policy)).toThrow();
});
test('cannot change a contractual label', () => {
  expect(() =>
    renamePlan(pair!, raw, edit, identity, { ...policy, protectedLabels: ['Sign In'] }),
  ).toThrow();
});
test('cannot rename a shared action and assertion target', () => {
  const unsafe = structuredClone(pair!);
  unsafe.scenario.checks[0]!.target = 'submitButton';
  expect(() => renamePlan(unsafe, raw, edit, identity, policy)).toThrow();
});
test('rejects drift to a different heading in otherwise passing plan', () => {
  const changed = raw
    .replace('"name": "Sign In"', '"name": "Log in"')
    .replace('"within": "main", ', '');
  const after = compilePair('auth-login', markdown, changed, policy);
  expect(() =>
    verifyRename(pair!, raw, markdown, after, changed, markdown, edit, identity, policy),
  ).toThrow();
});
test('refuses a changed expectation despite an exact plan rename', () => {
  const changed = raw.replace('"name": "Sign In"', '"name": "Log in"');
  const altered = markdown.replace('Welcome back', 'Access denied');
  const after = compilePair('auth-login', altered, changed, policy);
  expect(coverageDiff(pair!, after).removed).toHaveLength(1);
  expect(() =>
    verifyRename(pair!, raw, markdown, after, changed, altered, edit, identity, policy),
  ).toThrow();
});
test.each([
  ['action:submit:missing-control', 'locator'],
  ['check:greeting:wrong-text', 'product'],
  ['action:submit:duplicate-control', 'uncertain'],
  ['action:submit:not-actionable', 'uncertain'],
  ['case:setup:reset-failed', 'fixture'],
  ['action:email:missing-value', 'fixture'],
  ['action:open:network-blocked', 'infrastructure'],
  ['check:pixels:missing-baseline', 'infrastructure'],
  ['case:cleanup:cleanup-failed', 'infrastructure'],
  ['check:document:wrong-path', 'product'],
  ['check:viewer:missing-control', 'product'],
  ['action:submit:indicator-stuck', 'product'],
])('classifies %s', (reason, expected) => {
  expect(classify('failed', reason)).toBe(expected);
});

import { test, expect, describe } from 'bun:test';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  appendFileSync,
  unlinkSync,
  writeFileSync,
  readFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from '../../src/arguments';
import { compileSuite } from '../../src/compiler';
import { loadApproved, loadPolicy, readManifest, approvalPath, impact } from '../../src/suite';
import { expectedTests, inventory } from '../../src/runner/inventory';

function checkout() {
  const dir = mkdtempSync(join(tmpdir(), 'policy-'));
  mkdirSync(join(dir, 'contracts'));
  for (const path of [
    'contracts/v2.ts',
    'protected',
    'scenarios',
    'plans',
    'catalog',
    'requirements',
  ])
    cpSync(path, join(dir, path), { recursive: true });
  return dir;
}

describe('approved pilot', () => {
  test('selects all five login rows and their checks on each engine', () => {
    const { suite, policy } = loadApproved({ tag: 'smoke' });
    const probes = expectedTests(inventory(suite, policy));
    expect(probes.length).toBe(15);
    expect(probes.flatMap((p) => p.steps).filter((s) => s.startsWith('check:')).length).toBe(36);
  });

  test.each([
    'plans/auth-login.plan.json',
    'scenarios/auth-login.test.md',
    'requirements/AUTH-01.json',
    'catalog/portal.json',
    'contracts/v2.ts',
  ])('stale %s is blocked before discovery', (file) => {
    const dir = checkout();
    try {
      appendFileSync(join(dir, file), '\n');
      expect(() => loadApproved({ tag: 'smoke' }, dir)).toThrow('Stale approval');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  test('missing approved pair cannot silently shrink the selection', () => {
    const dir = checkout();
    try {
      unlinkSync(join(dir, 'scenarios/auth-login.test.md'));
      unlinkSync(join(dir, 'plans/auth-login.plan.json'));
      expect(() => loadApproved({}, dir)).toThrow('Missing approved scenario');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  test('a removed approval cannot silently shrink a group', () => {
    const dir = checkout();
    try {
      const manifest = readManifest(dir);
      delete manifest.entries['auth-login'];
      writeFileSync(join(dir, approvalPath), JSON.stringify(manifest));
      expect(() => {
        loadApproved({ tag: 'auth' }, dir);
      }).toThrow('Missing approval');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  test('changing tags cannot silently shrink an approved group', () => {
    const dir = checkout();
    try {
      const file = join(dir, 'scenarios/auth-login.test.md');
      writeFileSync(file, readFileSync(file, 'utf8').replace('smoke, auth', 'smoke'));
      expect(() => loadApproved({ tag: 'auth' }, dir)).toThrow('Stale approval');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  test('a malformed unrelated pair blocks full validation but leaves explicitly selected scenarios runnable', () => {
    const dir = checkout();
    try {
      writeFileSync(join(dir, 'plans/dashboard-pixels.plan.json'), '{');
      expect(() => loadApproved({}, dir)).toThrow('invalid JSON');
      expect(loadApproved({ scenario: 'auth-login' }, dir).suite[0]?.cases).toHaveLength(5);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  test('unknown impact selects the full inventory', () => {
    const suite = compileSuite('.', loadPolicy());
    expect(impact(suite, { route: '/unknown' })).toHaveLength(5);
  });
  test('a changed account fixture selects both authentication scenarios', () => {
    expect(impact(compileSuite('.', loadPolicy()), { fixture: 'login-actors' })).toEqual([
      'auth-login',
      'auth-pending',
    ]);
  });
  test('rejects empty selection', () =>
    expect(() => loadApproved({ tag: 'unknown' })).toThrow('matched no'));
});
test.each([
  'author --requirement AUTH-01 --harness agy --peer agy',
  'author --requirement AUTH-01 --harness codex --peer claude,claude',
  'replay --app prod',
  'replay --grep test',
  'validate --tag smoke --tag auth',
  'validate --tag',
  'validate --tag --scenario',
  'author --requirement ../../bad --harness agy',
  'verify-candidate --job ../../job',
  'replay --browser all',
  'controls --build wrong-heading',
  'replay --command validate',
])('refuses %s', (tokens) => {
  expect(() => parseArgs(tokens.split(' '))).toThrow();
});

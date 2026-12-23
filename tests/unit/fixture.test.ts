import { afterEach, describe, expect, test } from 'bun:test';
import { startPortal, type Portal } from '../../src/fixture';

const portals: Portal[] = [];
const start = (...args: Parameters<typeof startPortal>) => {
  const portal = startPortal(...args);
  portals.push(portal);
  return portal;
};
afterEach(() => {
  for (const portal of portals.splice(0)) {
    try {
      portal.close();
    } catch {
      // cleanup-failed is asserted by its own test
    }
  }
});

const login = async (portal: Portal, email: string, password: string) => {
  const response = await fetch(`${portal.origin}/api/login`, {
    method: 'POST',
    body: JSON.stringify({
      email: portal.values[email] ?? '',
      password: portal.values[password] ?? '',
    }),
  });
  return response.json();
};

describe('synthetic portal', () => {
  test.each([
    ['member.email', 'member.password', { redirect: '/dashboard' }],
    ['member.email', 'wrong.password', { message: 'Invalid email or password' }],
    ['absent.email', 'member.password', { message: 'Invalid email or password' }],
    ['member.email', '', { message: 'Password is required' }],
    ['', 'member.password', { message: 'Email is required' }],
  ])('login with %p and %p', async (email, password, expected) => {
    expect(await login(start(), email, password)).toEqual(expected);
  });

  test('records even a denied submission separately from an untouched fixture', async () => {
    const portal = start();
    expect(portal.loginAttempts).toBe(0);
    await login(portal, 'member.email', 'wrong.password');
    expect(portal.loginAttempts).toBe(1);
  });

  test.each([
    ['', '', 1],
    ['member.email', '', 0],
    ['', 'member.password', 0],
    ['member.email', 'member.password', 0],
  ] as const)(
    'counts an empty validation only when both fields are clear (%p, %p)',
    async (email, password, expected) => {
      const portal = start();
      await login(portal, email, password);
      expect(portal.emptySubmissions).toBe(expected);
    },
  );

  test('wrong-field-message swaps the required messages, also when renamed', async () => {
    const portal = start('renamed+wrong-field-message');
    expect(await login(portal, 'member.email', '')).toEqual({ message: 'Email is required' });
    expect(await (await fetch(`${portal.origin}/login`)).text()).toContain('>Log in</button>');
  });

  test('one lease cannot sign in to another', async () => {
    const [first, second] = [start(), start()];
    expect(second.origin).not.toBe(first.origin);
    const borrowed = { ...second, values: first.values };
    expect(await login(borrowed, 'member.email', 'member.password')).toEqual({
      message: 'Invalid email or password',
    });
  });

  test('a failed reset, a released lease and an expired lease are not ready', async () => {
    expect(() => start().assertReady()).not.toThrow();
    expect(() => start('reset-failed').assertReady()).toThrow('reset failed');

    const released = start();
    released.close();
    expect(() => released.assertReady()).toThrow('released');
    await expect(fetch(`${released.origin}/login`)).rejects.toThrow();

    const expired = start('good', { leaseMs: 0 });
    expect(() => expired.assertReady()).toThrow('expired');
  });

  test('cleanup failure is reported after the server has stopped', async () => {
    const portal = start('cleanup-failed');
    expect(() => portal.close()).toThrow('cleanup failed');
    await expect(fetch(`${portal.origin}/login`)).rejects.toThrow();
  });

  test('an unknown variant is rejected rather than served as good', () => {
    expect(() => startPortal('renamed+typo')).toThrow('Unknown fixture variant');
  });
});

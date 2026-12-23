import { describe, expect, it } from 'bun:test';
import {
  buildChildEnv,
  buildObservation,
  ExplorerError,
  PINNED_BUN_VERSION,
  PINNED_PLAYWRIGHT_VERSION,
  REDACTED_MARKER,
  resolveScopedUrl,
  validateDaemonCommandLine,
  validateOrigin,
  withExplorer,
  type CliCommandResult,
  type CliTransport,
  type DaemonVerification,
  type TrustedPageMetadata,
} from '../../src/authoring/explorer';

const ORIGIN = 'http://127.0.0.1:41234';
const BUN_BIN = '/opt/bun/bin/bun';

function makeLoginSnapshot(opts?: {
  emailValue?: string;
  passwordValue?: string;
  buttonName?: string;
  duplicateButton?: boolean;
  alertText?: string;
  extraText?: string;
}): unknown[] {
  const children: unknown[] = [];
  if (opts?.extraText) children.push(opts.extraText);
  children.push(
    {
      role: 'textbox',
      name: 'Email address',
      ref: 'e3',
      ...(opts?.emailValue ? { text: opts.emailValue } : {}),
    },
    {
      role: 'textbox',
      name: 'Password',
      ref: 'e4',
      ...(opts?.passwordValue ? { text: opts.passwordValue } : {}),
    },
    { role: 'button', name: opts?.buttonName ?? 'Sign In', ref: 'e5' },
  );
  if (opts?.duplicateButton) {
    children.push({ role: 'button', name: opts?.buttonName ?? 'Sign In', ref: 'e6' });
  }
  if (opts?.alertText) {
    children.push({ role: 'alert', text: opts.alertText });
  }
  return [{ role: 'generic', ref: 'e2', children }];
}

function makeLoginMetadata(opts?: {
  url?: string;
  title?: string;
  emailHasValue?: boolean;
  passwordHasValue?: boolean;
  buttonName?: string;
  duplicateButton?: boolean;
  alertText?: string;
  includeHidden?: boolean;
}): TrustedPageMetadata {
  const controls: TrustedPageMetadata['controls'][number][] = [
    {
      tag: 'input',
      role: 'textbox',
      inputType: 'email',
      id: 'email',
      name: 'email',
      testId: 'login-email',
      label: 'Email address',
      formId: 'login-form',
      formAriaLabel: null,
      disabled: false,
      visible: true,
      hasValue: opts?.emailHasValue ?? true,
      text: null,
    },
    {
      tag: 'input',
      role: 'textbox',
      inputType: 'password',
      id: 'password',
      name: 'password',
      testId: 'login-password',
      label: 'Password',
      formId: 'login-form',
      formAriaLabel: null,
      disabled: false,
      visible: true,
      hasValue: opts?.passwordHasValue ?? true,
      text: null,
    },
    {
      tag: 'button',
      role: 'button',
      inputType: null,
      id: 'submit-btn',
      name: null,
      testId: 'login-submit',
      label: opts?.buttonName ?? 'Sign In',
      formId: 'login-form',
      formAriaLabel: null,
      disabled: false,
      visible: true,
      hasValue: null,
      text: null,
    },
  ];
  if (opts?.duplicateButton) {
    controls.push({
      tag: 'button',
      role: 'button',
      inputType: null,
      id: 'submit-btn-dup',
      name: null,
      testId: null,
      label: opts?.buttonName ?? 'Sign In',
      formId: 'login-form',
      formAriaLabel: null,
      disabled: false,
      visible: true,
      hasValue: null,
      text: null,
    });
  }
  if (opts?.includeHidden) {
    controls.push({
      tag: 'input',
      role: 'textbox',
      inputType: 'text',
      id: 'hidden-secret',
      name: 'csrf',
      testId: null,
      label: 'SecretTokenValue',
      formId: 'login-form',
      formAriaLabel: null,
      disabled: false,
      visible: false,
      hasValue: true,
      text: null,
    });
  }
  if (opts?.alertText) {
    controls.push({
      tag: 'div',
      role: 'alert',
      inputType: null,
      id: null,
      name: null,
      testId: null,
      label: opts.alertText,
      formId: null,
      formAriaLabel: null,
      disabled: false,
      visible: true,
      hasValue: null,
      text: opts.alertText,
    });
  }
  return {
    url: opts?.url ?? `${ORIGIN}/login`,
    title: opts?.title ?? 'Sign In | Pilot Secret Banner',
    forms: [{ id: 'login-form', ariaLabel: null }],
    controls,
  };
}

class FakeCliTransport implements CliTransport {
  readonly bunRevision = `${PINNED_BUN_VERSION}+test`;
  readonly playwrightVersion = PINNED_PLAYWRIGHT_VERSION;
  readonly allowedDaemonExecutables = [BUN_BIN];
  readonly sessionDir = '/tmp/fake/sessions';
  readonly socketDir = '/tmp/fake/sockets';
  readonly configPath = '/tmp/fake/explorer.json';
  readonly workDir = '/tmp/fake';

  readonly calls: { sessionId: string; args: readonly string[] }[] = [];
  emailHasValue = true;
  passwordHasValue = true;
  alertText: string | undefined;
  pageUrl = `${ORIGIN}/login`;
  buttonName = 'Sign In';
  duplicateButton = false;
  clearSticks = false;
  alive = true;
  cleanupErrors: string[] = [];
  replyOverride?: (args: readonly string[]) => CliCommandResult | undefined;

  async runCli(sessionId: string, args: readonly string[]): Promise<CliCommandResult> {
    this.calls.push({ sessionId, args });
    const override = this.replyOverride?.(args);
    if (override) return override;

    const cmd = args[0];
    if (cmd === 'open') {
      return {
        exitCode: 0,
        stdout: JSON.stringify({ session: sessionId, pid: 4242, result: {} }),
        stderr: '',
      };
    }
    if (cmd === 'snapshot') {
      return {
        exitCode: 0,
        stdout: JSON.stringify({
          snapshot: makeLoginSnapshot({
            emailValue: this.emailHasValue ? 'prefilled-email@example.invalid' : undefined,
            passwordValue: this.passwordHasValue ? 'super-secret-password' : undefined,
            buttonName: this.buttonName,
            duplicateButton: this.duplicateButton,
            alertText: this.alertText,
          }),
        }),
        stderr: '',
      };
    }
    if (cmd === 'eval') {
      return {
        exitCode: 0,
        stdout: JSON.stringify({
          result: JSON.stringify(
            makeLoginMetadata({
              url: this.pageUrl,
              emailHasValue: this.emailHasValue,
              passwordHasValue: this.passwordHasValue,
              buttonName: this.buttonName,
              duplicateButton: this.duplicateButton,
              alertText: this.alertText,
              includeHidden: true,
            }),
          ),
        }),
        stderr: '',
      };
    }
    if (cmd === 'fill') {
      const ref = args[1];
      const val = args[2] ?? '';
      if (!this.clearSticks) {
        if (ref === 'e3') this.emailHasValue = val.length > 0;
        if (ref === 'e4') this.passwordHasValue = val.length > 0;
      }
      return { exitCode: 0, stdout: '{}', stderr: '' };
    }
    if (cmd === 'click') {
      if (!this.emailHasValue) this.alertText = 'Email is required';
      return { exitCode: 0, stdout: '{}', stderr: '' };
    }
    if (cmd === 'close') {
      this.alive = false;
      return {
        exitCode: 0,
        stdout: JSON.stringify({ session: sessionId, status: 'closed' }),
        stderr: '',
      };
    }
    if (cmd === 'delete-data') {
      return {
        exitCode: 0,
        stdout: JSON.stringify({ session: sessionId, deleted: true }),
        stderr: '',
      };
    }
    return {
      exitCode: 1,
      stdout: JSON.stringify({ isError: true, error: `unexpected: ${cmd}` }),
      stderr: '',
    };
  }

  verifyDaemon(sessionId: string, pid: number): DaemonVerification {
    return validateDaemonCommandLine({
      commandLine: `${BUN_BIN} /repo/node_modules/playwright-core/lib/entry/cliDaemon.js ${sessionId} --config=${this.configPath}`,
      sessionId,
      pid,
      allowedDaemonExecutables: this.allowedDaemonExecutables,
      bunRevision: this.bunRevision,
      playwrightVersion: this.playwrightVersion,
    });
  }

  isProcessAlive(): boolean {
    return this.alive;
  }

  stopOwnedDaemonProcess(): boolean {
    this.alive = false;
    return true;
  }

  cleanupOwnedPaths(): { removedPaths: string[]; errors: string[] } {
    return { removedPaths: [this.socketDir, this.sessionDir], errors: [...this.cleanupErrors] };
  }
}

function makeOptions(transport: FakeCliTransport) {
  return {
    origin: ORIGIN,
    attemptRoot: '/tmp/fake',
    bunBin: BUN_BIN,
    repoRoot: '/repo',
    fixtures: {
      'member.email': 'synthetic@example.invalid',
      'member.password': 'synthetic-password',
    },
    transport,
  };
}

describe('explorer policy and runtime checks', () => {
  it('builds a minimal isolated child environment without user config leaks', () => {
    const env = buildChildEnv({
      homeDir: '/tmp/a/home',
      tmpDir: '/tmp/a/tmp',
      sessionDir: '/tmp/a/sessions',
      socketDir: '/tmp/pws-1234',
      browsersPath: '/repo/.browsers',
    });
    expect(Object.keys(env).sort()).toEqual([
      'CI',
      'HOME',
      'LANG',
      'PATH',
      'PLAYWRIGHT_BROWSERS_PATH',
      'PWTEST_DAEMON_SESSION_DIR',
      'PWTEST_SOCKETS_DIR',
      'TMPDIR',
    ]);
    expect(env.PATH).toBe('/usr/bin:/bin:/usr/sbin:/sbin');
  });

  it('scopes origins and destination paths strictly', () => {
    expect(validateOrigin('http://127.0.0.1:41234/')).toBe(ORIGIN);
    expect(() => validateOrigin('file:///etc/passwd')).toThrow(ExplorerError);
    expect(() => validateOrigin('http://127.0.0.1:41234/login')).toThrow(ExplorerError);
    expect(resolveScopedUrl(ORIGIN, '/login', ['/login'])).toBe(`${ORIGIN}/login`);
    expect(() => resolveScopedUrl(ORIGIN, 'https://evil.example/login', ['/login'])).toThrow(
      ExplorerError,
    );
    expect(() => resolveScopedUrl(ORIGIN, '//evil.example/login', ['/login'])).toThrow(
      ExplorerError,
    );
    expect(() => resolveScopedUrl(ORIGIN, '/admin', ['/login'])).toThrow(ExplorerError);
  });

  it('rejects daemon running wrong runtime or wrong session ID', () => {
    expect(() =>
      validateDaemonCommandLine({
        commandLine: `/usr/local/bin/node /repo/node_modules/playwright-core/lib/entry/cliDaemon.js ex-1`,
        sessionId: 'ex-1',
        pid: 100,
        allowedDaemonExecutables: [BUN_BIN],
        bunRevision: `${PINNED_BUN_VERSION}+test`,
        playwrightVersion: PINNED_PLAYWRIGHT_VERSION,
      }),
    ).toThrow(ExplorerError);

    expect(() =>
      validateDaemonCommandLine({
        commandLine: `${BUN_BIN} /repo/node_modules/playwright-core/lib/entry/cliDaemon.js ex-other`,
        sessionId: 'ex-1',
        pid: 100,
        allowedDaemonExecutables: [BUN_BIN],
        bunRevision: `${PINNED_BUN_VERSION}+test`,
        playwrightVersion: PINNED_PLAYWRIGHT_VERSION,
      }),
    ).toThrow(ExplorerError);
  });

  it('redacts password/email values, hidden fields, unapproved title text, and strips raw refs', () => {
    const bundle = buildObservation({
      observationId: 'obs-1',
      sequence: 1,
      sessionId: 'ex-1',
      origin: ORIGIN,
      allowedPaths: ['/login'],
      allowedTexts: new Set(['Sign In', 'Email address', 'Password']),
      snapshotTree: makeLoginSnapshot({
        emailValue: 'person@example.invalid',
        passwordValue: 'top-secret-pw',
        extraText: 'internal banner text',
      }),
      metadata: makeLoginMetadata({ includeHidden: true }),
      capturedAt: '2026-12-24T00:00:00.000Z',
    });
    const serialized = JSON.stringify(bundle.observation);
    expect(serialized).not.toContain('top-secret-pw');
    expect(serialized).not.toContain('person@example.invalid');
    expect(serialized).not.toContain('SecretTokenValue');
    expect(serialized).not.toContain('Pilot Secret Banner');
    expect(serialized).not.toContain('"e3"');
    expect(serialized).not.toContain('"e4"');
    expect(serialized).not.toContain('"e5"');
    expect(bundle.observation.title).toBe(`Sign In | ${REDACTED_MARKER}`);
    expect(bundle.observation.redactedCount).toBeGreaterThanOrEqual(3);
    expect(bundle.observation.candidates.find((c) => c.name === 'Password')?.sensitive).toBe(true);
    expect(bundle.bindings.get('c-1')?.ref).toBe('e3');
  });
});

describe('ExplorerController lifecycle and guards', () => {
  it.each([
    ['stale observation', { op: 'click', observationId: 'obs-stale' }, 'STALE_OBSERVATION'],
    ['unknown candidate', { op: 'click', candidateId: 'c-999' }, 'UNKNOWN_CANDIDATE'],
    ['non-empty raw fill', { op: 'fill', value: 'raw@example.invalid' as '' }, 'FORBIDDEN_SECRET'],
    ['password fixture fill', { op: 'fill', fixtureKey: 'member.password' }, 'FORBIDDEN_SECRET'],
  ] as const)('rejects %s', async (_, action, code) => {
    const transport = new FakeCliTransport();
    await withExplorer(makeOptions(transport), async (explorer) => {
      const initial = await explorer.open('/login');
      const name = 'fixtureKey' in action ? 'Password' : 'Email address';
      const control = initial.candidates.find((c) => c.name === name)!;
      await expect(
        explorer.act({
          observationId: initial.observationId,
          candidateId: control.candidateId,
          ...action,
        }),
      ).rejects.toMatchObject({ code });
    });
  });

  it('blocks a coordinator requesting submit before either input is cleared', async () => {
    const transport = new FakeCliTransport();
    await expect(
      withExplorer(makeOptions(transport), async (explorer) => {
        await explorer.open('/login');
        return explorer.proveClearedFormSubmit(async ({ observationId, candidates }) => ({
          op: 'click',
          observationId,
          candidateId: candidates.find((c) => c.role === 'button')!.candidateId,
        }));
      }),
    ).rejects.toMatchObject({ code: 'ACTION_REJECTED' });
    expect(transport.calls.some(({ args }) => args[0] === 'click')).toBe(false);
  });

  it('refuses to submit if the email is repopulated while clearing the password', async () => {
    const transport = new FakeCliTransport();
    transport.replyOverride = (args) => {
      if (args[0] === 'fill' && args[1] === 'e4') transport.emailHasValue = true;
      return undefined;
    };
    await expect(
      withExplorer(makeOptions(transport), async (explorer) => {
        await explorer.open('/login');
        return explorer.proveClearedFormSubmit();
      }),
    ).rejects.toMatchObject({ code: 'POSTCONDITION_FAILED' });
    expect(transport.calls.some(({ args }) => args[0] === 'click')).toBe(false);
  });

  it('proves cleared form submit, returns reusable semantic identity, and never calls global close/kill', async () => {
    const transport = new FakeCliTransport();
    transport.buttonName = 'Log in';
    const { result, cleanup } = await withExplorer(makeOptions(transport), async (explorer) => {
      await explorer.open('/login');
      return explorer.proveClearedFormSubmit();
    });

    expect(result.proven).toBe(true);
    expect(result.initialPrefilled).toEqual({ email: true, password: true });
    expect(result.clearedVerified).toEqual({ email: true, password: true });
    expect(result.form.id).toBe('login-form');
    expect(result.controls.submit.identity.locator).toEqual({
      by: 'role',
      role: 'button',
      name: 'Log in',
      within: 'form#login-form',
    });
    expect(result.alert.text).toBe('Email is required');
    expect(cleanup.ok).toBe(true);

    const commands = transport.calls.map((c) => c.args[0]);
    expect(commands).not.toContain('close-all');
    expect(commands).not.toContain('kill-all');
  });

  it.each([
    ['duplicate submit buttons', { duplicateButton: true }, 'AMBIGUOUS_CONTROL'],
    ['unrecognized button', { buttonName: 'Unknown control' }, 'AMBIGUOUS_CONTROL'],
    ['failed clear', { clearSticks: true }, 'POSTCONDITION_FAILED'],
    ['off-origin redirect', { pageUrl: 'https://unexpected.example/login' }, 'REDIRECT_BLOCKED'],
    ['failed cleanup', { cleanupErrors: ['locked file'] }, 'CLEANUP_FAILED'],
  ] as const)('fails closed on %s', async (_, overrides, code) => {
    const transport = Object.assign(new FakeCliTransport(), overrides);
    await expect(
      withExplorer(makeOptions(transport), async (explorer) => {
        await explorer.open('/login');
        return explorer.proveClearedFormSubmit();
      }),
    ).rejects.toMatchObject({ code });
  });
});

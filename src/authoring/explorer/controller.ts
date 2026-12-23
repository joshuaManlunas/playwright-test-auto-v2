import { onInterrupt } from '../interrupt';
/**
 * Bounded Playwright CLI browser explorer controller.
 *
 * Manages a single isolated browser session, verifies its Bun daemon runtime,
 * produces redacted observations with opaque single-observation candidate IDs,
 * executes scoped actions with strict postconditions, proves cleared-form submit,
 * and guarantees cleanup of owned daemon and temporary profile files.
 */

import {
  buildAllowedTextSet,
  buildObservation,
  normalizeText,
  resolveScopedUrl,
  validateAllowedPaths,
  validateOrigin,
} from './policy';
import { createBunCliTransport, TRUSTED_PAGE_METADATA_FN } from './runtime';
import {
  DEFAULT_COMMAND_TIMEOUT_MS,
  DEFAULT_IDLE_TIMEOUT_MS,
  DEFAULT_MAX_ACTIONS,
  DEFAULT_REPEATED_STATE_LIMIT,
  ExplorerError,
  type ActionResult,
  type CleanupReport,
  type ClearedFormSubmitProof,
  type CliTransport,
  type DaemonVerification,
  type ExploreAction,
  type ExplorerOptions,
  type InternalRefBinding,
  type Observation,
  type ObservedCandidate,
  type TrustedPageControl,
  type TrustedPageForm,
  type TrustedPageMetadata,
} from './types';

interface StructuredCliReply {
  session?: unknown;
  status?: unknown;
  pid?: unknown;
  error?: unknown;
  isError?: unknown;
  snapshot?: unknown;
  result?: unknown;
}

const DAEMON_STOP_POLL_INTERVAL_MS = 50;
const DAEMON_STOP_MAX_WAIT_MS = 1_500;

function parseStructuredReply(
  commandLabel: string,
  exitCode: number,
  stdout: string,
  stderr: string,
): StructuredCliReply {
  const trimmedOut = stdout.trim();
  const trimmedErr = stderr.trim();
  if (exitCode !== 0) {
    throw new ExplorerError(
      'CLI_FAILED',
      `Playwright CLI "${commandLabel}" exited with code ${exitCode}${trimmedErr ? `: ${trimmedErr}` : ''}`,
      { command: commandLabel, exitCode },
    );
  }
  if (trimmedOut.length === 0) {
    throw new ExplorerError(
      'CLI_FAILED',
      `Playwright CLI "${commandLabel}" returned empty output`,
      { command: commandLabel },
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmedOut);
  } catch {
    throw new ExplorerError(
      'CLI_FAILED',
      `Playwright CLI "${commandLabel}" returned invalid JSON`,
      { command: commandLabel },
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ExplorerError(
      'CLI_FAILED',
      `Playwright CLI "${commandLabel}" returned non-object JSON payload`,
      { command: commandLabel },
    );
  }
  const reply = parsed as StructuredCliReply;
  if (reply.isError === true || Boolean(reply.error)) {
    throw new ExplorerError(
      'CLI_FAILED',
      `Playwright CLI "${commandLabel}" reported an error: ${String(reply.error ?? 'unknown')}`,
      { command: commandLabel },
    );
  }
  if (reply.result && typeof reply.result === 'object' && !Array.isArray(reply.result)) {
    const nested = reply.result as { error?: unknown; isError?: unknown };
    if (nested.isError === true || Boolean(nested.error)) {
      throw new ExplorerError(
        'CLI_FAILED',
        `Playwright CLI "${commandLabel}" reported nested error: ${String(nested.error ?? 'unknown')}`,
        { command: commandLabel },
      );
    }
  }
  return reply;
}

function parseTrustedMetadata(reply: StructuredCliReply): TrustedPageMetadata {
  const raw =
    typeof reply.result === 'string'
      ? (() => {
          try {
            return JSON.parse(reply.result) as unknown;
          } catch {
            throw new ExplorerError('CLI_FAILED', 'Trusted page adapter returned invalid JSON');
          }
        })()
      : reply.result;

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ExplorerError('CLI_FAILED', 'Trusted page adapter returned invalid metadata');
  }
  const obj = raw as {
    url?: unknown;
    title?: unknown;
    forms?: unknown;
    controls?: unknown;
  };
  if (typeof obj.url !== 'string' || typeof obj.title !== 'string') {
    throw new ExplorerError('CLI_FAILED', 'Trusted page adapter missing url or title');
  }
  const forms: TrustedPageForm[] = Array.isArray(obj.forms)
    ? obj.forms
        .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object'))
        .map((f) => ({
          id: typeof f.id === 'string' ? f.id : null,
          ariaLabel: typeof f.ariaLabel === 'string' ? f.ariaLabel : null,
        }))
    : [];
  const controls: TrustedPageControl[] = Array.isArray(obj.controls)
    ? obj.controls
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
        .filter((c) => c.role === 'textbox' || c.role === 'button' || c.role === 'alert')
        .map((c) => ({
          tag: typeof c.tag === 'string' ? c.tag : '',
          role: c.role as 'textbox' | 'button' | 'alert',
          inputType: typeof c.inputType === 'string' ? c.inputType : null,
          id: typeof c.id === 'string' ? c.id : null,
          name: typeof c.name === 'string' ? c.name : null,
          testId: typeof c.testId === 'string' ? c.testId : null,
          label: typeof c.label === 'string' ? c.label : null,
          formId: typeof c.formId === 'string' ? c.formId : null,
          formAriaLabel: typeof c.formAriaLabel === 'string' ? c.formAriaLabel : null,
          disabled: c.disabled === true,
          visible: c.visible === true,
          hasValue: typeof c.hasValue === 'boolean' ? c.hasValue : null,
          text: typeof c.text === 'string' ? c.text : null,
        }))
    : [];
  return { url: obj.url, title: obj.title, forms, controls };
}

function loginControls({ candidates, forms }: Observation) {
  const form = forms.find((f) => f.id === 'login-form' && f.isUnique);
  if (!form) throw new ExplorerError('AMBIGUOUS_CONTROL', 'Expected a unique login form');
  function match(field: 'email' | 'password' | 'submit', ...names: string[]): ObservedCandidate {
    const matches = candidates.filter((c) =>
      field === 'submit'
        ? c.role === 'button'
        : c.role === 'textbox' && c.identity.inputType === field,
    );
    const control = matches[0];
    if (
      matches.length !== 1 ||
      !control?.nameApproved ||
      !names.includes(control.name) ||
      !control.enabled ||
      !control.visible ||
      !control.identity.uniqueInScope ||
      control.identity.form?.id !== 'login-form' ||
      !control.identity.form.isUnique
    )
      throw new ExplorerError('AMBIGUOUS_CONTROL', `Missing or ambiguous ${field} control`);
    return control;
  }
  return {
    form,
    email: match('email', 'Email address'),
    password: match('password', 'Password'),
    submit: match('submit', 'Sign In', 'Log in'),
  };
}

export class ExplorerController {
  readonly sessionId: string;
  readonly origin: string;
  readonly allowedPaths: readonly string[];

  private readonly allowedTexts: ReadonlySet<string>;
  private readonly fixtures: Readonly<Record<string, string>>;
  private readonly maxActions: number;
  private readonly commandTimeoutMs: number;
  private readonly idleTimeoutMs: number;
  private readonly repeatedStateLimit: number;
  private readonly transport: CliTransport;

  private opened = false;
  private closed = false;
  private closeReport: CleanupReport | null = null;
  private daemonVerification: DaemonVerification | null = null;
  private sequence = 0;
  private actionCount = 0;
  private currentObservation: Observation | null = null;
  private currentBindings = new Map<string, InternalRefBinding>();
  private lastFingerprint: string | null = null;
  private repeatedFingerprintCount = 0;

  constructor(options: ExplorerOptions) {
    this.origin = validateOrigin(options.origin);
    this.allowedPaths = validateAllowedPaths(options.allowedPaths);
    this.allowedTexts = buildAllowedTextSet(options.allowedTexts);
    this.fixtures = options.fixtures ? { ...options.fixtures } : {};
    this.maxActions = options.maxActions ?? DEFAULT_MAX_ACTIONS;
    this.commandTimeoutMs = options.commandTimeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;
    this.idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
    this.repeatedStateLimit = options.repeatedStateLimit ?? DEFAULT_REPEATED_STATE_LIMIT;

    if (!Number.isSafeInteger(this.maxActions) || this.maxActions < 1) {
      throw new ExplorerError('INVALID_OPTIONS', 'maxActions must be a positive integer');
    }
    if (!Number.isSafeInteger(this.commandTimeoutMs) || this.commandTimeoutMs < 1_000) {
      throw new ExplorerError('INVALID_OPTIONS', 'commandTimeoutMs must be >= 1000');
    }
    if (!Number.isSafeInteger(this.idleTimeoutMs) || this.idleTimeoutMs < 1_000) {
      throw new ExplorerError('INVALID_OPTIONS', 'idleTimeoutMs must be >= 1000');
    }
    if (!Number.isSafeInteger(this.repeatedStateLimit) || this.repeatedStateLimit < 2) {
      throw new ExplorerError('INVALID_OPTIONS', 'repeatedStateLimit must be >= 2');
    }

    this.sessionId = `ex-${crypto.randomUUID().slice(0, 8)}`;
    this.transport = options.transport ?? createBunCliTransport(options);
  }

  get daemon(): DaemonVerification | null {
    return this.daemonVerification;
  }

  get latestObservation(): Observation | null {
    return this.currentObservation;
  }

  /**
   * Opens the isolated browser session at an approved relative path, verifies the Bun daemon
   * runtime, and returns the initial sanitized observation.
   */
  async open(path = '/login'): Promise<Observation> {
    this.assertNotClosed();
    if (this.opened) {
      throw new ExplorerError('ACTION_REJECTED', 'Explorer session is already open');
    }
    const targetUrl = resolveScopedUrl(this.origin, path, this.allowedPaths);
    // Startup itself may fail after creating the daemon. Always close our session ID.
    this.opened = true;
    const res = await this.transport.runCli(
      this.sessionId,
      [
        'open',
        targetUrl,
        `--config=${this.transport.configPath}`,
        `--idle-timeout=${this.idleTimeoutMs}`,
      ],
      this.commandTimeoutMs,
    );
    const reply = parseStructuredReply('open', res.exitCode, res.stdout, res.stderr);

    if (reply.session !== this.sessionId) {
      throw new ExplorerError(
        'DAEMON_MISMATCH',
        `Opened session mismatch: expected ${this.sessionId}, received ${String(reply.session)}`,
      );
    }
    const pid = reply.pid;
    if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0) {
      throw new ExplorerError('DAEMON_MISMATCH', `Invalid daemon PID returned on open`);
    }
    this.daemonVerification = this.transport.verifyDaemon(this.sessionId, pid);

    const observation = await this.captureObservation();
    if (observation.pathname !== new URL(targetUrl).pathname) {
      throw new ExplorerError(
        'POSTCONDITION_FAILED',
        `Expected initial path ${new URL(targetUrl).pathname}, observed ${observation.pathname}`,
      );
    }
    return observation;
  }

  /**
   * Captures a fresh inline snapshot and trusted page metadata, invalidating all prior refs.
   */
  async observe(): Promise<Observation> {
    this.assertOpenAndActive();
    return this.captureObservation();
  }

  /**
   * Executes one typed, scoped action validated against the current observationId and candidateId.
   * Always verifies structured success and postconditions before returning a fresh observation.
   */
  async act(action: ExploreAction): Promise<ActionResult> {
    this.assertOpenAndActive();
    if (action.op === 'observe') {
      const prev = this.currentObservation?.observationId ?? '';
      const observation = await this.captureObservation();
      return {
        observation,
        previousObservationId: prev,
        actionCount: this.actionCount,
        remainingActions: this.maxActions - this.actionCount,
        postconditionVerified: true,
      };
    }

    const current = this.currentObservation;
    if (!current) {
      throw new ExplorerError('STALE_OBSERVATION', 'No active observation; call observe() first');
    }
    if (action.observationId !== current.observationId) {
      throw new ExplorerError(
        'STALE_OBSERVATION',
        `Action references stale observation ${action.observationId}; current is ${current.observationId}`,
      );
    }
    if (this.actionCount >= this.maxActions) {
      throw new ExplorerError(
        'BUDGET_EXCEEDED',
        `Action budget exhausted (${this.maxActions} actions)`,
      );
    }

    const previousObservationId = current.observationId;
    let postconditionCheck: (next: Observation) => void;

    if (action.op === 'goto') {
      const targetUrl = resolveScopedUrl(this.origin, action.path, this.allowedPaths);
      const expectedPath = new URL(targetUrl).pathname;
      this.invalidateBindings();
      const res = await this.transport.runCli(
        this.sessionId,
        ['goto', targetUrl],
        this.commandTimeoutMs,
      );
      parseStructuredReply('goto', res.exitCode, res.stdout, res.stderr);
      this.actionCount += 1;
      postconditionCheck = (next) => {
        if (next.pathname !== expectedPath) {
          throw new ExplorerError(
            'POSTCONDITION_FAILED',
            `Expected pathname ${expectedPath} after goto, observed ${next.pathname}`,
          );
        }
      };
    } else if (action.op === 'fill') {
      const binding = this.requireActionableBinding(action.candidateId, 'fill');
      const fillText = this.resolveFillValue(action, binding);
      const previousCandidate = current.candidates.find(
        (c) => c.candidateId === action.candidateId,
      );
      const targetFormId = previousCandidate?.identity.form?.id ?? null;
      const targetLocatorName = previousCandidate?.name ?? '';

      this.invalidateBindings();
      const res = await this.transport.runCli(
        this.sessionId,
        ['fill', binding.ref, fillText],
        this.commandTimeoutMs,
      );
      parseStructuredReply('fill', res.exitCode, res.stdout, res.stderr);
      this.actionCount += 1;

      const expectCleared = fillText.length === 0;
      postconditionCheck = (next) => {
        const matched = next.candidates.filter(
          (c) =>
            c.role === 'textbox' &&
            c.name === targetLocatorName &&
            (c.identity.form?.id ?? null) === targetFormId,
        );
        if (matched.length !== 1) {
          throw new ExplorerError(
            'POSTCONDITION_FAILED',
            'Could not re-identify filled textbox uniquely after fill action',
          );
        }
        const expectedHasValue = !expectCleared;
        if (matched[0].hasValue !== expectedHasValue) {
          throw new ExplorerError(
            'POSTCONDITION_FAILED',
            expectCleared
              ? 'Expected textbox to be cleared after empty fill'
              : 'Expected textbox to contain value after fill',
          );
        }
      };
    } else if (action.op === 'click') {
      const binding = this.requireActionableBinding(action.candidateId, 'click');
      this.invalidateBindings();
      const res = await this.transport.runCli(
        this.sessionId,
        ['click', binding.ref],
        this.commandTimeoutMs,
      );
      parseStructuredReply('click', res.exitCode, res.stdout, res.stderr);
      this.actionCount += 1;
      postconditionCheck = () => {
        // Click postcondition is verified via fresh observation capture (scope + state).
      };
    } else {
      throw new ExplorerError('ACTION_REJECTED', `Unsupported explore action`);
    }

    const nextObservation = await this.captureObservation();
    postconditionCheck(nextObservation);
    this.recordProgressFingerprint(nextObservation.stateFingerprint);

    return {
      observation: nextObservation,
      previousObservationId,
      actionCount: this.actionCount,
      remainingActions: this.maxActions - this.actionCount,
      postconditionVerified: true,
    };
  }

  /**
   * Clears both prefilled Email address and Password fields inside the target form,
   * verifies both are empty, submits via the unique visible button, and proves the
   * exact required alert appears.
   */
  async proveClearedFormSubmit(
    request?: (observation: Observation) => Promise<ExploreAction>,
  ): Promise<ClearedFormSubmitProof> {
    this.assertOpenAndActive();
    if (!this.daemonVerification) {
      throw new ExplorerError('DAEMON_MISMATCH', 'Daemon has not been verified');
    }
    const initial = this.currentObservation;
    if (!initial) throw new ExplorerError('STALE_OBSERVATION', 'Missing initial observation');
    const { form, email, password, submit } = loginControls(initial);
    if (!email.hasValue || !password.hasValue)
      throw new ExplorerError('POSTCONDITION_FAILED', 'Expected both inputs to be prefilled');

    const perform = async (current: Observation, control: ObservedCandidate) => {
      const { observationId } = current;
      const { candidateId } = control;
      const op = control.role === 'button' ? 'click' : 'fill';
      if (request) {
        const action = await request(current);
        if (
          action.op !== op ||
          action.observationId !== observationId ||
          action.candidateId !== candidateId ||
          (action.op === 'fill' && (action.fixtureKey !== undefined || action.value !== undefined))
        )
          throw new ExplorerError('ACTION_REJECTED', 'Unexpected exploration action');
      }
      const result = await this.act(
        op === 'fill'
          ? { op, observationId, candidateId, value: '' }
          : { op, observationId, candidateId },
      );
      return result.observation;
    };
    const afterClearEmail = await perform(initial, email);
    const afterClearPassword = await perform(
      afterClearEmail,
      loginControls(afterClearEmail).password,
    );
    const cleared = loginControls(afterClearPassword);
    if (
      cleared.email.hasValue !== false ||
      cleared.password.hasValue !== false ||
      cleared.submit.name !== submit.name
    )
      throw new ExplorerError('POSTCONDITION_FAILED', 'Login form changed before the empty submit');
    const afterSubmit = await perform(afterClearPassword, cleared.submit);
    const alert = afterSubmit.alerts[0];
    if (
      afterSubmit.alerts.length !== 1 ||
      !alert?.approved ||
      normalizeText(alert.text) !== 'Email is required'
    )
      throw new ExplorerError('POSTCONDITION_FAILED', 'Expected a single email-required alert');

    return {
      proven: true,
      form,
      controls: { email, password, submit },
      initialPrefilled: { email: true, password: true },
      clearedVerified: { email: true, password: true },
      alert,
      observations: { initial, afterClearEmail, afterClearPassword, afterSubmit },
      daemon: this.daemonVerification,
    };
  }

  /**
   * Idempotently closes the owned browser session, deletes owned session/profile data,
   * ensures the owned daemon PID exited, and removes owned temporary files.
   * Never issues global close-all or kill-all commands.
   */
  async close(): Promise<CleanupReport> {
    if (this.closeReport) return this.closeReport;

    this.closed = true;
    this.invalidateBindings();
    this.currentObservation = null;

    const errors: string[] = [];
    let sessionClosed = false;
    let dataDeleted = false;
    let daemonStopped = true;

    if (this.opened) {
      try {
        const res = await this.transport.runCli(this.sessionId, ['close'], this.commandTimeoutMs);
        const reply = parseStructuredReply('close', res.exitCode, res.stdout, res.stderr);
        if (
          reply.session === this.sessionId &&
          (reply.status === 'closed' || reply.status === 'not-open')
        ) {
          sessionClosed = true;
        } else {
          errors.push(`Unexpected close response for session ${this.sessionId}`);
        }
      } catch (err) {
        errors.push(`close failed: ${err instanceof Error ? err.message : String(err)}`);
      }

      try {
        const res = await this.transport.runCli(
          this.sessionId,
          ['delete-data'],
          this.commandTimeoutMs,
        );
        const reply = parseStructuredReply('delete-data', res.exitCode, res.stdout, res.stderr);
        dataDeleted = reply.session === this.sessionId;
      } catch (err) {
        errors.push(`delete-data failed: ${err instanceof Error ? err.message : String(err)}`);
      }

      if (this.daemonVerification) {
        const pid = this.daemonVerification.pid;
        const deadline = Date.now() + DAEMON_STOP_MAX_WAIT_MS;
        while (this.transport.isProcessAlive(pid) && Date.now() < deadline) {
          await Bun.sleep(DAEMON_STOP_POLL_INTERVAL_MS);
        }
        if (this.transport.isProcessAlive(pid)) {
          try {
            this.transport.verifyDaemon(this.sessionId, pid);
            this.transport.stopOwnedDaemonProcess(pid);
            const deadline = Date.now() + 1000;
            while (this.transport.isProcessAlive(pid) && Date.now() < deadline)
              await Bun.sleep(DAEMON_STOP_POLL_INTERVAL_MS);
          } catch {
            errors.push('Could not confirm session ownership before stopping daemon');
          }
          daemonStopped = !this.transport.isProcessAlive(pid);
          if (!daemonStopped) errors.push(`Owned daemon PID ${pid} remained alive`);
        }
      }
    } else {
      sessionClosed = true;
      dataDeleted = true;
    }

    const pathCleanup = this.transport.cleanupOwnedPaths();
    errors.push(...pathCleanup.errors);

    this.closeReport = {
      sessionId: this.sessionId,
      ok: errors.length === 0 && sessionClosed && dataDeleted && daemonStopped,
      sessionClosed,
      dataDeleted,
      daemonStopped,
      removedPaths: pathCleanup.removedPaths,
      errors,
    };
    return this.closeReport;
  }

  private async captureObservation(): Promise<Observation> {
    this.invalidateBindings();

    const snapRes = await this.transport.runCli(
      this.sessionId,
      ['snapshot'],
      this.commandTimeoutMs,
    );
    const snapReply = parseStructuredReply(
      'snapshot',
      snapRes.exitCode,
      snapRes.stdout,
      snapRes.stderr,
    );

    const metaRes = await this.transport.runCli(
      this.sessionId,
      ['eval', TRUSTED_PAGE_METADATA_FN, '--format=json'],
      this.commandTimeoutMs,
    );
    const metaReply = parseStructuredReply(
      'eval',
      metaRes.exitCode,
      metaRes.stdout,
      metaRes.stderr,
    );
    const metadata = parseTrustedMetadata(metaReply);

    this.sequence += 1;
    const observationId = `obs-${this.sessionId}-${this.sequence}`;
    const bundle = buildObservation({
      observationId,
      sequence: this.sequence,
      sessionId: this.sessionId,
      origin: this.origin,
      allowedPaths: this.allowedPaths,
      allowedTexts: this.allowedTexts,
      snapshotTree: snapReply.snapshot,
      metadata,
    });

    this.currentObservation = bundle.observation;
    this.currentBindings = bundle.bindings;
    return bundle.observation;
  }

  private requireActionableBinding(candidateId: string, op: 'fill' | 'click'): InternalRefBinding {
    const binding = this.currentBindings.get(candidateId);
    if (!binding) {
      throw new ExplorerError(
        'UNKNOWN_CANDIDATE',
        `Candidate ${candidateId} does not exist in the current observation`,
      );
    }
    if (!binding.visible || !binding.enabled) {
      throw new ExplorerError(
        'ACTION_REJECTED',
        `Candidate ${candidateId} is not visible and enabled`,
      );
    }
    if (!binding.uniqueInScope) {
      throw new ExplorerError(
        'AMBIGUOUS_CONTROL',
        `Candidate ${candidateId} is not unique within scope`,
      );
    }
    if (!binding.allowedOps.includes(op)) {
      throw new ExplorerError(
        'ACTION_REJECTED',
        `Operation ${op} is not permitted on candidate ${candidateId}`,
      );
    }
    return binding;
  }

  private resolveFillValue(
    action: Extract<ExploreAction, { op: 'fill' }>,
    binding: InternalRefBinding,
  ): string {
    if (action.value !== undefined && action.fixtureKey !== undefined) {
      throw new ExplorerError(
        'ACTION_REJECTED',
        'Provide either value: "" or fixtureKey, not both',
      );
    }
    if (action.value !== undefined) {
      if (action.value !== '') {
        throw new ExplorerError(
          'FORBIDDEN_SECRET',
          'Direct non-empty fill values are forbidden; pass value: "" to clear or use an approved fixtureKey',
        );
      }
      return '';
    }
    if (action.fixtureKey !== undefined) {
      if (!Object.prototype.hasOwnProperty.call(this.fixtures, action.fixtureKey)) {
        throw new ExplorerError('FORBIDDEN_SECRET', `Unknown fixture key: ${action.fixtureKey}`);
      }
      const resolved = this.fixtures[action.fixtureKey];
      if (typeof resolved !== 'string') {
        throw new ExplorerError('FORBIDDEN_SECRET', `Fixture key ${action.fixtureKey} is invalid`);
      }
      if (binding.sensitive && resolved.length > 0) {
        throw new ExplorerError(
          'FORBIDDEN_SECRET',
          'Refusing to pass non-empty password value as a CLI argument',
        );
      }
      return resolved;
    }
    throw new ExplorerError(
      'ACTION_REJECTED',
      'fill action requires value: "" or an approved fixtureKey',
    );
  }

  private recordProgressFingerprint(fingerprint: string): void {
    if (this.lastFingerprint === fingerprint) {
      this.repeatedFingerprintCount += 1;
      if (this.repeatedFingerprintCount >= this.repeatedStateLimit) {
        throw new ExplorerError(
          'REPEATED_STATE',
          `Exploration stopped after ${this.repeatedFingerprintCount} repeated observations with no state progress`,
        );
      }
      return;
    }
    this.lastFingerprint = fingerprint;
    this.repeatedFingerprintCount = 1;
  }

  private invalidateBindings(): void {
    this.currentBindings.clear();
  }

  private assertNotClosed(): void {
    if (this.closed) {
      throw new ExplorerError('SESSION_CLOSED', 'Explorer session has already been closed');
    }
  }

  private assertOpenAndActive(): void {
    this.assertNotClosed();
    if (!this.opened) {
      throw new ExplorerError('ACTION_REJECTED', 'Explorer session is not open; call open() first');
    }
  }
}

/**
 * Convenience helper guaranteeing session cleanup even when exploration throws.
 * If the callback succeeds but cleanup fails, throws ExplorerError('CLEANUP_FAILED').
 */
export async function withExplorer<T>(
  options: ExplorerOptions,
  fn: (explorer: ExplorerController) => Promise<T>,
): Promise<{ result: T; cleanup: CleanupReport }> {
  const explorer = new ExplorerController(options);
  const interrupted = Promise.withResolvers<never>();
  const unregister = onInterrupt(() =>
    interrupted.reject(new ExplorerError('SESSION_CLOSED', 'Exploration interrupted')),
  );
  let callbackError: unknown;
  let hasCallbackError = false;
  let result!: T;

  try {
    result = await Promise.race([fn(explorer), interrupted.promise]);
  } catch (err) {
    callbackError = err;
    hasCallbackError = true;
  }

  const cleanup = await explorer.close().finally(unregister);
  if (!cleanup.ok) {
    throw new ExplorerError(
      'CLEANUP_FAILED',
      `Explorer cleanup failed: ${cleanup.errors.join('; ')}`,
      { sessionId: cleanup.sessionId, errors: cleanup.errors },
    );
  }
  if (hasCallbackError) throw callbackError;
  return { result, cleanup };
}

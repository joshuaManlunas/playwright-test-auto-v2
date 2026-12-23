/**
 * Public and internal types for the bounded Playwright CLI browser explorer.
 */

export const DEFAULT_ALLOWED_PATHS = ['/login'] as const;

export const DEFAULT_ALLOWED_TEXTS = [
  'Sign In',
  'Log in',
  'Email address',
  'Password',
  'Email is required',
  'Password is required',
  'Invalid email or password',
  'Welcome back',
] as const;

export const EXPLORER_CONFIG_FILENAME = 'explorer.json';
export const DEFAULT_MAX_ACTIONS = 20;
export const DEFAULT_COMMAND_TIMEOUT_MS = 25_000;
export const DEFAULT_IDLE_TIMEOUT_MS = 30_000;
export const DEFAULT_REPEATED_STATE_LIMIT = 3;
export const REDACTED_MARKER = '[REDACTED]';

export type ExplorerErrorCode =
  | 'INVALID_OPTIONS'
  | 'RUNTIME_MISMATCH'
  | 'PACKAGE_MISMATCH'
  | 'DAEMON_MISMATCH'
  | 'OUT_OF_SCOPE_URL'
  | 'REDIRECT_BLOCKED'
  | 'STALE_OBSERVATION'
  | 'UNKNOWN_CANDIDATE'
  | 'AMBIGUOUS_CONTROL'
  | 'ACTION_REJECTED'
  | 'FORBIDDEN_SECRET'
  | 'BUDGET_EXCEEDED'
  | 'REPEATED_STATE'
  | 'CLI_FAILED'
  | 'POSTCONDITION_FAILED'
  | 'CLEANUP_FAILED'
  | 'SESSION_CLOSED';

export class ExplorerError extends Error {
  readonly code: ExplorerErrorCode;
  readonly details?: Readonly<Record<string, unknown>>;

  constructor(code: ExplorerErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'ExplorerError';
    this.code = code;
    this.details = details;
  }
}

export type SemanticLocator =
  | { by: 'label'; text: string; within?: string }
  | {
      by: 'role';
      role: 'button' | 'textbox' | 'alert' | 'heading' | 'link' | 'img';
      name?: string;
      within?: string;
    };

export interface FormIdentity {
  id: string | null;
  ariaLabel: string | null;
  ariaLabelApproved: boolean;
  isUnique: boolean;
}

export interface ControlIdentity {
  id: string | null;
  name: string | null;
  testId: string | null;
  inputType: string | null;
  form: FormIdentity | null;
  role: 'textbox' | 'button' | 'alert';
  uniqueInScope: boolean;
  locator: SemanticLocator;
}

export interface ObservedCandidate {
  candidateId: string;
  role: 'textbox' | 'button';
  name: string;
  nameApproved: boolean;
  sensitive: boolean;
  hasValue: boolean | null;
  enabled: boolean;
  visible: boolean;
  allowedOps: readonly ('fill' | 'click')[];
  identity: ControlIdentity;
}

export interface ObservedAlert {
  text: string;
  approved: boolean;
  role: 'alert';
  locator: SemanticLocator;
}

export interface ExploreOperationSummary {
  op: 'observe' | 'goto' | 'fill' | 'click';
  observationId: string;
  candidateId?: string;
  path?: string;
  allowsFixtureKey?: boolean;
  clearOnly?: boolean;
}

export interface Observation {
  observationId: string;
  sequence: number;
  sessionId: string;
  /** Canonical origin + pathname only; query strings and fragments are stripped. */
  url: string;
  pathname: string;
  title: string;
  titleApproved: boolean;
  forms: readonly FormIdentity[];
  candidates: readonly ObservedCandidate[];
  alerts: readonly ObservedAlert[];
  stateFingerprint: string;
  allowedActions: readonly ExploreOperationSummary[];
  capturedAt: string;
  redactedCount: number;
  internalRefCount: number;
}

export type ExploreAction =
  | { op: 'observe' }
  | { op: 'goto'; observationId: string; path: string }
  | { op: 'fill'; observationId: string; candidateId: string; value?: ''; fixtureKey?: string }
  | { op: 'click'; observationId: string; candidateId: string };

export interface ActionResult {
  observation: Observation;
  previousObservationId: string;
  actionCount: number;
  remainingActions: number;
  postconditionVerified: true;
}

export interface DaemonVerification {
  sessionId: string;
  pid: number;
  executableMatched: string;
  bunRevision: string;
  playwrightVersion: string;
  verifiedAt: string;
}

export interface CleanupReport {
  sessionId: string;
  ok: boolean;
  sessionClosed: boolean;
  dataDeleted: boolean;
  daemonStopped: boolean;
  removedPaths: readonly string[];
  errors: readonly string[];
}

export interface ClearedFormSubmitProof {
  proven: true;
  form: FormIdentity;
  controls: {
    email: ObservedCandidate;
    password: ObservedCandidate;
    submit: ObservedCandidate;
  };
  initialPrefilled: {
    email: boolean;
    password: boolean;
  };
  clearedVerified: {
    email: true;
    password: true;
  };
  alert: ObservedAlert;
  observations: {
    initial: Observation;
    afterClearEmail: Observation;
    afterClearPassword: Observation;
    afterSubmit: Observation;
  };
  daemon: DaemonVerification;
}

export interface CliCommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/**
 * Low-level transport abstraction used by ExplorerController.
 * Production uses createBunCliTransport(); unit tests may inject a deterministic fake.
 */
export interface CliTransport {
  readonly bunRevision: string;
  readonly playwrightVersion: string;
  readonly allowedDaemonExecutables: readonly string[];
  readonly sessionDir: string;
  readonly socketDir: string;
  readonly configPath: string;
  readonly workDir: string;
  runCli(sessionId: string, args: readonly string[], timeoutMs: number): Promise<CliCommandResult>;
  verifyDaemon(sessionId: string, pid: number): DaemonVerification;
  isProcessAlive(pid: number): boolean;
  stopOwnedDaemonProcess(pid: number): boolean;
  cleanupOwnedPaths(): { removedPaths: string[]; errors: string[] };
}

export interface ExplorerOptions {
  /** Exact approved origin, e.g. http://127.0.0.1:54321 */
  origin: string;
  /** Isolated directory owned by this exploration attempt */
  attemptRoot: string;
  /** Absolute path to the approved Bun binary (must match the qualified version) */
  bunBin: string;
  /** Current repository root containing node_modules/playwright/cli.js */
  repoRoot: string;
  /** Approved pathnames under origin (defaults to ['/login']) */
  allowedPaths?: readonly string[];
  /** Approved non-sensitive texts allowed verbatim in sanitized observations */
  allowedTexts?: readonly string[];
  /** Synthetic non-secret fixture map resolved strictly inside the controller */
  fixtures?: Readonly<Record<string, string>>;
  /** Optional exact Bun revision prefix or full revision hash */
  expectedBunRevision?: string;
  /** Optional PLAYWRIGHT_BROWSERS_PATH override (defaults to env or <repoRoot>/.browsers) */
  browsersPath?: string;
  /** Maximum permitted browser actions before stopping (defaults to 20) */
  maxActions?: number;
  /** Per-command timeout in ms (defaults to 25_000) */
  commandTimeoutMs?: number;
  /** Daemon idle timeout in ms (defaults to 30_000) */
  idleTimeoutMs?: number;
  /** Stop after this many consecutive identical state fingerprints (defaults to 3) */
  repeatedStateLimit?: number;
  /** Short base directory for Unix domain sockets (defaults to '/tmp') */
  socketBaseDir?: string;
  /** Optional transport override for unit tests */
  transport?: CliTransport;
}

/** Raw inline snapshot node returned by playwright cli snapshot --json */
export interface RawSnapshotNode {
  role?: unknown;
  name?: unknown;
  text?: unknown;
  ref?: unknown;
  disabled?: unknown;
  checked?: unknown;
  selected?: unknown;
  active?: unknown;
  children?: unknown;
}

/** Trusted DOM metadata returned by the controller's fixed page inspection adapter */
export interface TrustedPageForm {
  id: string | null;
  ariaLabel: string | null;
}

export interface TrustedPageControl {
  tag: string;
  role: 'textbox' | 'button' | 'alert';
  inputType: string | null;
  id: string | null;
  name: string | null;
  testId: string | null;
  label: string | null;
  formId: string | null;
  formAriaLabel: string | null;
  disabled: boolean;
  visible: boolean;
  hasValue: boolean | null;
  text: string | null;
}

export interface TrustedPageMetadata {
  url: string;
  title: string;
  forms: readonly TrustedPageForm[];
  controls: readonly TrustedPageControl[];
}

/** Strictly internal binding between an opaque candidateId and a single-observation Playwright ref */
export interface InternalRefBinding {
  observationId: string;
  candidateId: string;
  ref: string;
  role: 'textbox' | 'button';
  sensitive: boolean;
  enabled: boolean;
  visible: boolean;
  uniqueInScope: boolean;
  allowedOps: readonly ('fill' | 'click')[];
}

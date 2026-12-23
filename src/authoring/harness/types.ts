export type Harness = 'codex' | 'claude' | 'agy';
export const HARNESSES: readonly Harness[] = ['codex', 'claude', 'agy'];

export type Operation = 'plan-coverage' | 'explore' | 'bind-steps' | 'diagnose' | 'repair';
export const OPERATIONS: readonly Operation[] = [
  'plan-coverage',
  'explore',
  'bind-steps',
  'diagnose',
  'repair',
];

export type Route = 'direct' | 'coordinator' | 'child';

/**
 * A pre-qualified CLI profile. Nothing is enabled by default: a harness with no profile is
 * unresolved (`profile_disabled`), and a `live` profile also needs the job's `hostGate`.
 */
export interface Profile {
  kind: 'synthetic' | 'live';
  /** Absolute path of the pinned CLI binary. */
  executable: string;
  /** SHA-256 (hex) of that binary, checked before every launch. */
  sha256: string;
  /** Exact version the `--version` probe must report. */
  version: string;
  /** Dedicated HOME holding this CLI's own approved sign-in. Never a personal HOME when live. */
  home: string;
  /** Extra environment. Nothing else is inherited from the controller. */
  env?: Record<string, string>;
  /**
   * Antigravity only: argv granting `command(...)` rules and host execution for exactly these
   * launcher paths. The CLI flag is not pinned by the plan, so qualification must supply it.
   */
  coordinatorPermissionArgs?: (launcherPaths: readonly string[]) => string[];
}

export interface Limits {
  /** Coordinator or direct invocations per job. */
  maxCoordinatorInvocations: number;
  childDeadlineMs: number;
  /** Deadline for the whole job, counted from construction. */
  totalDeadlineMs: number;
  /** Per stream (stdout, stderr) and per result file. */
  maxOutputBytes: number;
  maxPromptBytes: number;
  /** Spend ceiling for reported cost. Required for live profiles. */
  maxCostUsd?: number;
}

/** Pilot limits. A job may lower them, never raise them. */
export const PILOT_LIMITS: Limits = {
  maxCoordinatorInvocations: 8,
  childDeadlineMs: 90_000,
  totalDeadlineMs: 300_000,
  maxOutputBytes: 256 * 1024,
  maxPromptBytes: 64 * 1024,
};

export interface PeerRequest {
  harness: Harness;
  /** Redacted child input. Defaults to the request's prompt. */
  redactedPrompt?: string;
}

export interface HarnessRequest<T> {
  operation: Operation;
  /** Already redacted by the caller. For Antigravity it is visible in process listings. */
  redactedPrompt: string;
  /** JSON schema handed to the CLI. It constrains the model, it is not the local check. */
  schema: Record<string, unknown>;
  /** Authoritative structural and domain check of every result. Throw to reject. */
  validate: (value: unknown) => T;
  /** Named peers that must each produce one receipt. Present means coordinator mode. */
  peers?: readonly PeerRequest[];
}

export type FailureCode =
  | 'profile_disabled'
  | 'profile_invalid'
  | 'host_isolation_unqualified'
  | 'unsupported_direction'
  | 'invalid_request'
  | 'duplicate_request'
  | 'recursion'
  | 'budget_exhausted'
  | 'timeout'
  | 'output_limit'
  | 'launch_failed'
  | 'denied'
  | 'safety_warning'
  | 'malformed_output'
  | 'invalid_result'
  | 'missing_receipt'
  | 'duplicate_receipt'
  | 'stale_receipt'
  | 'late_receipt'
  | 'mismatched_receipt'
  | 'malformed_receipt'
  | 'duplicate_invocation';

export class HarnessFailure extends Error {
  constructor(
    readonly code: FailureCode,
    detail: string,
  ) {
    super(detail);
  }
}

export interface Receipt {
  jobId: string;
  /** Invocation ID of the coordinator that requested this child (the job ID for direct calls). */
  parentId: string;
  invocationId: string;
  target: Harness;
  route: Route;
  operation: Operation;
  inputHash: string;
  schemaHash: string;
  supervisor: { build: string; bunRevision: string };
  binaryVersion: string;
  binarySha256: string;
  status: 'completed' | 'unresolved';
  exitCode: number | null;
  startedAt: number;
  finishedAt: number;
  elapsedMs: number;
  model: string;
  costUsd: number | 'unknown';
  /** Permitted envelope metadata: terminal event types or result status, never message text. */
  events: string[];
  diagnostics: string[];
  outputHash: string | null;
  result: unknown;
}

export interface PeerResult<T> {
  harness: Harness;
  value: T;
  receipt: Receipt;
}

export type HarnessResult<T> =
  | {
      status: 'accepted';
      jobId: string;
      value: T;
      receipt: Receipt;
      peers: PeerResult<T>[];
      costUsd: number | 'unknown';
      receiptsDir: string;
    }
  | {
      status: 'unresolved';
      jobId: string;
      reason: FailureCode;
      detail: string;
      receiptsDir: string;
    };

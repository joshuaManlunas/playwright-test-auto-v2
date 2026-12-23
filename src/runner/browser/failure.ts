export type FailureCode =
  // targets and scopes
  | 'missing-control'
  | 'duplicate-control'
  | 'missing-scope'
  | 'duplicate-scope'
  | 'invisible'
  | 'not-actionable'
  // assertions
  | 'wrong-text'
  | 'wrong-title'
  | 'wrong-path'
  | 'wrong-origin'
  | 'wrong-row'
  | 'missing-row'
  | 'wrong-layout'
  | 'screenshot-mismatch'
  | 'missing-baseline'
  // pending submit
  | 'request-missing'
  | 'indicator-missing'
  | 'indicator-invisible'
  | 'indicator-stuck'
  // popup
  | 'popup-missing'
  | 'popup-load'
  | 'unexpected-popup'
  | 'opener-changed'
  // policy
  | 'route-not-approved'
  | 'network-blocked'
  | 'console-error'
  | 'page-error'
  // environment and inputs
  | 'http-error'
  | 'missing-value'
  | 'invalid-case'
  | 'cleanup-failed'
  | 'infrastructure';

// Setup and input faults block replay as infrastructure, but diagnosis can
// direct those failures to the fixture owner.
export function environmentFailure(reason: string) {
  switch (reason.split(':').at(-1)) {
    case 'reset-failed':
    case 'missing-value':
      return 'fixture';
    case 'cleanup-failed':
    case 'infrastructure':
    case 'http-error':
    case 'network-blocked':
    case 'missing-baseline':
    case 'invalid-case':
      return 'infrastructure';
  }
}

/** Carries only a stable code: never page text, values or Playwright messages. */
export class Failure extends Error {
  constructor(readonly code: FailureCode) {
    super(code);
  }
}

export const fail = (code: FailureCode): never => {
  throw new Failure(code);
};

/** Replaces whatever `run` throws with `code`. An existing Failure wins. */
export async function coded<T>(code: FailureCode, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof Failure) throw error;
    throw new Failure(code);
  }
}

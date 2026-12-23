import { z } from 'zod';
import {
  HARNESSES,
  OPERATIONS,
  HarnessFailure,
  type Harness,
  type Operation,
  type Receipt,
} from './types';

export function sha256(value: string | Uint8Array): string {
  return new Bun.CryptoHasher('sha256').update(value).digest('hex');
}

/** What the controller allocated for one named child. */
export interface ExpectedReceipt {
  jobId: string;
  parentId: string;
  invocationId: string;
  target: Harness;
  operation: Operation;
  inputHash: string;
  schemaHash: string;
}

export interface ReceiptWindow {
  /** When the invocation was allocated. */
  notBefore: number;
  deadline: number;
}

const BOUND_FIELDS = [
  'jobId',
  'parentId',
  'invocationId',
  'target',
  'operation',
  'inputHash',
  'schemaHash',
] as const;

/**
 * Requires exactly one well-formed, current receipt per expected child and nothing else.
 * Returns them in the order of `expected`.
 */
export function validateReceipts(
  expected: readonly ExpectedReceipt[],
  receipts: readonly unknown[],
  window: ReceiptWindow,
): Receipt[] {
  const found = new Map<string, Receipt>();
  for (const raw of receipts) {
    const receipt = shape(raw);
    const wanted = expected.find((item) => item.invocationId === receipt.invocationId);
    if (!wanted) {
      const otherJob = expected.every((item) => item.jobId !== receipt.jobId);
      throw new HarnessFailure(
        otherJob ? 'stale_receipt' : 'mismatched_receipt',
        'receipt does not belong to a requested child',
      );
    }
    if (found.has(receipt.invocationId)) {
      throw new HarnessFailure('duplicate_receipt', `two receipts for ${receipt.target}`);
    }
    const wrong = BOUND_FIELDS.filter((field) => receipt[field] !== wanted[field]);
    if (wrong.length) {
      throw new HarnessFailure('mismatched_receipt', `receipt differs in ${wrong.join(', ')}`);
    }
    if (receipt.startedAt < window.notBefore) {
      throw new HarnessFailure('stale_receipt', 'receipt predates its invocation');
    }
    if (receipt.finishedAt > window.deadline) {
      throw new HarnessFailure('late_receipt', 'receipt finished after the deadline');
    }
    if (receipt.status !== 'completed' || receipt.exitCode !== 0 || receipt.diagnostics.length) {
      throw new HarnessFailure('denied', `${receipt.target}: ${receipt.diagnostics.join(', ')}`);
    }
    if (receipt.outputHash !== sha256(JSON.stringify(receipt.result))) {
      throw new HarnessFailure('mismatched_receipt', 'result does not match its output hash');
    }
    found.set(receipt.invocationId, receipt);
  }
  return expected.map((item) => {
    const receipt = found.get(item.invocationId);
    if (!receipt) throw new HarnessFailure('missing_receipt', `no receipt for ${item.target}`);
    return receipt;
  });
}

const text = z.string().min(1);
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const clock = z.number().int().nonnegative();
const childReceipt = z
  .strictObject({
    jobId: text,
    parentId: text,
    invocationId: text,
    target: z.enum(HARNESSES),
    operation: z.enum(OPERATIONS),
    route: z.literal('child'),
    inputHash: hash,
    schemaHash: hash,
    supervisor: z.strictObject({ build: text, bunRevision: text }),
    binaryVersion: text,
    binarySha256: hash,
    status: z.enum(['completed', 'unresolved']),
    exitCode: z.number().int().nullable(),
    startedAt: clock,
    finishedAt: clock,
    elapsedMs: clock,
    model: text,
    costUsd: z.union([z.number().nonnegative(), z.literal('unknown')]),
    events: z.array(text),
    diagnostics: z.array(text),
    outputHash: hash.nullable(),
    result: z.unknown(),
  })
  .refine((r) => r.finishedAt - r.startedAt === r.elapsedMs)
  .refine(
    (r) =>
      r.status !== 'completed' ||
      (r.events.length > 0 && r.outputHash !== null && r.result != null),
  );

function shape(raw: unknown): Receipt {
  const result = childReceipt.safeParse(raw);
  if (!result.success) throw new HarnessFailure('malformed_receipt', 'invalid child receipt');
  return result.data;
}

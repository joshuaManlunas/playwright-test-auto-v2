import { readFileSync } from 'node:fs';

export interface Expected {
  project: string;
  title: string;
  steps: string[];
  failure?: string;
}

export interface Runtime {
  bun: string;
  execPath: string;
}

export interface ExpectedIndex {
  list: Expected[];
  byKey: Map<string, Expected>;
  expectedPasses: number;
  expectedFailures: number;
  projects: Set<string>;
}

export interface AnnotationEntry {
  type: string;
  description?: string;
}

const ALLOWED_SPEC_FILES = new Map<string, string>([
  ['replay.spec.ts', 'replay.spec.ts'],
  ['tests/replay.spec.ts', 'replay.spec.ts'],
  ['pixels.spec.ts', 'pixels.spec.ts'],
  ['tests/pixels.spec.ts', 'pixels.spec.ts'],
]);

const FORBIDDEN_ANNOTATION_TYPES = new Set(['skip', 'fixme', 'fail']);
const CONTROL_CHAR_RE = /[\p{Cc}]/u;
const CANONICAL_INT_RE = /^\d+$/;

export function fail(message: string): never {
  throw new Error(message);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function makeKey(project: string, title: string): string {
  return JSON.stringify([project, title]);
}

export function labelKey(project: string, title: string): string {
  return `${project} :: ${title}`;
}

function isValidIdentifier(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.trim() === value &&
    !CONTROL_CHAR_RE.test(value)
  );
}

export function validateExpected(expected: Expected[]): ExpectedIndex {
  if (!Array.isArray(expected) || expected.length === 0) {
    fail('input: expected test list must be a non-empty array');
  }

  const byKey = new Map<string, Expected>();
  const projects = new Set<string>();
  let expectedPasses = 0;
  let expectedFailures = 0;

  for (let i = 0; i < expected.length; i++) {
    const entry = expected[i];
    if (!isRecord(entry)) {
      fail(`input: expected[${i}] must be an object`);
    }
    if (!isValidIdentifier(entry.project)) {
      fail(`input: expected[${i}].project must be a non-empty string without control characters`);
    }
    if (!isValidIdentifier(entry.title)) {
      fail(`input: expected[${i}].title must be a non-empty string without control characters`);
    }
    if (!Array.isArray(entry.steps)) {
      fail(`input: expected[${i}].steps must be an array`);
    }
    for (let s = 0; s < entry.steps.length; s++) {
      if (!isValidIdentifier(entry.steps[s])) {
        fail(
          `input: expected[${i}].steps[${s}] must be a non-empty string without control characters`,
        );
      }
    }
    if (entry.failure !== undefined) {
      if (!isValidIdentifier(entry.failure)) {
        fail(`input: expected[${i}].failure must be a non-empty string without control characters`);
      }
      if (entry.steps.length === 0) {
        fail(
          `input: expected fault ${labelKey(entry.project, entry.title)} must declare at least one step`,
        );
      }
      expectedFailures++;
    } else {
      expectedPasses++;
    }

    const key = makeKey(entry.project, entry.title);
    if (byKey.has(key)) {
      fail(`input: duplicate expected test ${labelKey(entry.project, entry.title)}`);
    }
    byKey.set(key, entry);
    projects.add(entry.project);
  }

  return { list: expected, byKey, expectedPasses, expectedFailures, projects };
}

export function validateRuntime(runtime: Runtime): Runtime {
  if (!isRecord(runtime)) {
    fail('input: runtime must be an object');
  }
  if (!isValidIdentifier(runtime.bun)) {
    fail('input: runtime.bun must be a non-empty string');
  }
  if (!isValidIdentifier(runtime.execPath)) {
    fail('input: runtime.execPath must be a non-empty string');
  }
  return runtime;
}

export function readNonEmptyFile(filePath: string, context: string): string {
  let content: string;
  try {
    content = readFileSync(filePath, 'utf8');
  } catch {
    fail(`${context}: report file could not be read`);
  }
  if (content.trim().length === 0) {
    fail(`${context}: report file is empty`);
  }
  return content;
}

export function parseStrictJson(text: string, context: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    fail(`${context}: invalid JSON`);
  }
  if (!isRecord(parsed)) {
    fail(`${context}: JSON root must be an object`);
  }
  return parsed;
}

export function readNonNegInt(value: unknown, context: string, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    fail(`${context}: ${field} must be a non-negative integer`);
  }
  return value;
}

export function parseAttrNonNegInt(value: unknown, context: string, field: string): number {
  if (typeof value !== 'string' || !CANONICAL_INT_RE.test(value)) {
    fail(`${context}: ${field} attribute must be a non-negative integer`);
  }
  const num = Number(value);
  if (!Number.isSafeInteger(num)) {
    fail(`${context}: ${field} attribute is out of range`);
  }
  return num;
}

export function normalizeSpecFile(raw: unknown, context: string): string {
  if (typeof raw !== 'string' || raw.length === 0) {
    fail(`${context}: missing spec file name`);
  }
  const normalized = raw.replaceAll('\\', '/');
  const canonical = ALLOWED_SPEC_FILES.get(normalized);
  if (!canonical) {
    fail(`${context}: unexpected spec file (only replay.spec.ts and pixels.spec.ts are allowed)`);
  }
  return canonical;
}

export function parseAnnotationArray(
  raw: unknown,
  context: string,
  label: string,
): AnnotationEntry[] {
  if (!Array.isArray(raw)) {
    fail(`${context}: annotations must be an array for ${label}`);
  }
  const out: AnnotationEntry[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.type !== 'string' || item.type.length === 0) {
      fail(`${context}: invalid annotation entry for ${label}`);
    }
    if (item.description !== undefined && typeof item.description !== 'string') {
      fail(`${context}: invalid annotation description type for ${label}`);
    }
    out.push({
      type: item.type,
      description: item.description,
    });
  }
  return out;
}

export function assertNoForbiddenAnnotations(
  annotations: AnnotationEntry[],
  context: string,
  label: string,
): void {
  for (const annotation of annotations) {
    if (FORBIDDEN_ANNOTATION_TYPES.has(annotation.type)) {
      fail(`${context}: forbidden "${annotation.type}" annotation on ${label}`);
    }
  }
}

function assertRuntimeValue(
  raw: string | undefined,
  expected: Runtime,
  context: string,
  label: string,
): void {
  if (typeof raw !== 'string' || raw.length === 0) {
    fail(`${context}: missing runtime annotation description for ${label}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    fail(`${context}: invalid runtime annotation JSON for ${label}`);
  }
  if (!isRecord(parsed)) {
    fail(`${context}: runtime annotation must be a JSON object for ${label}`);
  }
  const keys = Object.keys(parsed);
  if (keys.length !== 2 || !Object.hasOwn(parsed, 'bun') || !Object.hasOwn(parsed, 'execPath')) {
    fail(`${context}: runtime annotation must contain exact keys bun and execPath for ${label}`);
  }
  if (parsed.bun !== expected.bun) {
    fail(`${context}: runtime bun mismatch for ${label}`);
  }
  if (parsed.execPath !== expected.execPath) {
    fail(`${context}: runtime execPath mismatch for ${label}`);
  }
}

export function assertRuntimeAndFailureAnnotations(
  annotations: AnnotationEntry[],
  expected: Expected,
  runtime: Runtime,
  context: string,
  label: string,
): void {
  assertNoForbiddenAnnotations(annotations, context, label);

  const runtimes = annotations.filter((a) => a.type === 'runtime');
  if (runtimes.length !== 1) {
    fail(
      `${context}: expected exactly 1 runtime annotation for ${label} (found ${runtimes.length})`,
    );
  }
  assertRuntimeValue(runtimes[0]!.description, runtime, context, label);

  const failures = annotations.filter((a) => a.type === 'failure');
  if (expected.failure === undefined) {
    if (failures.length !== 0) {
      fail(
        `${context}: unexpected failure annotation on passing test ${label} (found ${failures.length})`,
      );
    }
  } else {
    if (failures.length !== 1) {
      fail(
        `${context}: expected exactly 1 failure annotation for ${label} (found ${failures.length})`,
      );
    }
    if (failures[0]!.description !== expected.failure) {
      fail(`${context}: failure annotation mismatch for ${label} (expected ${expected.failure})`);
    }
  }
}

function hasStepError(step: Record<string, unknown>): boolean {
  if (step.error !== undefined && step.error !== null) {
    return true;
  }
  if (Array.isArray(step.steps)) {
    for (const child of step.steps) {
      if (isRecord(child) && hasStepError(child)) {
        return true;
      }
    }
  }
  return false;
}

function expectedFailedStep(expected: Expected): string | undefined {
  const reason = expected.failure;
  if (reason === undefined) {
    return undefined;
  }
  let match: string | undefined;
  for (const step of expected.steps) {
    if (reason === step || reason.startsWith(`${step}:`)) {
      if (match === undefined || step.length > match.length) {
        match = step;
      }
    }
  }
  return match;
}

export function assertSteps(
  rawSteps: unknown,
  expected: Expected,
  context: string,
  label: string,
): void {
  if (!Array.isArray(rawSteps)) {
    fail(`${context}: steps must be an array for ${label}`);
  }
  const steps: Record<string, unknown>[] = [];
  for (let i = 0; i < rawSteps.length; i++) {
    const step = rawSteps[i];
    if (!isRecord(step) || typeof step.title !== 'string' || step.title.length === 0) {
      fail(`${context}: invalid step entry at index ${i} for ${label}`);
    }
    if (step.skipped === true) {
      fail(`${context}: skipped step "${step.title}" in ${label}`);
    }
    steps.push(step);
  }

  if (expected.failure === undefined) {
    if (steps.length !== expected.steps.length) {
      fail(
        `${context}: step count mismatch for ${label} (expected ${expected.steps.length}, found ${steps.length})`,
      );
    }
    for (let i = 0; i < expected.steps.length; i++) {
      if (steps[i]!.title !== expected.steps[i]) {
        fail(
          `${context}: step mismatch at index ${i} for ${label} (expected ${expected.steps[i]})`,
        );
      }
      if (hasStepError(steps[i]!)) {
        fail(`${context}: unexpected error in step ${expected.steps[i]} for ${label}`);
      }
    }
    return;
  }

  if (steps.length === 0 || steps.length > expected.steps.length) {
    fail(
      `${context}: fault step prefix length invalid for ${label} (expected 1..${expected.steps.length}, found ${steps.length})`,
    );
  }
  for (let i = 0; i < steps.length; i++) {
    if (steps[i]!.title !== expected.steps[i]) {
      fail(
        `${context}: fault step mismatch at index ${i} for ${label} (expected ${expected.steps[i]})`,
      );
    }
  }
  for (let i = 0; i < steps.length - 1; i++) {
    if (hasStepError(steps[i]!)) {
      fail(`${context}: earlier step ${expected.steps[i]} failed before last step in ${label}`);
    }
  }
  const lastStep = steps[steps.length - 1]!;
  if (!hasStepError(lastStep)) {
    fail(`${context}: last recorded step ${lastStep.title as string} is missing error in ${label}`);
  }
  const requiredStep = expectedFailedStep(expected);
  if (requiredStep !== undefined && lastStep.title !== requiredStep) {
    fail(
      `${context}: fault failed at wrong step for ${label} (expected ${requiredStep}, found ${lastStep.title as string})`,
    );
  }
}

export function assertExactKeys(
  seen: Set<string>,
  expectedIndex: ExpectedIndex,
  context: string,
): void {
  for (const entry of expectedIndex.list) {
    const key = makeKey(entry.project, entry.title);
    if (!seen.has(key)) {
      fail(`${context}: missing expected test ${labelKey(entry.project, entry.title)}`);
    }
  }
  if (seen.size !== expectedIndex.byKey.size) {
    fail(
      `${context}: test count mismatch (expected ${expectedIndex.byKey.size}, found ${seen.size})`,
    );
  }
}

export function assertFileMatchesJson(
  jsonFiles: Map<string, string>,
  key: string,
  actualFile: string,
  context: string,
  label: string,
): void {
  const expectedFile = jsonFiles.get(key);
  if (expectedFile !== undefined && expectedFile !== actualFile) {
    fail(
      `${context}: spec file mismatch vs JSON for ${label} (expected ${expectedFile}, found ${actualFile})`,
    );
  }
}

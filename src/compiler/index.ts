import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
} from 'node:fs';
import { join } from 'node:path';
import { Id, PolicySchema, type Compiled, type Policy } from '../../contracts/v2';
import { CompileError, fail, MAX_BYTES } from './errors';
import { parsePlan } from './plan';
import { parseScenario } from './scenario';
import { buildCases } from './validate';

export { CompileError } from './errors';
export { renderScenario } from './scenario';

const MAX_FILES = 200;
const KINDS = [
  { directory: 'scenarios', suffix: '.test.md' },
  { directory: 'plans', suffix: '.plan.json' },
] as const;

function collect<T>(errors: string[], work: () => T): T | undefined {
  try {
    return work();
  } catch (error) {
    if (!(error instanceof CompileError)) throw error;
    errors.push(...error.errors);
    return undefined;
  }
}

export function compilePair(id: string, markdown: string, json: string, policy: Policy): Compiled {
  return compile(id, markdown, json, policy);
}

function compile(
  id: string,
  markdown: string,
  json: string,
  policy: Policy,
  onId?: (name: string) => void,
): Compiled {
  if (!Id.safeParse(id).success) fail('scenarios', 1, 'invalid scenario id');
  const files = { scenario: `scenarios/${id}.test.md`, plan: `plans/${id}.plan.json` };
  const errors: string[] = [];
  const parsed = collect(errors, () => parseScenario(files.scenario, markdown));
  if (parsed) onId?.(parsed.scenario.id);
  const plan = collect(errors, () => parsePlan(files.plan, json));
  if (!parsed || !plan) throw new CompileError(errors);
  const { scenario, lines } = parsed;
  const cases = buildCases({
    id,
    files,
    json,
    scenario,
    lines,
    plan,
    policy: PolicySchema.parse(policy),
  });
  return { scenario, plan, cases };
}

/** Reads one regular, unlinked, bounded UTF-8 file. */
function readSafe(path: string, name: string): string {
  const before = lstatSync(path);
  if (!before.isFile() || before.nlink !== 1) fail(name, 1, 'links and non-files are not allowed');
  const descriptor = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stats = fstatSync(descriptor);
    if (!stats.isFile() || stats.ino !== before.ino) fail(name, 1, 'file changed while reading');
    const buffer = Buffer.alloc(MAX_BYTES + 1);
    let length = 0;
    let read: number;
    do {
      read = readSync(descriptor, buffer, length, buffer.length - length, null);
      length += read;
    } while (read > 0 && length < buffer.length);
    if (length > MAX_BYTES) fail(name, 1, `file exceeds ${MAX_BYTES} bytes`);
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, length));
    } catch {
      fail(name, 1, 'file is not valid UTF-8');
    }
  } finally {
    closeSync(descriptor);
  }
}

function readDirectory(
  root: string,
  { directory, suffix }: (typeof KINDS)[number],
  errors: string[],
  selected?: (id: string) => boolean,
): Map<string, string> {
  const files = new Map<string, string>();
  const path = join(root, directory);
  const stats = lstatSync(path, { throwIfNoEntry: false });
  if (!stats?.isDirectory()) {
    errors.push(`${directory}:1: must be a directory, not a link or file`);
    return files;
  }
  const names = readdirSync(path).filter((name) => name !== '.DS_Store' && name !== '.gitkeep');
  if (names.length > MAX_FILES) {
    errors.push(`${directory}:1: more than ${MAX_FILES} files`);
    return files;
  }
  for (const name of names.sort()) {
    const label = `${directory}/${name}`;
    const id = name.slice(0, -suffix.length);
    if (!name.endsWith(suffix) || !Id.safeParse(id).success) {
      errors.push(`${label}:1: unexpected file; names must be <id>${suffix}`);
      continue;
    }
    if (selected && !selected(id)) continue;
    const text = collect(errors, () => readSafe(join(path, name), label));
    // An unreadable file still counts as present, so its partner is not reported as an orphan.
    files.set(id, text ?? '');
  }
  return files;
}

export function compileSuite(
  root: string,
  policy: Policy,
  selected?: (id: string) => boolean,
): Compiled[] {
  const errors: string[] = [];
  const [scenarios, plans] = KINDS.map((kind) => readDirectory(root, kind, errors, selected)) as [
    Map<string, string>,
    Map<string, string>,
  ];
  for (const id of plans.keys()) {
    if (!scenarios.has(id)) errors.push(`plans/${id}.plan.json:1: orphan plan without a scenario`);
  }
  const compiled: Compiled[] = [];
  const owners = new Map<string, string>();
  for (const [id, markdown] of scenarios) {
    const file = `scenarios/${id}.test.md`;
    const json = plans.get(id);
    if (json === undefined) {
      errors.push(`${file}:1: scenario has no plan`);
      continue;
    }
    // Declared ids are compared across the suite even when the pair fails to compile.
    const result = collect(errors, () =>
      compile(id, markdown, json, policy, (declared) => {
        const owner = owners.get(declared);
        if (owner) errors.push(`${file}:2: duplicate scenario id '${declared}', also in ${owner}`);
        else owners.set(declared, file);
      }),
    );
    if (result) compiled.push(result);
  }
  if (!selected && !scenarios.size && !errors.length)
    errors.push('scenarios:1: no scenarios found');
  if (errors.length) throw new CompileError(errors);
  return compiled;
}

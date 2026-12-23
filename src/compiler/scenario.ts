import { isDeepStrictEqual } from 'node:util';
import { CORE_SCHEMA, load, parseEvents, YAMLException } from 'js-yaml';
import { Marked, type Token, type Tokens } from 'marked';
import { HeaderSchema, Id, ScenarioSchema, safeKey, type Scenario } from '../../contracts/v2';
import { checkSize, CompileError, fail } from './errors';

const SECTIONS = ['Steps', 'Cases', 'Checks'] as const;
const CHECK_COLUMNS = ['id', 'after', 'when', 'check', 'target', 'expected'];
const RESERVED = ['row', 'outcome', 'message'];
const markdownLexer = new Marked({ gfm: true });

export interface ScenarioLines {
  steps: number[];
  rows: number[];
  checks: number[];
}

export interface ParsedScenario {
  scenario: Scenario;
  lines: ScenarioLines;
}

const count = (text: string) => text.split('\n').length - 1;

function parseHeader(file: string, source: string): Record<string, unknown> {
  let value: unknown;
  try {
    // Reject everything that lets the text differ from the value it builds.
    for (const event of parseEvents(source, { maxDepth: 4 })) {
      if (event.type === 5) fail(file, 1, 'YAML aliases are not allowed');
      if ('anchorStart' in event && event.anchorStart >= 0)
        fail(file, 2 + count(source.slice(0, event.anchorStart)), 'YAML anchors are not allowed');
      if ('tagStart' in event && event.tagStart >= 0)
        fail(file, 2 + count(source.slice(0, event.tagStart)), 'YAML tags are not allowed');
    }
    value = load(source, { schema: CORE_SCHEMA, maxDepth: 4 });
  } catch (error) {
    if (error instanceof CompileError) throw error;
    if (error instanceof YAMLException)
      fail(file, 2 + (error.mark?.line ?? 0), `invalid YAML: ${error.reason}`);
    throw error;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    fail(file, 2, 'front matter must be a mapping');
  const header = value as Record<string, unknown>;
  for (const object of [header, header.inputs]) {
    if (typeof object === 'object' && object !== null && !Object.keys(object).every(safeKey))
      fail(file, 2, 'unsafe key in front matter');
  }
  return header;
}

/** Splits one source row the way GFM does, without padding or truncating. */
function cells(file: string, line: number, source: string): string[] {
  const row = source.trim();
  const pipes: number[] = [];
  let backslashes = 0;
  for (let index = 0; index < row.length; index++) {
    if (row[index] === '|' && backslashes % 2 === 0) pipes.push(index);
    backslashes = row[index] === '\\' ? backslashes + 1 : 0;
  }
  if (pipes[0] !== 0 || pipes.length < 2 || pipes.at(-1) !== row.length - 1)
    fail(file, line, 'table rows must start and end with |');
  return pipes.slice(1).map((end, i) =>
    row
      .slice(pipes[i]! + 1, end)
      .trim()
      .replaceAll('\\|', '|'),
  );
}

function table(file: string, line: number, raw: string) {
  const [head, , ...body] = raw.trimEnd().split('\n');
  const columns = cells(file, line, head!);
  if (new Set(columns).size !== columns.length) fail(file, line, 'duplicate table column');
  if (!columns.every(safeKey)) fail(file, line, 'unsafe table column');
  const rows = body.map((source, index) => {
    const at = line + 2 + index;
    const values = cells(file, at, source);
    if (values.length !== columns.length)
      fail(file, at, `expected ${columns.length} cells, found ${values.length}`);
    return Object.fromEntries(columns.map((column, i) => [column, values[i]!]));
  });
  return { columns, rows, lines: rows.map((_, index) => line + 2 + index) };
}

function unique(file: string, kind: string, ids: string[], lines: number[]): void {
  const seen = new Set<string>();
  ids.forEach((id, index) => {
    if (seen.has(id)) fail(file, lines[index]!, `duplicate ${kind} id '${id}'`);
    seen.add(id);
  });
}

export function parseScenario(file: string, markdown: string): ParsedScenario {
  checkSize(file, markdown);
  const source = markdown.replace(/\r\n/g, '\n');
  if (/[^\P{Cc}\n\t]/u.test(source)) fail(file, 1, 'control characters are not allowed');
  const match = /^---\n([\s\S]*?)\n---\n/.exec(source);
  if (!match) fail(file, 1, 'missing front matter');
  const header = parseHeader(file, match[1]!);

  const body = source.slice(match[0].length);
  const firstLine = 1 + count(match[0]);
  const tokens = markdownLexer.lexer(body);
  markdownLexer.walkTokens(tokens, (token) => {
    if (token.type === 'html') fail(file, firstLine, 'raw HTML is not allowed');
  });
  let offset = 0;
  const blocks: { token: Token; line: number }[] = [];
  for (const token of tokens) {
    const start = body.indexOf(token.raw, offset);
    if (start < 0) fail(file, firstLine + count(body.slice(0, offset)), 'unsupported Markdown');
    offset = start + token.raw.length;
    if (token.type !== 'space')
      blocks.push({ token, line: firstLine + count(body.slice(0, start)) });
  }

  const expected = ['heading', ...SECTIONS.flatMap((_, i) => ['heading', i ? 'table' : 'list'])];
  expected.forEach((type, index) => {
    const block = blocks[index];
    const line = block?.line ?? firstLine;
    const want =
      index === 0
        ? 'one # title'
        : index % 2
          ? `## ${SECTIONS[(index - 1) / 2]}`
          : `a ${type} under ## ${SECTIONS[index / 2 - 1]}`;
    if (block?.token.type !== type) fail(file, line, `expected ${want}`);
    if (type === 'heading') {
      const raw = block.token.raw.trimEnd();
      const ok = index === 0 ? /^# \S/.test(raw) : raw === want;
      if (!ok) fail(file, line, `expected ${want}`);
    }
  });
  const extra = blocks[expected.length];
  if (extra) fail(file, extra.line, 'unexpected content or duplicate section');

  const title = blocks[0]!.token.raw.trimEnd().slice(2).trim();
  const list = blocks[2]!;
  if (!(list.token as Tokens.List).ordered) fail(file, list.line, 'Steps must be an ordered list');
  const stepLines: number[] = [];
  const steps = list.token.raw
    .trimEnd()
    .split('\n')
    .map((text, index) => {
      const line = list.line + index;
      const step = /^(\d+)\. `([^`]+)` (.+)$/.exec(text);
      if (!step || Number(step[1]) !== index + 1)
        fail(file, line, `expected '${index + 1}. \`id\` text'`);
      stepLines.push(line);
      return { id: step[2]!, text: step[3]!.trim() };
    });

  const cases = table(file, blocks[4]!.line, blocks[4]!.token.raw);
  const checks = table(file, blocks[6]!.line, blocks[6]!.token.raw);
  if (!isDeepStrictEqual(checks.columns, CHECK_COLUMNS))
    fail(file, blocks[6]!.line, `Checks columns must be ${CHECK_COLUMNS.join(', ')}`);

  const lines: ScenarioLines = { steps: stepLines, rows: cases.lines, checks: checks.lines };
  const parsedHeader = HeaderSchema.safeParse(header);
  if (!parsedHeader.success)
    throw new CompileError(
      parsedHeader.error.issues.map(
        (issue) => `${file}:2: ${issue.path.join('.') || 'front matter'}: ${issue.message}`,
      ),
    );
  const result = ScenarioSchema.safeParse({
    ...header,
    title,
    steps,
    rows: cases.rows,
    checks: checks.rows,
  });
  if (!result.success)
    throw new CompileError(
      result.error.issues.map((issue) => {
        const [section, index] = issue.path;
        const known = section === 'steps' || section === 'rows' || section === 'checks';
        const line = known && typeof index === 'number' ? lines[section][index]! : firstLine;
        return `${file}:${line}: ${issue.path.join('.')}: ${issue.message}`;
      }),
    );
  const scenario = result.data;

  const inputs = Object.keys(scenario.inputs);
  if (inputs.some((input) => RESERVED.includes(input)))
    fail(file, 2, `inputs cannot be named ${RESERVED.join(', ')}`);
  if (new Set(scenario.tags).size !== scenario.tags.length) fail(file, 2, 'duplicate tag');
  const required = ['row', ...inputs, 'outcome'];
  const missing = required.filter((column) => !cases.columns.includes(column));
  if (missing.length) fail(file, blocks[4]!.line, `missing Cases column: ${missing.join(', ')}`);
  const unknown = cases.columns.filter((c) => !required.includes(c) && c !== 'message');
  if (unknown.length) fail(file, blocks[4]!.line, `undeclared Cases column: ${unknown.join(', ')}`);
  scenario.rows.forEach((row, index) => {
    for (const column of ['row', 'outcome']) {
      if (!Id.safeParse(row[column]).success)
        fail(file, cases.lines[index]!, `invalid ${column} id`);
    }
    if (row.outcome === 'all') fail(file, cases.lines[index]!, "outcome 'all' is reserved");
  });
  unique(
    file,
    'step',
    scenario.steps.map((s) => s.id),
    stepLines,
  );
  unique(
    file,
    'row',
    scenario.rows.map((r) => r.row!),
    cases.lines,
  );
  unique(
    file,
    'check',
    scenario.checks.map((c) => c.id),
    checks.lines,
  );
  return { scenario, lines };
}

const yaml = (value: string) =>
  /^(true|false|null)$/i.test(value) ? JSON.stringify(value) : value;

const tableRow = (values: string[]) =>
  `| ${values.map((value) => value.replaceAll('|', '\\|')).join(' | ')} |`;

const markdownTable = (columns: string[], rows: Record<string, string>[]) => [
  tableRow(columns),
  `|${'---|'.repeat(columns.length)}`,
  ...rows.map((row) => tableRow(columns.map((column) => row[column] ?? ''))),
];

/** Canonical Markdown. Throws unless parsing the output yields exactly the given scenario. */
export function renderScenario(input: Scenario): string {
  const scenario = ScenarioSchema.parse(input);
  const inputs = Object.entries(scenario.inputs);
  const present = new Set(scenario.rows.flatMap((row) => Object.keys(row)));
  const columns = [
    'row',
    ...inputs.map(([name]) => name),
    'outcome',
    ...(present.has('message') ? ['message'] : []),
  ];
  for (const column of present) if (!columns.includes(column)) columns.push(column);
  const markdown = [
    '---',
    'schema: 2',
    `id: ${yaml(scenario.id)}`,
    `requirement: ${scenario.requirement}`,
    `app: ${yaml(scenario.app)}`,
    `fixture: ${yaml(scenario.fixture)}`,
    ...(inputs.length
      ? ['inputs:', ...inputs.map(([name, kind]) => `  ${yaml(name)}: ${kind}`)]
      : ['inputs: {}']),
    `tags: [${scenario.tags.map(yaml).join(', ')}]`,
    '---',
    '',
    `# ${scenario.title}`,
    '',
    '## Steps',
    '',
    ...scenario.steps.map((step, i) => `${i + 1}. \`${step.id}\` ${step.text}`),
    '',
    '## Cases',
    '',
    ...markdownTable(columns, scenario.rows),
    '',
    '## Checks',
    '',
    ...markdownTable(CHECK_COLUMNS, scenario.checks),
    '',
  ].join('\n');
  if (!isDeepStrictEqual(parseScenario('rendered.test.md', markdown).scenario, scenario))
    throw new CompileError(['rendered.test.md:1: scenario cannot be represented in Markdown']);
  return markdown;
}

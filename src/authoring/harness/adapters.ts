import { HarnessFailure, type Harness, type Profile } from './types';

export interface AdapterInput {
  executable: string;
  prompt: string;
  schema: string;
  /** Present for coordinator mode; absent for data-only calls and children. */
  launchers?: readonly string[];
  profile: Profile;
}

export interface Invocation {
  argv: string[];
  stdin?: string;
  /** Files the job directory needs before launch. */
  files: Record<string, string>;
  /** File the CLI must create; read after exit. */
  resultFile?: string;
}

export interface Completion {
  value: unknown;
  model: string;
  costUsd: number | 'unknown';
  events: string[];
}

export function buildInvocation(harness: Harness, input: AdapterInput): Invocation {
  const { executable, prompt, schema, launchers } = input;
  switch (harness) {
    case 'codex':
      return {
        argv: [
          executable,
          'exec',
          '--ignore-user-config',
          '--no-subagents',
          '--sandbox',
          ...(launchers
            ? ['workspace-write', '-c', 'sandbox_workspace_write.network_access=true']
            : ['read-only']),
          '--skip-git-repo-check',
          '--ephemeral',
          '--json',
          '--output-schema',
          'schema.json',
          '-o',
          'final.json',
          '-',
        ],
        stdin: prompt,
        files: { 'schema.json': schema },
        resultFile: 'final.json',
      };
    case 'claude':
      return {
        argv: [
          executable,
          '-p',
          '--permission-mode',
          'dontAsk',
          '--disable-slash-commands',
          '--tools',
          launchers ? 'Bash' : '',
          ...(launchers ? ['--allowedTools', ...launchers.map((path) => `Bash(${path})`)] : []),
          '--no-session-persistence',
          '--strict-mcp-config',
          '--setting-sources',
          'project',
          '--no-chrome',
          '--output-format',
          'json',
          '--json-schema',
          schema,
        ],
        stdin: prompt,
        files: {},
      };
    case 'agy': {
      let permissions: string[] = [];
      if (launchers) {
        if (!input.profile.coordinatorPermissionArgs) {
          throw new HarnessFailure(
            'unsupported_direction',
            'agy coordinator needs qualified command(...) permission arguments',
          );
        }
        permissions = input.profile.coordinatorPermissionArgs(launchers);
      }
      // `--mode plan` is omitted: it has no effect together with --disable-slash-commands.
      return {
        argv: [
          executable,
          '--no-server',
          '--sandbox',
          '--disable-slash-commands',
          ...permissions,
          '--print-timeout',
          '90s',
          '--output-format',
          'json',
          '--json-schema',
          'schema.json',
          '-p',
          prompt,
        ],
        files: { 'schema.json': schema },
      };
    }
  }
}

type Json = Record<string, unknown>;

function parseObject(text: string, what: string): Json {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new HarnessFailure('malformed_output', `${what} is not JSON`);
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new HarnessFailure('malformed_output', `${what} is not an object`);
  }
  return value as Json;
}

const nonEmpty = (value: unknown) =>
  Array.isArray(value) ? value.length > 0 : value !== undefined && value !== null;

const model = (value: unknown) => (typeof value === 'string' ? value : 'unknown');

/** Checks each CLI's completion evidence. Exit status is checked by the caller. */
export function parseCompletion(
  harness: Harness,
  stdout: string,
  stderr: string,
  resultFile: string | undefined,
  launchers: readonly string[] = [],
): Completion {
  if (/\bwarn(?:ing)?\b/i.test(stderr))
    throw new HarnessFailure('safety_warning', 'unexpected CLI warning');
  if (harness === 'codex') {
    const events = stdout
      .split('\n')
      .filter((line) => line.trim())
      .map((line) => parseObject(line, 'codex event'));
    const types = events.map((event) => String(event.type));
    const items = events.map((event) => (event.item as Json | undefined)?.type);
    for (const event of events) {
      const item = event.item as Json | undefined;
      if (
        event.type === 'warning' ||
        nonEmpty(event.warnings) ||
        (item &&
          !['agent_message', 'reasoning'].includes(String(item.type)) &&
          !(
            item.type === 'command_execution' &&
            typeof item.command === 'string' &&
            launchers.includes(item.command)
          ))
      ) {
        throw new HarnessFailure('safety_warning', 'unexpected codex action or warning');
      }
    }
    if (
      types.filter((type) => type === 'turn.completed').length > 1 ||
      types.includes('turn.failed') ||
      types.includes('error') ||
      items.includes('error')
    ) {
      throw new HarnessFailure('safety_warning', 'codex reported a failed turn or error event');
    }
    if (types.at(-1) !== 'turn.completed') {
      throw new HarnessFailure('malformed_output', 'codex did not complete the turn');
    }
    if (resultFile === undefined) {
      throw new HarnessFailure('malformed_output', 'codex wrote no final.json');
    }
    return {
      value: parseObject(resultFile, 'final.json'),
      model: 'unknown',
      costUsd: 'unknown',
      events: types,
    };
  }

  const envelope = parseObject(stdout, `${harness} envelope`);
  if (nonEmpty(envelope.warnings) || nonEmpty(envelope.tool_use) || nonEmpty(envelope.tool_calls)) {
    throw new HarnessFailure('safety_warning', 'unexpected CLI action or warning');
  }
  if (harness === 'claude') {
    if (nonEmpty(envelope.permission_denials)) {
      throw new HarnessFailure('denied', 'claude reported a denied tool call');
    }
    if (
      envelope.type !== 'result' ||
      envelope.subtype !== 'success' ||
      envelope.is_error !== false
    ) {
      throw new HarnessFailure('malformed_output', 'claude result is not a success');
    }
  } else {
    if (nonEmpty(envelope.denials) || nonEmpty(envelope.permission_denials)) {
      throw new HarnessFailure('denied', 'agy reported a denial');
    }
    if (envelope.status !== 'SUCCESS') {
      throw new HarnessFailure('malformed_output', 'agy status is not SUCCESS');
    }
  }
  if (envelope.structured_output === undefined || envelope.structured_output === null) {
    throw new HarnessFailure('malformed_output', 'no structured_output');
  }
  const cost = envelope.total_cost_usd;
  return {
    value: envelope.structured_output,
    model: model(envelope.model),
    costUsd: typeof cost === 'number' && cost >= 0 ? cost : 'unknown',
    events: [harness === 'claude' ? 'result:success' : 'status:SUCCESS'],
  };
}

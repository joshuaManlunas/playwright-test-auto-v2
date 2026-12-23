import { PlanSchema, safeKey, type Plan } from '../../contracts/v2';
import { checkSize, CompileError, fail } from './errors';

/** JSON.parse keeps the last duplicate key, so scan the (already valid) text for them. */
function checkKeys(file: string, json: string): void {
  const tokens = /"(?:[^"\\]|\\.)*"|[{}[\]:,]|\n|[^\s{}[\]:,"]+/g;
  const stack: Set<string>[] = [];
  let line = 1;
  let pending: string | undefined;
  for (const [token] of json.matchAll(tokens)) {
    if (token === '\n') {
      line++;
      continue;
    }
    if (token === ':' && pending !== undefined) {
      const key = JSON.parse(pending) as string;
      const keys = stack.at(-1)!;
      if (keys.has(key)) fail(file, line, `duplicate JSON key '${key}'`);
      if (!safeKey(key)) fail(file, line, `unsafe JSON key '${key}'`);
      keys.add(key);
    }
    if (token === '{') stack.push(new Set());
    if (token === '}') stack.pop();
    pending = token.startsWith('"') ? token : undefined;
  }
}

/** Line of the first `"name"` property or id in the plan source. */
export function planLine(json: string, pattern: string): number {
  const index = json.indexOf(pattern);
  return index < 0 ? 1 : json.slice(0, index).split('\n').length;
}

export function parsePlan(file: string, json: string): Plan {
  checkSize(file, json);
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    fail(file, 1, 'invalid JSON');
  }
  checkKeys(file, json);
  const result = PlanSchema.safeParse(value);
  if (!result.success)
    throw new CompileError(
      result.error.issues.map((issue) => {
        const names = issue.path.filter((part) => typeof part === 'string');
        const line = planLine(json, `"${String(names.at(-1))}"`);
        return `${file}:${line}: ${issue.path.join('.') || 'plan'}: ${issue.message}`;
      }),
    );
  return result.data;
}

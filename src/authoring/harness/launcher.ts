import { chmod, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HarnessFailure, type Harness } from './types';

/** Set in every child environment, so a launcher run from inside a child is refused. */
export const CHILD_MARKER = 'HARNESS_CHILD';

// Constant source, run by a separate Bun process. The one-time reference comes from the wrapper.
const CLIENT = `const [socket, reference] = process.argv.slice(2);
const response = await fetch('http://supervisor/launch', {
  unix: socket,
  method: 'POST',
  body: JSON.stringify({ reference, child: process.env.${CHILD_MARKER} !== undefined }),
});
process.stdout.write(await response.text());
process.exitCode = response.ok ? 0 : 1;
`;

// Single-quoted shell words cannot expand. Refuse the one character that would end them.
function word(value: string): string {
  if (value.includes("'")) {
    throw new HarnessFailure('invalid_request', 'launcher paths must not contain quotes');
  }
  return `'${value}'`;
}

/**
 * Writes one no-argument launcher per peer into a read-only directory outside the agent
 * workspace. It leaves the workspace before starting Bun, so no bunfig or .env there applies.
 */
export async function writeLaunchers(
  directory: string,
  socket: string,
  references: ReadonlyMap<Harness, string>,
): Promise<Map<Harness, string>> {
  const client = join(directory, 'client.js');
  await writeFile(client, CLIENT, { mode: 0o400, flag: 'wx' });
  const paths = new Map<Harness, string>();
  for (const [harness, reference] of references) {
    const path = join(directory, `call-${harness}`);
    if (/[\s()*]/.test(path)) {
      throw new HarnessFailure('invalid_request', 'launcher path is not a plain command');
    }
    const script = [
      '#!/bin/sh',
      '[ "$#" -eq 0 ] || exit 64',
      `cd ${word(directory)} || exit 70`,
      `exec ${word(process.execPath)} --no-env-file --no-install --no-macros --no-addons --disallow-code-generation-from-strings=strict ${word(client)} ${word(socket)} ${word(reference)}`,
      '',
    ].join('\n');
    await writeFile(path, script, { mode: 0o500, flag: 'wx' });
    paths.set(harness, path);
  }
  await chmod(directory, 0o500);
  return paths;
}

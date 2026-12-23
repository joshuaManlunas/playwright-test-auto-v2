import { createHash, randomUUID } from 'node:crypto';
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

export function digest(value: string | Uint8Array) {
  return createHash('sha256').update(value).digest('hex');
}
export function hashFile(path: string): string {
  if (!lstatSync(path).isFile()) throw new Error(`Expected a regular file: ${path}`);
  return digest(readFileSync(path));
}
export function readText(path: string, limit = 1024 * 1024): string {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > limit || stat.nlink !== 1)
    throw new Error(`Invalid or oversized data file: ${path}`);
  return new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path));
}
export function readJson(path: string): unknown {
  return JSON.parse(readText(path));
}
export const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
// Canonical objects make semantic comparisons independent of field order.
// Source files themselves are always bound by their exact bytes.
export function hashData(value: unknown) {
  return digest(
    JSON.stringify(value, (_key, entry: unknown) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry;
      return Object.fromEntries(
        Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      );
    }),
  );
}

export function save(path: string, data: string, replace = false) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = replace ? path + '.' + randomUUID() : path;
  writeFileSync(tmp, data, { flag: 'wx', mode: 0o600 });
  if (replace) renameSync(tmp, path);
}
export function saveJson(path: string, value: unknown, replace = false) {
  save(path, json(value), replace);
}

export function artifactHashes(root: string, dir = ''): Record<string, string> {
  const result: Record<string, string> = {};
  for (const item of readdirSync(join(root, dir), { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const file = join(dir, item.name);
    if (item.isDirectory()) Object.assign(result, artifactHashes(root, file));
    else result[file] = hashFile(join(root, file));
  }
  return result;
}

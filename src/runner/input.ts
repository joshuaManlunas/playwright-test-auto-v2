import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { digest } from '../files';
import { assertBun } from '../platform';
import type { Input } from './inventory';

// The controller creates a private, read-only inventory once. Discovery and workers
// read those exact bytes. No source path or import comes from a scenario.
const path = process.env.PILOT_INVENTORY;
if (!path) throw new Error('Use ./bin/runner replay');
const bytes = readFileSync(path);
if (digest(bytes) !== process.env.PILOT_DIGEST)
  throw new Error('Inventory changed after validation');
export const input: Input = JSON.parse(bytes.toString('utf8'));
assertBun(input.runtime);
export const runDir = dirname(path);

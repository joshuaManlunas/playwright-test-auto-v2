import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// The local portal emits one fresh identifier per fixture. Scan actual export bytes
// and unpacked HTML report entries. This guard is specific to the synthetic pilot.
const marker =
  /prefilled(?:-synthetic|@example\.test)|(?:absent|member|synthetic|wrong)-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}/i;

export function assertRedacted(bytes: Uint8Array) {
  if (marker.test(Buffer.from(bytes).toString('latin1'))) {
    throw new Error('Synthetic fixture value in exported evidence');
  }
}

export function checkExports(directory: string) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) checkExports(path);
    else if (entry.isFile()) assertRedacted(readFileSync(path));
    else throw new Error('Expected regular evidence files');
  }
}

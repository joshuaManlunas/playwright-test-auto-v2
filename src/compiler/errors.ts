/** Every diagnostic found, as `file:line: message`. Never contains row values or source snippets. */
export class CompileError extends Error {
  constructor(readonly errors: string[]) {
    super(errors.join('\n'));
    this.name = 'CompileError';
  }
}

export const MAX_BYTES = 64 * 1024;

export function fail(file: string, line: number, message: string): never {
  throw new CompileError([`${file}:${line}: ${message}`]);
}

export function checkSize(file: string, text: string): void {
  if (Buffer.byteLength(text) > MAX_BYTES) fail(file, 1, `file exceeds ${MAX_BYTES} bytes`);
}

export const faults = [
  'rerender',
  'duplicate-button',
  'missing-button',
  'wrong-heading',
  'hidden-avatar',
  'wrong-field-message',
  'ambiguous-main',
  'absent-indicator',
  'stuck-indicator',
  'reversed-sidebar',
  'pixel-drift',
  'wrong-document',
  'missing-viewer',
  'changed-opener',
  'wrong-tab',
  'wrong-row',
  'console-error',
  'page-error',
  'reset-failed',
  'cleanup-failed',
] as const;

export type Fault = (typeof faults)[number];

export const variants: readonly string[] = [
  'good',
  'renamed',
  ...faults,
  ...faults.map((fault) => `renamed+${fault}`),
];

export interface Variant {
  renamed: boolean;
  fault: Fault | undefined;
}

/** `good`, `renamed`, a fault name, or `renamed+<fault>`. */
export function parseVariant(name: string): Variant {
  if (!variants.includes(name)) throw new Error(`Unknown fixture variant: ${name}`);
  const renamed = name === 'renamed' || name.startsWith('renamed+');
  const fault = faults.find((candidate) => candidate === name.replace('renamed+', ''));
  return { renamed, fault };
}

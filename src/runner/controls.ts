import type { Input } from './inventory';

type Control = [string, string, string];
const login = 'auth-login/valid';
const preview = 'document-preview/first-document';
const pending = 'auth-pending/member';
// Independently labelled fixture defects. An unrelated test failure is never a detection.
export const controls: Control[] = [
  [login, 'wrong-heading', 'check:greeting:wrong-text'],
  [login, 'duplicate-button', 'action:submit:duplicate-control'],
  [login, 'hidden-avatar', 'check:identity:invisible'],
  [login, 'ambiguous-main', 'check:greeting:duplicate-scope'],
  ['auth-login/empty-email', 'wrong-field-message', 'check:validation:wrong-text'],
  ['auth-login/empty-password', 'wrong-field-message', 'check:validation:wrong-text'],
  [pending, 'absent-indicator', 'action:submit:indicator-missing'],
  [pending, 'stuck-indicator', 'action:submit:indicator-stuck'],
  ['dashboard-layout/desktop', 'reversed-sidebar', 'check:layout:wrong-layout'],
  ['dashboard-pixels/desktop', 'pixel-drift', 'check:pixels:screenshot-mismatch'],
  [preview, 'wrong-document', 'check:document:wrong-path'],
  [preview, 'missing-viewer', 'check:viewer:missing-control'],
  [preview, 'changed-opener', 'action:preview:opener-changed'],
  [preview, 'wrong-tab', 'check:document:wrong-path'],
  [preview, 'wrong-row', 'check:first:wrong-row'],
  [login, 'console-error', 'action:open:console-error'],
  [login, 'page-error', 'action:open:page-error'],
];

export function negativeInventory(input: Input) {
  const failures: Record<string, string> = {};
  const entries = input.entries.flatMap(({ item, variant }) => {
    const changed = variant === 'renamed';
    const cases = controls.filter(([id]) => item.id === id);
    if (item.id === login)
      cases.push([login, changed ? 'good' : 'renamed', 'action:submit:missing-control']);
    return cases.map(([, fault, failure]) => {
      const title = item.id + '@' + fault;
      failures[title] = failure;
      return {
        item,
        title,
        variant: changed && fault !== 'good' ? 'renamed+' + fault : fault,
        consoleErrors: fault.endsWith('-error'),
      };
    });
  });
  if (!entries.length) throw new Error('No labelled controls for this selection');
  return { input: { ...input, entries }, failures };
}

import type { Variant } from './variants';

// No external assets and no animation: screenshots of these pages must be reproducible.
const style = `
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  [hidden] { display: none !important; }
  body { margin: 0; width: 1280px; font: 16px/24px Arial, Helvetica, sans-serif; color: #17202a; background: #f4f6f8; }
  h1 { font-size: 28px; line-height: 36px; margin: 0 0 24px; }
  h2 { font-size: 18px; margin: 0 0 8px; }
  .panel { width: 400px; margin: 96px auto; padding: 32px; background: #fff; }
  label { display: block; margin: 0 0 4px; }
  input { display: block; width: 100%; height: 40px; margin: 0 0 16px; padding: 8px; font: inherit; }
  button { height: 40px; padding: 0 24px; margin-right: 8px; font: inherit; }
  [role="alert"] { min-height: 24px; margin-top: 16px; color: #a4161a; }
  [role="progressbar"] { position: fixed; right: 16px; bottom: 16px; padding: 8px 16px; color: #fff; background: #334e68; }
  nav { display: flex; align-items: center; justify-content: space-between; height: 64px; padding: 0 24px; color: #fff; background: #102a43; }
  nav.drift { background: #c2410c; }
  .shell { display: flex; height: 656px; }
  .shell.reversed { flex-direction: row-reverse; }
  aside { width: 240px; padding: 24px; background: #d9e2ec; }
  main { flex: 1; padding: 32px; }
  .cards { display: flex; gap: 24px; }
  article { width: 280px; height: 144px; padding: 24px; background: #fff; }
  .extra { position: fixed; left: 300px; bottom: 16px; padding: 8px; background: #fff; }
  table { border-collapse: collapse; margin: 32px; background: #fff; }
  caption { text-align: left; font-size: 28px; padding: 0 0 16px; }
  th, td { padding: 12px 24px; border: 1px solid #bcccdc; text-align: left; }
`;

function page({ fault }: Variant, title: string, body: string): string {
  const diagnostics =
    fault === 'console-error'
      ? `<script>console.error('Synthetic console error');</script>`
      : fault === 'page-error'
        ? `<script>throw new Error('Synthetic page error');</script>`
        : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${title}</title>
<link rel="icon" href="data:,">
<style>${style}</style>
</head>
<body>
${body}
${diagnostics}
</body>
</html>`;
}

const loginScript = (rerender: boolean, stuck: boolean) => `<script>
  const form = document.getElementById('login-form');
  const notice = document.querySelector('[role="alert"]');
  const progress = document.querySelector('[role="progressbar"]');
  function replaceControls() {
    const focused = document.activeElement;
    for (const control of form.querySelectorAll('input, button')) {
      const copy = control.cloneNode(true);
      if (control instanceof HTMLInputElement) copy.value = control.value;
      control.replaceWith(copy);
      if (control === focused) copy.focus();
    }
  }
  ${rerender ? `form.addEventListener('input', () => queueMicrotask(replaceControls));` : ''}
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const credentials = {
      email: form.elements.namedItem('email').value,
      password: form.elements.namedItem('password').value,
    };
    ${rerender ? 'replaceControls();' : ''}
    notice.textContent = '';
    if (progress) progress.hidden = false;
    try {
      const response = await fetch('/api/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(credentials),
      });
      const result = await response.json();
      if (result.redirect) location.assign(result.redirect);
      else notice.textContent = result.message;
    } catch {
      notice.textContent = 'Sign in failed';
    } finally {
      if (progress && !${stuck}) progress.hidden = true;
    }
  });
</script>`;

const indicator = (hidden: boolean) =>
  `<div role="progressbar" aria-label="Signing in"${hidden ? ' hidden' : ''}>Signing in…</div>`;

export function loginPage(variant: Variant): string {
  const { renamed, fault } = variant;
  const button =
    fault === 'missing-button'
      ? ''
      : `<button type="submit">${renamed ? 'Log in' : 'Sign In'}</button>`;
  return page(
    variant,
    'Sign In — Synthetic Portal',
    `<div class="panel">
<h1>Synthetic Portal</h1>
<form id="login-form" method="post" action="/api/login" novalidate>
<label for="email">Email address</label>
<input id="email" name="email" type="email" autocomplete="off" value="prefilled@example.test">
<label for="password">Password</label>
<input id="password" name="password" type="password" autocomplete="off" value="prefilled-synthetic">
${button}${fault === 'duplicate-button' ? button : ''}
</form>
<div role="alert"></div>
</div>
${fault === 'absent-indicator' ? '' : indicator(true)}
${loginScript(fault === 'rerender', fault === 'stuck-indicator')}`,
  );
}

export function dashboardPage(variant: Variant, signedIn: boolean): string {
  const { fault } = variant;
  const wrongHeading = fault === 'wrong-heading';
  return page(
    variant,
    'Dashboard — Synthetic Portal',
    `<nav aria-label="Primary"${fault === 'pixel-drift' ? ' class="drift"' : ''}>
<span>Synthetic Portal</span>
<svg role="img" aria-label="User avatar" width="40" height="40" viewBox="0 0 40 40"${
      fault === 'hidden-avatar' ? ' style="visibility: hidden"' : ''
    }><circle cx="20" cy="20" r="20" fill="#f0b429"/><circle cx="20" cy="15" r="7" fill="#102a43"/><path d="M7 34a13 11 0 0 1 26 0z" fill="#102a43"/></svg>
</nav>
<div class="shell${fault === 'reversed-sidebar' ? ' reversed' : ''}">
<aside aria-label="Sidebar">
<p>Overview</p>
<p>Reports</p>
${wrongHeading ? '<section aria-label="Help"><h2>Welcome back</h2><p>Need help signing in?</p></section>' : ''}
</aside>
<main>
<h1>${wrongHeading ? 'Access denied' : 'Welcome back'}</h1>
<div class="cards">
<article><p>Open tasks</p><p>12</p></article>
<article><p>Messages</p><p>3</p></article>
<article><p>Documents</p><p>2</p></article>
</div>
</main>
</div>
${fault === 'ambiguous-main' ? '<main class="extra">Secondary content</main>' : ''}
${fault === 'stuck-indicator' && signedIn ? indicator(false) : ''}`,
  );
}

export function documentsPage(variant: Variant): string {
  const { fault } = variant;
  const ids = fault === 'wrong-row' ? ['DOC-002', 'DOC-001'] : ['DOC-001', 'DOC-002'];
  const href =
    fault === 'wrong-document'
      ? '/documents/002'
      : fault === 'wrong-tab'
        ? '/other'
        : '/documents/001';
  const titles: Record<string, string> = { 'DOC-001': 'Welcome pack', 'DOC-002': 'Travel policy' };
  const rows = ids.map(
    (id, index) =>
      `<tr><td>${id}</td><td>${titles[id]}</td><td>${
        index === 0 ? `<a href="${href}" target="_blank" rel="opener">Preview</a>` : 'Unavailable'
      }</td></tr>`,
  );
  // Mutates the opener synchronously, so the change is visible before the popup can be observed.
  const changeOpener = `<script>
  document.querySelector('a').addEventListener('click', () => {
    history.pushState(null, '', '/other');
    document.querySelector('table').remove();
  });
</script>`;
  return page(
    variant,
    'Documents — Synthetic Portal',
    `<table>
<caption>Documents</caption>
<thead><tr><th>Document</th><th>Title</th><th>Action</th></tr></thead>
<tbody>
${rows.join('\n')}
</tbody>
</table>
${fault === 'changed-opener' ? changeOpener : ''}`,
  );
}

export function documentPage(variant: Variant, number: '001' | '002'): string {
  const content = `<h1>DOC-${number}</h1><p>Synthetic document ${number}.</p>`;
  return page(
    variant,
    `DOC-${number} — Synthetic Portal`,
    `<div class="panel">${
      variant.fault === 'missing-viewer'
        ? content
        : `<section role="region" aria-label="Document viewer">${content}</section>`
    }</div>`,
  );
}

export function otherPage(variant: Variant): string {
  return page(variant, 'Unrelated tab', '<div class="panel"><p>Unrelated content</p></div>');
}

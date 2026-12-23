import { chromium, firefox, webkit, expect } from '@playwright/test';
import { join } from 'node:path';
import { runtime, revision, contextOptions } from '../platform';
import { saveJson } from '../files';
import { input, runDir } from './input';

export default async function preflight() {
  const versions: Record<string, string> = {};
  let sandbox = 'not-checked-on-this-platform';
  if (process.platform === 'linux' && process.getuid?.() === 0)
    throw new Error('Linux replay requires a non-root worker');
  const required = { chromium: '161.0.8219.4', firefox: '162.0.1', webkit: '27.2' };
  for (const name of input.projects) {
    const engine = { chromium, firefox, webkit }[name];
    const browser = await engine.launch(
      name === 'chromium' ? { channel: 'chromium', chromiumSandbox: true } : {},
    );
    try {
      versions[name] = browser.version();
      if (versions[name] !== required[name]) throw new Error(`Unqualified ${name} version`);
      const page = await browser.newPage(contextOptions);
      if (process.platform === 'linux' && name === 'chromium') {
        await page.goto('chrome://sandbox');
        const state = await page.locator('body').innerText();
        if (
          !/Seccomp-BPF sandbox\s+Yes/i.test(state) ||
          !/(?:SUID|Namespace) sandbox\s+Yes/i.test(state)
        )
          throw new Error('Chromium sandbox was not confirmed');
        sandbox = 'seccomp-bpf-and-process-isolation';
        await page.goto('about:blank');
      }
      await page.setContent('<title>Fixture ready</title><main><h1>Ready</h1></main>');
      await expect(page).toHaveTitle('Fixture ready');
      await expect(page.getByRole('heading', { name: 'Ready', exact: true })).toBeVisible();
    } finally {
      await browser.close();
    }
  }
  saveJson(join(runDir, 'driver.json'), { runtime, revision, versions, sandbox });
}

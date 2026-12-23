// Local synthetic reference only. This command never updates an accepted baseline.
import { chromium } from 'playwright';
import { startPortal } from '../src/fixture';
import { baselineDir, contextOptions } from '../src/platform';
import { digest, saveJson } from '../src/files';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const output = join('artifacts', 'references', crypto.randomUUID());
const tenant = startPortal();
try {
  tenant.assertReady();
  const browser = await chromium.launch({ chromiumSandbox: true, channel: 'chromium' });
  try {
    const page = await browser.newPage(contextOptions);
    await page.goto(tenant.origin + '/dashboard');
    await page
      .getByRole('main')
      .getByRole('heading', { name: 'Welcome back', exact: true })
      .waitFor();
    await page.evaluate(() => document.fonts.ready);
    const image = await page.screenshot({ animations: 'disabled' });
    if (digest(image) !== digest(await page.screenshot({ animations: 'disabled' })))
      throw new Error('Unstable screenshot');
    mkdirSync(output, { recursive: true, mode: 0o700 });
    const name = 'dashboard-after-login.png';
    writeFileSync(join(output, name), image, { flag: 'wx' });
    saveJson(join(output, 'reference.json'), {
      destination: join(baselineDir, name),
      sha256: digest(image),
      version: browser.version(),
      options: contextOptions,
    });
    console.log(output);
  } finally {
    await browser.close();
  }
} finally {
  tenant.close();
}

import metadata from '../package.json';
import { release } from 'node:os';
import { join } from 'node:path';
export const PINNED_BUN_VERSION = metadata.engines.bun;
export const PINNED_PLAYWRIGHT_VERSION = metadata.dependencies.playwright;
export const projects = ['chromium', 'firefox', 'webkit'] as const;
export type Project = (typeof projects)[number];
export const runtime = { bun: process.versions.bun, execPath: process.execPath };
export const revision = `${runtime.bun}+${Bun.revision.slice(0, 9)}`;
export const imageId = `${process.platform}-${process.arch}-${release().split('-')[0]}-chromium-1260`;
export const baselineDir = join(
  'baselines',
  'portal',
  'dashboard-pixels',
  'desktop',
  imageId,
  '1280x720',
);
// Playwright needs string-generated code for locator and title probes. Keep the
// controller's stricter flag out of the browser driver and exploration process.
export const browserFlags = [
  '--no-env-file',
  '--no-install',
  '--no-macros',
  '--no-addons',
] as const;
export const browserCli = [...browserFlags, './node_modules/playwright/cli.js'];
export const contextOptions = {
  viewport: { width: 1280, height: 720 },
  deviceScaleFactor: 1,
  locale: 'en-US',
  timezoneId: 'UTC',
  colorScheme: 'light',
  reducedMotion: 'reduce',
  serviceWorkers: 'block',
} as const;

export function assertBun(expected: { bun: string; execPath: string }) {
  if (
    !runtime.bun ||
    runtime.bun !== expected.bun ||
    runtime.execPath !== expected.execPath ||
    revision !== `${PINNED_BUN_VERSION}+9749a871a`
  )
    throw new Error('Unqualified Bun driver or worker');
}

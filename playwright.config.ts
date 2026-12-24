import { defineConfig } from '@playwright/test';
import { join } from 'node:path';
import { baselineDir, contextOptions } from './src/platform';
import { input, runDir } from './src/runner/input';

export default defineConfig({
  testDir: './tests',
  testMatch: /\/(replay|pixels)\.spec\.ts$/,
  globalSetup: './src/runner/preflight.ts',
  fullyParallel: true,
  forbidOnly: true,
  retries: 0,
  workers: 3,
  timeout: 30_000,
  globalTimeout: 240_000,
  expect: { timeout: 5_000 },
  updateSnapshots: 'none',
  snapshotPathTemplate: `{testDir}/../${baselineDir}/{arg}{ext}`,
  outputDir: join(runDir, 'outputs'),
  reporter: [
    ['json', { outputFile: join(runDir, 'results.json') }],
    ['junit', { outputFile: join(runDir, 'junit.xml') }],
    [
      'html',
      { title: 'Sentinel — Test Report', outputFolder: join(runDir, 'html'), open: 'never' },
    ],
  ],
  use: {
    ...contextOptions,
    actionTimeout: 5000,
    navigationTimeout: 10000,
    trace: 'off',
    video: 'off',
    screenshot: 'off',
  },
  projects: input.projects.map((name) => ({
    name,
    testIgnore: name === 'chromium' ? [] : [/pixels\.spec\.ts$/],
    use: {
      browserName: name,
      ...(name === 'chromium'
        ? { channel: 'chromium', launchOptions: { chromiumSandbox: true } }
        : {}),
    },
  })),
});

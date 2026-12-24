// Offline exporter for the README explainer. From the repository root, run:
//
//   bun --no-env-file --no-install assets/motion/render.mjs
//
// Needs the project install, FFmpeg on PATH and Chromium in .browsers (or PLAYWRIGHT_BROWSERS_PATH).
// Reads index.html next to this file and replaces sentinel.mp4, sentinel.gif and overview.png there.
// The page contract (index.html#capture, opaque 1440x720 canvas#stage, set synchronously):
//
//   window.sentinel = { duration: seconds, draw(tSeconds), poster() }

import { spawnSync } from 'node:child_process';
import { mkdtemp, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const WIDTH = 1440;
const HEIGHT = 720;
const FPS = 30;
const OUTPUTS = ['sentinel.mp4', 'sentinel.gif', 'overview.png'];

const here = dirname(fileURLToPath(import.meta.url));

// Playwright reads this when it is first imported, hence the dynamic import below.
process.env.PLAYWRIGHT_BROWSERS_PATH ||= resolve(here, '../../.browsers');
const { chromium } = await import('playwright');

function ffmpeg(...args) {
  const run = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error(`ffmpeg exited with ${run.status ?? run.signal}`);
}

// Renders every timed frame and the poster into `dir` as PNGs.
async function capture(dir) {
  const browser = await chromium.launch({ chromiumSandbox: true });
  try {
    const context = await browser.newContext({
      viewport: { width: WIDTH, height: HEIGHT },
      deviceScaleFactor: 1,
      offline: true,
    });
    const page = await context.newPage();
    const problems = [];
    page.on('pageerror', (error) => problems.push(error.message));
    page.on('requestfailed', (request) => problems.push(`request failed: ${request.url()}`));
    page.on('request', (request) => {
      if (!/^(file|data|blob):/.test(request.url()))
        problems.push(`external request: ${request.url()}`);
    });
    const assertClean = () => {
      if (problems.length)
        throw new Error(`index.html is not renderable offline:\n${problems.join('\n')}`);
    };

    await page.goto(`${pathToFileURL(join(here, 'index.html'))}#capture`);
    assertClean();

    const { duration, width, height } = await page.evaluate(async () => {
      // A first paint requests any web fonts the canvas uses, so they can be awaited.
      window.sentinel.poster();
      await document.fonts.ready;
      const stage = document.querySelector('#stage');
      return { duration: window.sentinel.duration, width: stage.width, height: stage.height };
    });
    if (!(Number.isFinite(duration) && duration > 0))
      throw new Error(`Invalid duration: ${duration}`);
    if (width !== WIDTH || height !== HEIGHT) {
      throw new Error(`#stage is ${width}x${height}, expected ${WIDTH}x${HEIGHT}`);
    }

    // `t === null` paints the poster. Reading the canvas itself ignores any CSS scaling.
    const save = async (name, t) => {
      const url = await page.evaluate((time) => {
        if (time === null) window.sentinel.poster();
        else window.sentinel.draw(time);
        return document.querySelector('#stage').toDataURL('image/png');
      }, t);
      await writeFile(join(dir, name), Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
    };

    // Every t = i / FPS strictly below duration; the tolerance absorbs float error.
    const frames = Math.ceil(duration * FPS - 1e-6);
    for (let i = 0; i < frames; i++) await save(`frame-${String(i).padStart(5, '0')}.png`, i / FPS);
    await save('poster.png', null);
    assertClean();
    return { duration, frames };
  } finally {
    await browser.close();
  }
}

const work = await mkdtemp(join(here, '.render-'));
try {
  const { duration, frames } = await capture(work);
  const [mp4, gif, png] = OUTPUTS.map((name) => join(work, name));
  const input = ['-framerate', String(FPS), '-i', join(work, 'frame-%05d.png')];

  ffmpeg(
    ...input,
    '-vf',
    'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709',
    '-c:v',
    'libx264',
    '-preset',
    'veryslow',
    '-crf',
    '18',
    '-tune',
    'animation',
    '-movflags',
    '+faststart',
    '-an',
    mp4,
  );
  // Every second frame gives 15fps. No dithering keeps flat colour and text crisp and compressible.
  ffmpeg(
    ...input,
    '-filter_complex',
    "select='not(mod(n,2))',scale=1080:540:flags=lanczos,split[a][b];" +
      '[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle',
    '-loop',
    '0',
    '-final_delay',
    '7', // Hold the last 15 fps frame for a full 7 centiseconds, just like the first.
    gif,
  );
  ffmpeg(
    '-i',
    join(work, 'poster.png'),
    '-pix_fmt',
    'rgb24',
    '-compression_level',
    '9',
    '-pred',
    'mixed',
    png,
  );

  console.log(`Rendered ${frames} frames (${duration}s)`);
  for (const name of OUTPUTS) {
    const { size } = await stat(join(work, name));
    await rename(join(work, name), join(here, name));
    console.log(`  ${name}  ${(size / 1024 / 1024).toFixed(2)} MiB`);
  }
} finally {
  await rm(work, { recursive: true, force: true });
}

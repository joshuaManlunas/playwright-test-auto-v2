# Sentinel artwork and walkthrough

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/sentinel-wordmark-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="brand/sentinel-wordmark.svg">
  <img src="brand/sentinel-wordmark.svg" width="360" alt="Sentinel">
</picture>

Use **Sentinel** in text and **The Agentic Test Automation Framework** as the subtitle. The two strokes of the S form a shield. The lower stroke doubles as a check mark.

| File                                                                                                    | Use                                                                                                       |
| ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| [Light backgrounds](brand/sentinel-wordmark.svg) · [Dark backgrounds](brand/sentinel-wordmark-dark.svg) | Use these wordmarks in headers and title slides. Both have outlined lettering and need no installed font. |
| [Vector symbol](brand/sentinel.svg)                                                                     | Avatars, compact headers and icons. The square view box includes space around the symbol.                 |
| [Transparent PNG](brand/sentinel.png)                                                                   | A 1254 × 1254 export of the vector symbol for tools that require a raster image.                          |

Keep the proportions and the transparent margin. The vector colors are indigo `#3833EF` and teal `#00BDA5`. The light-background wordmark uses `#121930` lettering. The dark-background variant uses `#F2F5FF` lettering and `#807AFF` for the upper stroke. The README selects a variant with GitHub’s [theme-aware picture markup](https://docs.github.com/en/get-started/writing-on-github/getting-started-with-writing-and-formatting-on-github/quickstart-for-writing-on-github#adding-an-image-to-suit-your-visitors). Use `Sentinel` as the alternative text when the image stands alone. Leave the alternative text empty when adjacent text already says Sentinel.

## How the walkthrough works

The [repository introduction](../README.md) embeds the [looping animation](motion/sentinel.gif) and supplies a [still overview](motion/overview.png) for reduced motion. It also includes a text walkthrough. The [silent MP4](motion/sentinel.mp4) works in presentations and video players. The animation illustrates the [local synthetic pilot](../docs/qualification.md) with stylized screens. It contains no recorded accounts, production data or live model output.

| Time    | What to look for                                                                                                          |
| ------- | ------------------------------------------------------------------------------------------------------------------------- |
| 0–5 s   | The [brief](../requirements/AUTH-01.json) asks for a greeting and avatar.                                                 |
| 5–11 s  | A simulated agent drafts a [scenario](../scenarios/auth-login.test.md) and [browser plan](../plans/auth-login.plan.json). |
| 11–17 s | The same case passes on a good build and fails when the avatar is hidden.                                                 |
| 17–23 s | A simulated reviewer approves the files. Each of three browser engines executes five cases.                               |
| 23–29 s | A second review accepts the change to `targets.submitButton.name`. The assertions stay intact.                            |
| 29–34 s | An incorrect greeting fails with `check:greeting:wrong-text`. Sentinel declines to change the expected result.            |

## Preview and rebuild

Open [the local player](motion/index.html) from a checkout. No server or network connection is needed. Use Play or Pause and drag the timeline. With the timeline focused, press an arrow key to move one second, Home to restart or End to see the last frame. With reduced motion enabled the player starts on the still overview. The wordmark and animation are independent of the test runner.

Edit the chapters and drawings in [story.js](motion/story.js). The player and [exporter](motion/render.mjs) use the same timeline. After a change, check the text walkthrough, chapter times and still overview against the current pilot.

Use the [approved Bun setup](../docs/toolchain.md) from the repository root. Install FFmpeg with `libx264`, `palettegen` and `paletteuse` and make `ffmpeg` available on `PATH`. These media tools are optional for running tests.

```sh
./bin/runner install
./bin/runner browsers
bun --no-env-file --no-install assets/motion/render.mjs
```

The exporter starts the project's Chromium offline, draws each frame to a temporary directory and replaces the three media files after encoding. It uses `.browsers` unless `PLAYWRIGHT_BROWSERS_PATH` is set. The checked-in render used FFmpeg 9.1 on macOS with Helvetica Neue and Menlo. Other system fonts and encoders can produce different pixels.

Check the first frame, every chapter transition, the button diff, the final greeting error and the loop boundary at README width. The GIF should loop every 34 seconds with 510 frames at 1080 × 540. The MP4 should have 1,020 frames at 1440 × 720 and 30 fps. The PNG should show all six steps at 1440 × 720. Commit the source and matching exports together.

The logo, player and exports are included under the project's [MIT license](../LICENSE).

# Toolchain and launcher

## Supported setup

Use the exact Bun 1.5.0 release, revision `1.5.0+9749a871a`. Compare the downloaded archive and extracted binary with [the release record](../toolchain/bun-release.txt). Run the executable only from a protected location. Set `BUN_BIN` to that absolute path. The macOS fallback expects the Vite+ native binary under `$HOME/.local/share/vite-plus/package_manager/bun/1.5.0/bun/bin/bun.native`. Linux uses `/usr/local/bin/bun`. A package manager shim may have a different digest.

| Host                        | Binary pin     | Runtime evidence                                                        |
| --------------------------- | -------------- | ----------------------------------------------------------------------- |
| Apple silicon, macOS 27.3.1 | darwin-aarch64 | Local synthetic pilot, all three browsers and Chromium visual reference |
| Linux x86-64                | linux-x64      | Archive and binary identity only. Worker qualification required.        |
| Linux arm64                 | linux-aarch64  | Archive and binary identity only. Worker qualification required.        |

`PLAYWRIGHT_BROWSERS_PATH` defaults to `<root>/.browsers`. Set an absolute pre-provisioned location for a protected worker. Keep the directory outside proposed data. `./bin/runner browsers` installs full Chromium as well as Firefox and WebKit. The CLI explorer needs full Chromium.

| Package or engine                   | Pin          | Revision            |
| ----------------------------------- | ------------ | ------------------- |
| `playwright` and `@playwright/test` | 1.66.1       | See the frozen lock |
| Chromium                            | 161.0.8219.4 | 1260                |
| Firefox                             | 162.0.1      | 1589                |
| WebKit                              | 27.2         | 2413                |

Use the following sequence in a trusted checkout.

```sh
./bin/runner install
./bin/runner browsers
./bin/runner build
./bin/runner validate --tag smoke
./bin/runner replay --tag smoke
```

Installation uses `--frozen-lockfile --ignore-scripts --no-env-file`. [bunfig.toml](../bunfig.toml) disables automatic resolution and lifecycle scripts, names the registry and sets a 259200-second minimum age. The [lock review](../toolchain/lock-provenance.txt) records independent integrity and publication checks. Restrict network access for dependency and browser installation to approved build services. Do not install packages during candidate verification or replay.

## Process boundaries

[bin/runner](../bin/runner) verifies the executable digest, pinned version and revision before dispatch. It changes to the protected root. Each command runs through an absolute executable with private `HOME` and `TMPDIR` directories and a minimal environment. The controller has `PATH=/nonexistent`. The launcher supplies the locale, CI flag, browser location, Bun identity, manifest digest and source commit. A packaged worker also requires its deployment-supplied `RUNNER_IMAGE_DIGEST`.

- The build removes only the trusted output directory. It runs `bun check --no-script` on the strict project and `bun build ./src/cli.ts --target=bun --outdir=dist --check --env=disable --no-env-file --no-macros`. Source, data, runtime and reporting code have separate responsibilities.
- Controller flags are `--no-env-file --no-install --no-macros --no-addons --disallow-code-generation-from-strings=strict`. Zod runs without its JIT. There is no environment-file loading, dynamic dependency installation or fallback runtime.
- Playwright runs through the verified Bun executable with `--no-env-file --no-install --no-macros --no-addons ./node_modules/playwright/cli.js`. The final mode is `test` or `cli`. The strict string-generation flag is controller-only. Browser helpers get `PATH=/usr/bin:/bin` for system utilities, including WebKit's launch scripts.
- The protected launcher accepts piped stdin and withholds terminal input. It forwards HUP, INT and TERM, allows a bounded grace period and sweeps its own process group. Detached sessions need their own supervisor. See [explorer cleanup](explorer.md) and [child supervision](harness.md).
- The development scripts in [package.json](../package.json) are conveniences. Use `./bin/runner` in protected jobs. Running the Bun unit runner by itself does not run the Playwright inventory or reconcile reports.

## Build identity

The build creates `dist/cli.js`, `dist/source-commit` and `dist/manifest.json`. The manifest binds the platform, Bun revision and digest, browser pins, compiled outputs, lock, package and configuration files, Jenkinsfile, `bin/`, `ci/`, `contracts/`, `scripts/`, `src/`, `toolchain/` and fixed test entry points. It also hashes the installed `playwright`, `playwright-core` and `@playwright/test` files. Unit and toolchain test source is excluded from the replay executable identity.

Each dispatch checks the manifest before loading a proposed scenario. A scenario or approval revision can reuse the same verifier. Evidence records the source revision used to build it and the current approved data commit separately. A packaged image records the source at build time. Dependency caches, the Bun binary, browser files and the manifest must be protected against writes. The manifest detects drift. A process able to rewrite the verifier and its manifest can replace both.

## Upgrade procedure

1. Resolve the current stable Bun release in a trusted update. Record publication time, revision, archive hashes and extracted executable hashes for each platform. Update every launcher pin, CI download, profile, configuration and compatibility test together.
2. Review exact dependency versions, regenerate the single lock and independently compare the registry integrity and publication time of every entry, including existing pins. Review exceptions explicitly. Update the provenance record.
3. Run `bun audit` only against the approved advisory source. Report unavailable or skipped registries. The stored audit is a point-in-time result. Registry signature and attestation verification remain separate tasks.
4. Install from the frozen lock in an empty trusted workspace. Check type errors, missing imports, startup isolation, restricted flags, tamper detection, signals and runtime identity with `./bin/runner qualify-toolchain`. The unit test gate requires non-empty test files, zero failures and zero skips.
5. Rebuild, run the full compatibility suite and the isolated pilot, and inspect the actual browser and daemon identities on the intended worker. Requalify every permitted CLI direction and compare visual references on each platform. Keep failed capabilities disabled.

[CI deployment](ci.md) supplies the filesystem, network, process and credential boundaries beyond the local launcher.

# Playwright AI Runner

This repository turns a reviewed requirement into a saved Playwright test. A scenario describes the cases and assertions in Markdown. A JSON plan binds its steps to browser actions. The runner checks both files against the approval record and executes them under Bun with **zero model calls during replay**.

The supplied application is an isolated, synthetic portal on loopback. The coordinator and peer executables are deterministic local test doubles for the three CLI protocols. They use no vendor accounts. Playwright Test, its browsers, the exploration daemon, process supervision, Git checkouts and reports run for real. No live tenant, automatic acceptance, push or merge is configured.

## Run the login example

Use a clean checkout with Git, a supported Bun 1.5.0 binary and permission to launch browsers. The reference host is Apple silicon running macOS 27.3.1. See [toolchain setup](docs/toolchain.md) for binary provenance, Linux qualification and the exact browser matrix.

```sh
# Set this to the absolute executable from an approved Bun release.
export BUN_BIN=/absolute/path/to/bun
./bin/runner install
./bin/runner browsers
./bin/runner build
./bin/runner validate --tag smoke
./bin/runner replay --app portal --env test --tag smoke
```

Expect five login rows, twelve assertion invocations per engine and fifteen browser tests. The last command prints a run ID starting with `R`. Open `artifacts/runs/<run-id>/html/index.html` locally and inspect `summary.json` for the verdict. Every invocation creates a fresh directory. Preserve the exact ID when diagnosing a problem.

## Demonstrate a repair

```sh
./bin/runner pilot
```

The [synthetic pilot](docs/qualification.md) creates a temporary Git repository with the approved login brief and **no login pair**. It tests provider outage recovery, rejects an extra file, authors a test, verifies the expected failures and simulates a review decision. It commits inside the temporary repository and checks that a missing button leads to abstention. It then reproduces a renamed button, verifies a one-line repair, replays it in both the authoring checkout and a fresh clone, detects an incorrect heading and reverts the repair. The caller's scenarios, approvals and Git history stay unchanged. Allow a few minutes. The command prints the exact directory under `artifacts/pilots/`.

For an interactive local proposal, run `./bin/runner author --requirement AUTH-01 --harness codex --peer claude`. This starts from the existing tracked test. Follow the [review and rollback guide](docs/review.md) to verify, reject or explicitly accept the proposal.

## What runs

| Scenario                                               | Tags              | Rows |       Checks per engine | Browser projects          |
| ------------------------------------------------------ | ----------------- | ---: | ----------------------: | ------------------------- |
| [Member login](scenarios/auth-login.test.md)           | smoke, auth       |    5 |                      12 | Chromium, Firefox, WebKit |
| [Pending login](scenarios/auth-pending.test.md)        | auth, pending     |    1 | 2 plus the request gate | All three                 |
| [Dashboard layout](scenarios/dashboard-layout.test.md) | dashboard, layout |    1 |                       2 | All three                 |
| [Dashboard pixels](scenarios/dashboard-pixels.test.md) | dashboard, visual |    1 |                       1 | Chromium                  |
| [Document preview](scenarios/document-preview.test.md) | documents, popup  |    1 |                       5 | All three                 |

The default replay registers **25 tests and 64 assertion invocations**. A separate evaluator run expects 52 labelled failures. The visual comparison requires the [matching host reference](docs/scenarios.md#visual-references). Missing images block the affected selection. Use explicit functional tags on other hosts. Never update a baseline to make ordinary replay pass.

## Commands

All commands below follow `./bin/runner`. Run `build` after changing trusted source. Data edits need review and a fresh inventory.

| Command                                                                      | Purpose                                                                                                                |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `help`                                                                       | List commands and accepted options.                                                                                    |
| `install`, `browsers`, `build`                                               | Install the frozen graph, download the three browsers and type-check and bundle the controller.                        |
| `validate [selection]`                                                       | Parse, compile, verify approvals and print expected counts without launching a browser.                                |
| `impact --requirement AUTH-01`                                               | Find scenarios by requirement, `--fixture login-actors` or `--route /dashboard`. Unknown impact selects all scenarios. |
| `replay [selection] [--build good]`                                          | Run approved data through discovery, execution and report reconciliation.                                              |
| `controls [selection] [--build good]`                                        | Prove that the evaluator catches each selected defect for its labelled reason.                                         |
| `explore [--build renamed]`                                                  | Verify the real Playwright CLI daemon and inspect the cleared sign-in form.                                            |
| `author --requirement AUTH-01 --harness codex`                               | Stage a data-only proposal in an isolated job.                                                                         |
| `diagnose --run <run-id> --harness claude`                                   | Classify a failed replay and, when eligible, propose a locator rename.                                                 |
| `verify-candidate --job <job-id>`                                            | Recheck lineage, the full diff, positive runs, controls and evidence.                                                  |
| `reject --job <job-id>`                                                      | Refuse a pending proposal and release its local reservation.                                                           |
| `accept --job <job-id> --build <build> --reviewer <owner> --digest <digest>` | Apply an explicitly reviewed local decision. The operator commits it separately.                                       |
| `capture-baseline`                                                           | Capture a proposed reference under `artifacts/references/`. Never edits approved images.                               |
| `test-unit`, `qualify-toolchain`                                             | Run framework tests or launcher checks, rejecting skipped, empty and incomplete execution.                             |
| `test`                                                                       | Check generated contracts, run both framework test groups, then run the approved suite and the separate controls.      |
| `pilot`                                                                      | Exercise the isolated author-to-repair lifecycle and rollback.                                                         |

A selection combines `--app portal`, `--env test`, `--tag <tag>`, `--scenario <id>` and `--browser chromium|firefox|webkit`. Omit optional selectors for all applicable tests. Repeated, unknown, incompatible or empty selections fail. Only `good` and `renamed` are valid control bases. Replay also accepts registered [fault names](src/fixture/variants.ts) and `renamed+<fault>`.

Authoring and diagnosis accept exactly one coordinator from `codex`, `claude` or `agy`. Specify one or two distinct peers with `--peer claude,agy` when using Codex. The default transport is `synthetic`. Use `--transport disabled` to exercise unavailability. There is no live transport switch.

A verified replay exits 0 on success, 1 on an observed test failure and 2 on an infrastructure or validation error. A diagnosis can exit 1 for abstention. Startup, build and framework tools preserve their own nonzero statuses. Always check the operation and run summary together.

## Maintainer guides

- [Define scenarios, bind targets and manage images](docs/scenarios.md)
- [Trace the controller, inventory and evidence](docs/architecture.md)
- [Review, diagnose, accept, recover and roll back](docs/review.md)
- [Understand the browser explorer](docs/explorer.md) and [CLI supervisor](docs/harness.md)
- [Set up the toolchain](docs/toolchain.md) and [provision CI jobs](docs/ci.md)
- [Read the measured pilot, migration inventory and outstanding gates](docs/qualification.md)
- [Inspect the independent reviews, corrections and verification record](docs/review-results.md)
- [Consult generated operations](docs/operations.md), [JSON schemas](contracts/v2.json) and the [original plan](implementation-plan-v2.md)

## Contributing

Check `bun check --no-script`, `bun lint --no-script --max-warnings=0` and `bun fmt --check`. Run the specific file under `tests/unit/` while developing. Run `./bin/runner build` and `./bin/runner test` on the matching reference host before admitting framework changes. Include a deliberate failure for every new operation. Never check in accounts, browser profiles, raw artifacts or machine-specific environment files.

Original work by Joshua Manlunas. Licensed under [GNU GPL version 3](LICENSE).

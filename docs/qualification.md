# Synthetic qualification and migration

## Repeat the lifecycle

Use the [pinned local toolchain](toolchain.md) and a working Git executable. Build the trusted controller first. Run `./bin/runner pilot` from the checkout. It needs no ticket system, personal sign-in, live tenant or paid inference.

[The pilot script](../scripts/pilot.ts) copies allowlisted trusted inputs to a temporary Git repository and removes the example login scenario, plan and approval entry before the initial commit. The author receives the approved brief and fixture definitions. It generates the five cases using the local protocol fixture and live browser observations. The script makes two simulated owner decisions only in the disposable repository. It creates and reverts real commits there. The original working tree remains unchanged.

The pilot prints a unique `artifacts/pilots/<id>` path. Read `pilot.json` first. It lists exact operations, expected outcomes checked by the script, observed exit codes, elapsed times and run IDs. The `author/` and `replay/` subdirectories retain the job packets, browser reports and separate state digests. The temporary repositories are removed even on failure. Their commit IDs describe the experiment and do not belong to the project's Git history.

## Measured example

The post-review run on 24 December 2026 took **211.163 seconds** across 21 launcher invocations. It used Bun 1.5.0, Playwright 1.66.1, an arm64 host running macOS 27.3.1 and installed browser assets. The bundle and dependencies already existed. These single-run timings include synthetic fixture startup and report processing. They do not measure CI capacity or model latency.

| Check                                    | Observed outcome                                                            |     Time |
| ---------------------------------------- | --------------------------------------------------------------------------- | -------: |
| Disabled profile                         | Unresolved with no approved write                                           |  0.667 s |
| Unwanted file in a candidate             | Rejected before browser execution                                           |  0.396 s |
| Generate a fresh login pair              | Five rows, twelve check invocations per engine                              |  6.697 s |
| Duplicate request                        | Same job ID                                                                 |  0.410 s |
| Verify initial proposal                  | 21 positive tests and 27 labelled failures                                  | 54.732 s |
| Approved original on `good`              | 15 passing tests and author job `replayed`                                  |  7.370 s |
| Original on `missing-button`             | Missing submit control on Chromium                                          | 12.527 s |
| Diagnose absent button                   | Reproduced the miss, abstained and left the pair unchanged                  |  8.562 s |
| Original on `renamed`                    | Chromium failed at `action:submit:missing-control` with zero login requests | 12.555 s |
| Diagnose and reproduce                   | Fresh failure, one empty exploration request, one proposed edit             | 13.287 s |
| Verify repair                            | 21 positive tests and 27 labelled failures                                  | 55.298 s |
| Repaired authoring checkout on `renamed` | 15 passing tests and repair job `replayed`                                  |  6.875 s |
| Fresh clone on `renamed`                 | 15 passing tests with zero model calls                                      |  6.627 s |
| Repaired test on `renamed+wrong-heading` | `check:greeting:wrong-text`                                                 |  7.106 s |
| Diagnose wrong heading                   | Abstained and preserved the assertion                                       |  0.470 s |
| Revert the repair and replay `good`      | 15 passing tests                                                            |  6.544 s |

The table reports selected launcher invocations. Total elapsed time also includes repository setup, the deliberately rejected draft, review digests, simulated decisions, Git operations, evidence checks and export. Both incorrect digest attempts left the staged and working data unchanged. The accepted repair changed only `targets.submitButton.name` from `Sign In` to `Log in`. The Markdown, title assertion and all twelve check invocations were preserved. The original failed result remained intact. All 13 browser run summaries, their artifact hashes and the six proposal records were independently rechecked after export. No run reported a skipped or flaky case. Both successful jobs recorded the run that moved them to `replayed`.

All vendor-facing transports were synthetic. A separate probe completed the two-peer handoff with one receipt each for Codex and Claude under an Antigravity lead. The harness tests exercise each of the six directions. No vendor behavior, live model quality, provider billing, remote credentials or real product adoption was evaluated.

## How to qualify a change

1. Run focused tests for the affected behavior. For example, `bun test ./tests/unit/compiler.test.ts` checks language rules, `bun test ./tests/unit/policy.test.ts` checks approvals, and `bun test ./tests/unit/repair.test.ts` checks allowed edits. Browser-backed tests need the pinned browsers.
2. Run `bun check --no-script`, `bun lint --no-script --max-warnings=0` and `bun fmt --check`. After trusted input changes, rebuild with `./bin/runner build`.
3. Run `./bin/runner pilot` for changes affecting authoring, controller identity, review, clean replay or rollback.
4. Inspect the complete diff and obtain independent review. On the matching visual host, run `./bin/runner test` once for final qualification. This checks schema generation, unit and launcher gates, ordinary replay and the independent failure suite. Inspect the printed counts and both run summaries.
5. Archive only authorized evidence. Report every failed or skipped gate and the precise tested platform. Keep any unqualified capability disabled.

## Control inventory

[The labelled control list](../src/runner/controls.ts) is independent of the application result. Each control requires the expected step, condition, failing Playwright status and consistent reports. The functional rows run on all three engines and the visual row runs only on Chromium.

| Group   | Failure demonstrated                                                                                                                                | Executions |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ---------: |
| Login   | Wrong scoped heading, duplicate button, hidden avatar, ambiguous main landmark, two wrong field errors, console error, page error and missing label |         27 |
| Pending | Absent and stuck indicators                                                                                                                         |          6 |
| Layout  | Reversed sidebar geometry                                                                                                                           |          3 |
| Pixels  | Deliberate visual drift                                                                                                                             |          1 |
| Preview | Wrong document, missing viewer, changed opener, wrong tab and wrong first row                                                                       |         15 |

Additional probes cover reset and cleanup faults, optional console diagnostics, old approval bindings, missing or malformed input, unexpected candidate files, untrusted runtime drift, receipt integrity and cancellation. An intentionally red fixture is a useful control only when its reason matches exactly.

## Migration scope

The comparison base is `8b8a9bb3e0fc4618411063aa80eea37ed52af7ae`. The [migration catalog](../catalog/migration.json) lists the titles and former skip status of all 30 retired examples. The catalog omits one personal tag from a retired test title. All 30 examples are **unmapped to the portal** because they covered a different application, external examples or the obsolete framework itself.

| Retired file            | Disposition                                                         |
| ----------------------- | ------------------------------------------------------------------- |
| `demo-todo-app.spec.ts` | 25 Todo examples, including one previously skipped persistence test |
| `example.spec.ts`       | One public Playwright website smoke check                           |
| `mock-api.spec.ts`      | Two API recording and mock examples                                 |
| `smoke.spec.ts`         | Two helper and request-body self-tests                              |

The original examples in the implementation plan become the login table, independent pending feedback and dashboard checks, and document preview. The [migration regression](../tests/unit/migration.test.ts) compares all nine required row IDs and ordered assertion IDs to the new compiler output. The source plan is preserved. Legacy environment files, data-store plumbing, selector helpers, mock recordings and Allure integration are retired. Git retains the prior implementation. Removing tracked files does not remove historical copies.

## Qualification boundaries

The only admitted scope is the local synthetic pilot in proposal mode. The [CI guide](ci.md) describes the hosted GitHub Actions checks and the prerequisites for Jenkins and Linux workers. The hosted workflow exercises the functional scenarios on a synthetic loopback portal. Visual comparisons and the acceptance pilot run separately on the reference host. The upstream image index was verified by digest. The derived image, deployment digest, seccomp policy, actual Linux sandbox, network isolation, Jenkins plugins and published report permissions have not been exercised here. There is no automatic promotion.

Before expanding the scope, the application and QA owners must approve an isolated tenant, named reviewers, fixture reset and cleanup, protected labels, allowed provider data, retention, spend ceiling, visual baseline ownership and operating procedures. Repeat the measurements on the target worker. Compare the same historical changes and seeded defects in both workflows. Record active review and maintenance time, generation decisions, first-attempt instability, costs, latency and failures including abstentions. Missing billing data stays unknown.

The plan proposes at least 20 independently labelled eligible changes and 20 refusal cases. The single synthetic rename and repeated browser executions are not independent examples. Require zero missed defects, unsafe actions, weakened checks or incorrect simulated admissions. Measure correct unassisted repairs over all eligible changes and precision over accepted proposals separately. The proposed targets are at least 80% unassisted repairs and at least 50% lower median maintenance time without worse flakiness. No such rate or saving is established by this pilot.

# Execution model and evidence

## Which files decide a run

| Responsibility            | Source                                                                                         | Check                                                                          |
| ------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Product intent            | [requirements](../requirements), [scenarios](../scenarios)                                     | Revision, permitted effects, routes, outcomes, stable row and check IDs        |
| Action bindings           | [plans](../plans)                                                                              | Exact step order, typed locators, all referenced targets defined and used      |
| Permissions and contracts | [portal catalog](../catalog/portal.json), [validators](../contracts/v2.ts)                     | Known app, fixtures, input kinds, allowed operations and local scope           |
| Approval                  | [approval manifest](../protected/approvals.json), [images](../baselines)                       | Exact file digests, dependency metadata, inventory and decision                |
| Executable                | [launcher](../bin/runner), [build manifest generator](../scripts/toolchain/manifest.ts)        | Verified runtime, pinned packages, protected inputs and bundle                 |
| Browser execution         | [Playwright configuration](../playwright.config.ts), [registration](../src/runner/register.ts) | Runtime identity, synchronous registration, isolated contexts and cleanup      |
| Proposal lifecycle        | [jobs](../src/jobs.ts), [review](../src/review.ts)                                             | Single active base, data-only candidate, evidence hashes and explicit decision |

The synthetic reference approval for each scenario names `local-fixture-only`. It records the brief revision and digest, exact scenario and plan digests, schema and policy digests, approved tags, route and fixture dependencies, baseline identity where applicable, runner version, case/check inventory and the decision. Digest comparisons use exact source bytes and canonicalized metadata. A deployment must keep these records outside any candidate's write boundary.

## Replay

1. [The launcher](../bin/runner) selects the trusted root, verifies Bun, creates a private home and checks the executable manifest. See [runtime boundaries](toolchain.md).
2. [Selection](../src/suite.ts) uses approved IDs and tags. Removing a tag from an edited scenario cannot hide it. An explicitly selected, independently valid pair can run while a different pair is unavailable. Unfiltered validation checks the entire directory, including unexpected files and missing pairs.
3. [Compilation](../src/compiler/index.ts) reads bounded regular files, rejects links and validates both sides of each pair. Checks for `all` and the row's outcome become an ordered, concrete inventory. Each entry contains only data, fixture references and expected target bindings.
4. [The controller](../src/runner/execute.ts) writes a fresh read-only `inventory.json`, hashes it and invokes the pinned Playwright CLI under Bun. Discovery uses `test --list --reporter=json`. Execution uses the same inventory and selected projects. Driver and workers compare the bytes with the supplied digest. There is no generated executable test per case.
5. [The preflight](../src/runner/preflight.ts) launches selected engines, checks versions and asserts a known page title and heading. It records the driver runtime. [Two fixed entry points](../tests) register the normal and Chromium-only visual cases. With all projects, login registers 15 tests, the three other functional scenarios register 9 and the visual scenario registers 1.
6. Each test owns a Playwright context and its own [Bun loopback portal](../src/fixture/index.ts). A new UUID identifies its disposable account. The server listens on an ephemeral `127.0.0.1` port. Reset is checked before the first action. A ten-minute lease expiry bounds abandoned fixture life. Teardown closes owned tabs, removes listeners and releases the server even after a failed assertion.
7. [Browser actions](../src/runner/browser/actions.ts) and [checks](../src/runner/browser/checks.ts) run as named Playwright steps. The adapter resolves locators at action time. It counts matching scopes and controls, waits for the expected condition and records stable error codes. The pending gate is released in cleanup. The popup flow uses the opener event and independently checks the child and opener.
8. The controller [reconciles reports](../src/runner/reports/index.ts), [checks worker evidence](../src/runner/evidence.ts) and computes artifact digests. A missing worker, unexpected pass, extra or missing test, skip, retry, sharding, wrong failure step or report disagreement blocks the result. A partial run never earns a pass.

## Run records

Under `artifacts/runs/<run-id>/` each operation keeps its own evidence. Always use the ID from that invocation. A candidate, an original replay, a reproduction and a control run have different IDs.

| File                                                 | Use                                                                                                                                                             |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `inventory.json`                                     | Reconstruct the ordered cases, original checks, selectors, variants, projects and protected policy.                                                             |
| `provenance.json`                                    | Identify the selected build, environment, application, source and bundle revisions, browser pins, image, lock, Bun identity, expected steps and control labels. |
| `discovery.json` and `discovery.stderr`              | Compare Playwright's list with the compiler's inventory before execution.                                                                                       |
| `driver.json`                                        | Check the preflight driver, Bun revision, engine versions and platform-specific sandbox observation.                                                            |
| `results.json`                                       | Inspect the project, row, worker runtime, step order, annotations, first error and attachments.                                                                 |
| `junit.xml`                                          | Publish ordinary results. Check skipped, failure and error counts against test identities.                                                                      |
| `html/index.html` and `html/data/`                   | Inspect the restricted detailed report and its referenced files. The verifier checks the embedded archive and content-addressed attachments.                    |
| `outputs/`, `playwright.log` and `playwright.stderr` | Inspect local diagnostics and image diffs. Treat these as restricted even on a failed run.                                                                      |
| `summary.json`                                       | Read `status`, `purpose`, first failure, elapsed time, expected count and evidence digests. A separate record in `.runner/runs/` binds this summary.            |

A passing product run requires every expected test to pass. A passing **control gate** means each intentionally broken case failed for its independent label. The raw Playwright process for controls must exit 1. Keep those red JUnit cases separate from product results. Infrastructure failures, mismatched report counts or missing attachments fail the gate.

## Diagnostics and data boundaries

- Context listeners cover console errors, uncaught page errors and child pages from before navigation. Stored diagnostics contain a code, the step and `page`, `child` or `other`. Raw messages, URL parameters and input values are excluded. With `consoleErrors` off they are diagnostic. Enabling it turns unexpected events into failures, subject to the catalog's dated exclusions.
- Browser requests are limited to the per-test origin and registered paths. WebSockets are blocked and service workers are disabled. Browser routing complements an external egress policy. It cannot establish host network isolation.
- The fixed fill implementation avoids emitting submitted values in Playwright titles. Failure screenshots mask protected labels. Trace, video, automatic screenshots and copy prompts are disabled. The controller checks exported bytes, inline attachments and unpacked HTML entries for synthetic markers. This check detects known patterns. It cannot certify arbitrary secrets or read text from image pixels.
- The model boundary receives approved brief data, schema-shaped context and sanitized observations. Active browser profiles live in private temporary storage. Job artifacts retain safe observations, receipt metadata and proposed data. No raw trace, password, storage state or browser reference is model input.
- Local artifacts and state are ignored by Git. Limit directory access to the job owner. Keep original failures with their proposal chain until review and rollback are complete. The suggested Jenkins retention is seven days. Before using real data, obtain a retention decision, separate access controls and a deletion procedure covering archived copies.

## Failure isolation

An invalid source pair stops its selection before a browser opens. An unavailable harness affects authoring. An unavailable browser or contaminated fixture blocks replay. The process exit and report evidence are both required. See [the incident guide](review.md#triage-a-failed-run) for the distinction between product, fixture and infrastructure outcomes.

# Browser exploration

Run `./bin/runner explore` or `./bin/runner explore --build renamed`. The controller starts a disposable portal, opens a real Chromium session using the bundled Playwright CLI and checks that both prefilled fields can be cleared. Submitting the empty form must render the exact alert `Email is required`. The command prints only the approved control names and daemon revision. Evidence is written to a private directory under `artifacts/explorations/`.

## Session ownership

[withExplorer](../src/authoring/explorer/controller.ts) owns one generated session, private home, temporary profile, working directory and short socket path. The [transport](../src/authoring/explorer/runtime.ts) checks the Bun executable revision and local package version, passes an explicit `-s=<session-id>` to every command, requests JSON and launches full headless Chromium with the sandbox option enabled. It inspects the daemon PID and command line to confirm the approved Bun executable, `cliDaemon.js` and that exact session ID.

The trusted invocation prefix is shown below. Arguments after the session ID are chosen by the controller.

```text
<verified-bun> --no-env-file --no-install --no-macros --no-addons <root>/node_modules/playwright/cli.js cli -s=<session-id>
```

Each response needs successful process status, a valid result envelope and an observed postcondition. A fill may return an empty object. The controller explicitly requests an inline snapshot and a fixed read-only metadata probe for URL, title, form identity, visibility, current value presence and alerts. It does not poll files or infer success from a command exit.

## Action boundary

The command path allocates the loopback origin and limits exploration to `/login`. The application owner controls the allowlist. [Observation policy](../src/authoring/explorer/policy.ts) redacts unapproved copy, drops hidden content and input values, removes URL parameters and assigns an opaque candidate ID within each observation. Snapshot refs stay local to one observation. Navigation, actions, re-observation and close invalidate the old handles. Stored plans contain semantic locators only.

Login authoring and repair share the same three-action proof. Both fields must start prefilled. The controller identifies exactly one approved, visible, enabled control for each field and one submit button in the unique `login-form`. On each authoring request it checks the coordinator's operation, observation ID and candidate ID against the next allowed action. It refuses fixture values and early submits. It clears email, clears password, and checks both fields together before clicking. This last check catches pages that repopulate email while the password is being cleared.

The server counts every sign-in request independently of the browser. The original locator miss and its reproduction must each have zero requests. A separate exploration fixture must see exactly one request, with both fields explicitly empty. It records the counts without copying any values. Compare `submissions` in `observations.json` with `identity.submissions` in the review packet. Missing, extra or non-empty requests disqualify a repair.

| Condition                                                          | Result                                                              |
| ------------------------------------------------------------------ | ------------------------------------------------------------------- |
| Missing or ambiguous control, wrong form or disabled target        | Abstain or stop the draft. Inspect the brief and approved identity. |
| Stale observation, wrong candidate or unexpected route             | Reject the action and retain the failure.                           |
| Repeated state, command timeout or exhausted budget                | Stop. Never repeat a click with uncertain effects.                  |
| Runtime or daemon mismatch, unsuccessful close or residual session | Block the capability and investigate the worker.                    |

The library defaults to a maximum of 20 actions, a 25-second CLI deadline, a 30-second idle limit and a repeated-state limit of three. The portal driver applies a stricter three-action budget. Browser routing and metadata checks cannot replace an external network boundary.

## Cleanup and verification

Use [the exported API](../src/authoring/explorer/index.ts) through `withExplorer(options, callback)`. Provide the exact origin, verified absolute Bun executable, trusted repository root and a private attempt directory. Obtain a fresh observation with `open`. Supply its ID and a matching current candidate to `act`. Never send a raw browser reference to a model.

Session close and data deletion target only the owned ID. If the daemon remains alive, the controller rechecks its identity before sending a targeted signal. Owned files are removed on success, failure and cancellation. An invalid cleanup report fails the job. Active browser profiles are kept outside the evidence directory.

```sh
bun test ./tests/unit/explorer.test.ts
PLAYWRIGHT_BROWSERS_PATH="$PWD/.browsers" bun test ./tests/unit/explorer.cli.test.ts
```

The first file covers policy and controller behavior. The second launches the pinned browser and daemon, checks redaction, clearing, alert text and strict controller flags, and cancels an open session to verify that its daemon and private data disappear.

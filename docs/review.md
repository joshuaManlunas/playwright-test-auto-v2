# Proposal review and incident guide

The repository starts in proposal mode. A test result and a proposal have independent histories. A repair can change future replays. The original failure remains red.

## Create a proposal

Start from the protected base. On the synthetic fixture, an example is already approved for each known brief. Use `./bin/runner pilot` for an isolated demonstration starting with no login scenario. To compare a draft with the existing pair, run these commands in a working checkout.

```sh
./bin/runner impact --requirement AUTH-01
./bin/runner author --requirement AUTH-01 --harness codex --peer claude
```

Keep the printed `J` ID. The controller allocates the job and stages a coverage comparison. The login example makes one coverage call, three bounded exploration requests and one binding request. The optional peer contributes to the binding. The controller renders and validates both files. A provider outage leaves an unresolved job. An unsupported requirement produces questions or abstention. Unresolved and abstained jobs cannot authorize changes.

The engine reserves one active proposal per scenario, approval base and source commit. An identical requirement revision, build and failure fingerprint can reuse that job. A competing request must wait for review or rejection. A change of source, verifier, policy, approval or failing evidence invalidates a pending job.

| State             | Meaning                                                                               | Next action                                                                     |
| ----------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `draft`           | Reserved and preparing input                                                          | Wait for authoring. Investigate an interrupted owner before releasing its lock. |
| `validated`       | Candidate data and evidence have been checked against the base                        | Verify the exact job.                                                           |
| `verified`        | Positive replays and labelled controls passed                                         | Controller creates the review packet and advances automatically.                |
| `awaiting-review` | The packet has a fixed digest                                                         | Review and explicitly accept or reject.                                         |
| `accepted`        | Local pair and approval decision were written                                         | Inspect and commit the diff, then replay the agreed build.                      |
| `replayed`        | A subsequent matching replay ran all required engines after the source commit changed | Keep the evidence.                                                              |
| `abstained`       | Evidence did not justify a change                                                     | Ask the relevant owner a focused question.                                      |
| `unresolved`      | A dependency, process or receipt failed                                               | Correct the environment and start a fresh proposal.                             |
| `rejected`        | Validation failed or an operator refused the change                                   | Preserve the reason. Start over after correcting the input.                     |

Job history lives in `artifacts/jobs/<job-id>/state.json`. Its digest is stored separately under `.runner/jobs/`. A second checkout without local job history records its own replay. It cannot update a different checkout's state. After committing, replay the approved build in the checkout that holds the job without a browser filter. Check for `replayed` and its run ID there. Repeat from a clean checkout with no model profiles. Keep both results.

## Verify and inspect

Replace shell variables with the exact values printed by the prior command. Run the verifier against the original trusted revision.

```sh
./bin/runner verify-candidate --job "$JOB"
```

Read `artifacts/jobs/$JOB/review.json`, `evidence/coverage.json` when present, the approved brief and each linked run. The packet includes the original and proposed bytes, check inventory, additions, preserved and removed checks, run IDs, hashes and rollback instructions. Review the whole change. An agreement between synthetic peers proves only the handoff.

1. Confirm the source commit, application build, requirement revision, allowed routes, personas, fixtures and side effects.
2. Compare every row and its expected results to the brief. Check changes to text, order, scope and inputs even when an ID is unchanged. Resolve questions. Removing coverage, changing expected behavior or accepting visual changes needs a product or baseline owner.
3. Compare both files against the candidate. Only the named scenario and plan may appear in the candidate directory. A new script, preload, configuration or policy file must be rejected.
4. Open the positive HTML and JSON reports and the separate controls. Require the intended number of engines, rows and checks, zero retries, matching failure labels and complete cleanup. An unrelated crash cannot count as a product detection.
5. For a rename, examine both old-plan failures and the identity proof. Require zero server-side attempts on the original and reproduced failure. The separate exploration must show one empty submission, one visible enabled equivalent in the unique login form and an approved synonym. Reject any other edit. A flexible submit label does not make the title flexible.

For the login proposal the positive set contains five rows, the re-rendered valid case and the related pending case on all engines. Its independent negative set exercises heading, scope, avatar, field messages, duplicate and missing controls, console error and page error. The expected totals are 21 and 27.

## Decide and persist

To refuse, run `./bin/runner reject --job "$JOB"`. To apply a reviewed decision locally, use the digest from the trusted verification output and the same build. A reviewer ID is an audit label in this pilot. The authority to invoke acceptance must come from the protected environment.

```sh
./bin/runner accept --job "$JOB" --digest "$REVIEW_DIGEST" \
  --reviewer "$REVIEWER" --build "$APP_BUILD"
git status --short
git diff -- scenarios/auth-login.test.md plans/auth-login.plan.json protected/approvals.json
git add -- scenarios/auth-login.test.md plans/auth-login.plan.json protected/approvals.json
git diff --cached --check
git diff --cached
```

Check the staged files, including new ones. Commit only the reviewed paths, including the approval entry, in one revision. The launcher never commits or pushes this working checkout. A no-op proposal can simply be rejected. The accepted decision contains the job and packet digest. On a repair the Markdown stays byte-identical.

Before writing, acceptance reconstructs the review and rechecks base, candidate, evidence and digest. It writes the protected record last and restores previous bytes on a caught write failure. A process or machine crash can interrupt multiple file writes. Stop admissions and inspect Git and the job record before resuming. A stale binding blocks replay.

## Triage a failed run

Obtain a reproducible red result with the original checked-in submit label.

```sh
./bin/runner replay --scenario auth-login --browser chromium --build renamed
# The preceding command exits 1. Use its exact run ID.
./bin/runner diagnose --run "$FAILED_RUN" --harness claude --peer agy
```

Inspect `summary.json`, `provenance.json`, test annotations, screenshots and the first failing step from that same run. The following responses apply even if a model suggests an edit.

| Observation                                                                                    | Disposition                                                                             |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Unverified Bun, missing browser, invalid report, cleanup failure, timeout or blocked network   | Block as infrastructure. Restore the worker or policy first.                            |
| Reset failed, seed missing or unresolved fixture value                                         | Have the fixture owner repair or reset the fixture. Preserve the test.                  |
| Action succeeded and the page, copy, document or geometry is wrong                             | Report the product regression. An expectation change starts with a revised requirement. |
| Old submit locator missing, no previous effect, same fresh failure, one proven allowed alias   | Propose only the single action name change.                                             |
| Duplicate control, no matching alias, conflicting peer, unclear side effect or protected label | Abstain or reject. Resolve identity or product intent before trying again.              |

The only automatic edit proposal supported here changes the action-only submit name between `Sign In` and `Log in`. It cannot broaden the scope, change any expected value or repair a shared check target. The original case must reproduce on the same build in a fresh fixture. A changed heading in `main` must still fail even if a help panel says “Welcome back”.

## Recover without losing evidence

- **Provider outage.** Run `author` with `--transport disabled` to exercise the unresolved path. Confirm no approved file changed. Start a new job with the selected synthetic profile restored. Approved replays remain independent.
- **Changed base.** Reject the stale proposal and re-author or re-diagnose a new failed replay. Never transplant an old review digest.
- **Abandoned lock.** Check the owning process and exact job in `.runner/active/`, the job's `verify.lock` and `.runner/approval.lock`. Use `reject` for an inactive pending job. If a crash left an operation lock, preserve the state, reconcile the protected files with Git and have the controller owner clear only the confirmed abandoned lock. Never delete the whole state tree to get a pass.
- **Missing evidence.** Treat the result as unusable. Preserve it for investigation and collect fresh evidence on a known clean environment. Never manufacture an attachment or edit a receipt.
- **Rollback.** Suspend admissions and use `git revert <acceptance-commit>` on the single reviewed commit. Verify that the pair and manifest match their previous hashes. Run `./bin/runner validate` and replay against the selected application build. A genuine application rename can leave the reverted test red. Preserve both histories. The disposable pilot demonstrates rollback against `good`.

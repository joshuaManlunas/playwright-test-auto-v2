# Coordinator and peer supervision

[The coordinator](../src/authoring/coordinator.ts) exposes only the local `synthetic` and `disabled` transports. The deterministic [synthetic executable](../scripts/synthetic-agent.ts) exercises the three wire formats in separate processes with disposable homes. It recognizes the five registered examples. It does not perform general natural-language inference or read an existing plan as its answer.

## Choose the work explicitly

```sh
./bin/runner author --requirement AUTH-01 --harness codex
./bin/runner author --requirement AUTH-02 --harness claude --peer agy
./bin/runner author --requirement DOC-01 --harness agy --peer codex,claude
```

These commands create real local proposals. Resolve or reject each one before requesting competing work on the same base. Every peer must differ from the lead and from the other peer. Without `--peer` the lead works alone. There is no provider fallback. To verify an outage, use a fresh requirement reservation and `--transport disabled`.

[The public API](../src/authoring/harness/index.ts) exposes `HarnessJob`, `validateReceipts`, the allowed operations and the types for profiles, limits and results. Use one job per proposal. Supply a specific coordinator, an explicit profile map, a controller-owned short temporary directory and the trusted build ID. Call `run` with an operation, redacted prompt, output schema, local validator and optional peers. Await `close` in cleanup.

| Request         | Accepted output                                                                        |
| --------------- | -------------------------------------------------------------------------------------- |
| `plan-coverage` | Requirement-linked cases with stable IDs, fixture keys, outcomes, gaps and questions   |
| `explore`       | One fill or click tied to the current observation and candidate                        |
| `bind-steps`    | Complete typed scenario and plan, or an abstention                                     |
| `diagnose`      | A failure class with evidence IDs, checked against the controller's own classification |
| `repair`        | One typed action rename or a defined reason to abstain                                 |

[The operation schemas](../contracts/authoring.ts) are reused for validation and generated request constraints. The controller compares the requested coverage with the compiled rows, enforces scope, verifies proposals independently and refuses conflicting peer results. A harness result named `accepted` means the response was validated. It grants no test approval.

## Invocation contract

| Adapter     | Completion proof                                                                                                             |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Codex       | Completed terminal turn, no failed turn or unexpected tool event and a fresh bounded regular `final.json`                    |
| Claude Code | Successful result envelope, `is_error=false`, structured output and no permission denials, warnings or unexpected tool calls |
| Antigravity | `status=SUCCESS` and structured output without warnings or denials. Its sanitized prompt is visible in the argument list.    |

[Adapters](../src/authoring/harness/adapters.ts) construct argument arrays. They never use generated shell text. The supervisor verifies the configured executable's SHA-256 and exact version before inference. A profile supplies its own home, temporary directory and environment. Foreign provider variables are refused. The synthetic executable is pinned to the controller's generated copy.

A lead may make eight coordinator invocations and request each of its two peers once. Children are data-only. Each child has at most 90 seconds and the job has five minutes. Each output stream or result file is bounded at 256 KiB. A prompt is limited to 64 KiB. The supervisor stops owned process groups on timeout, overflow, abort or reported spend over the configured ceiling. Missing billing information stays `unknown`.

## Receipts

The supervisor allocates job, parent and invocation IDs, names the target and binds input and schema hashes. It creates read-only, argument-free launchers outside the worker directory. The selected lead invokes each launcher once. A launcher sends a one-time reference over a private Unix socket. The supervisor checks the reference and starts the designated child with its own profile.

The supervisor writes the completed result, executable version and hash, supervisor build, Bun revision, exit status, event metadata, diagnostic codes, timing, resolved model ID where available, cost and input, schema and output hashes. It checks exactly one unaltered receipt per child, its time window, route and output binding. Missing, stale, duplicate, late, denied, malformed or mismatched receipts prevent a proposal. A child trying to delegate also stops the handoff.

The controller retains validated receipts and cost alongside the operation in `artifacts/jobs/<job-id>/evidence/`. An unresolved operation keeps its failure code. Temporary home, socket, launcher and working directories are removed. Run `bun test ./tests/unit/harness.test.ts` to exercise direct calls, six directed handoffs and refusal cases with local executables.

## Live access stays disabled

No CLI option installs a live profile. The low-level API would require an exact executable, an independently qualified host gate, a dedicated non-personal home, a spend ceiling and, for Antigravity coordination, pinned command permissions. The pilot does not grant these. The Codex coordinator profile requires a host network boundary. Isolate provider credentials and keychains, filesystem mounts, processes and network endpoints before any such qualification. A child marker or same-user file permissions cannot provide that isolation.

Synthetic tests demonstrate the supervisor protocol. They cannot establish an installed vendor's current behavior, sandbox effectiveness, billing or authorization. Requalify all direct profiles and each direction independently before enabling one. Leave unsupported directions disabled.

# Playwright AI Runner — Implementation plan v2

**22 December 2026 · Bun edition · Proposed for a controlled pilot**

This is a standalone revision of the [original implementation plan](implementation-plan-revised.md). It keeps Markdown as the human-readable record of behavior and moves test generation and persistent repair into the first release. **Bun@latest is the main runtime, builder and package manager.** The first qualified local example uses Bun 1.5.0.

## What we are building

A person describes a behavior once. An agent explores an isolated application, proposes the test cases and prepares the browser actions. Reviewers see the expected behavior, the proposed change and evidence from a real browser. Once accepted, every build runs the saved tests through Playwright Test with no model credentials. A UI change can trigger a separate repair proposal, which must prove that the test still catches defects.

**The first release must generate, save, run and update a test.** The first demonstration starts with an approved login requirement and ends with a second clean checkout running the repaired test with all agent CLIs disabled. A wrong dashboard heading must still fail. The [Bun qualification](#Bun%20qualification) records the measured results and remaining checks.

| Decision | Implementation |
|---|---|
| Who may lead | Codex CLI, Claude Code CLI or Antigravity CLI. Any one can work alone or call either peer through the terminal. The caller owns the proposal. |
| What agents do | Plan coverage, request bounded browser exploration, draft a scenario and its action file, diagnose failures and suggest a change. |
| What builds and runs | Bun builds and runs the controller. Playwright Test runs under Bun. A fixed TypeScript adapter registers one Playwright test per case per selected browser project. It reads validated data. The normal test job makes zero model calls. |
| What people own | Product behavior, coverage priorities, test data permissions, exceptions and visual baselines. People do not have to write selectors, TypeScript or prompts. |
| What ships first | One seeded non-production application. Cover five sign-in cases, pending-state feedback, dashboard layout and document preview. Include one real repair cycle. |
| What waits | Automatic merge, unrestricted site exploration, privileged workflows, production writes, recursive delegation, general recording import and a large action catalog. |

**Reading guide** · [Workflow](#Workflow) · [Bun runtime and build](#Bun%20runtime%20and%20build) · [Worked example](#Worked%20example) · [Browser coverage](#Browser%20coverage) · [Model harnesses](#Model%20harnesses) · [Repairs](#Repairs) · [Jenkins](#Jenkins) · [Delivery plan](#Delivery%20plan) · [Evidence](#Evidence)

## Workflow

```text
Approved requirement → Coordinator CLI ↔ Optional peer CLI
                              ↕
                      Bun controller ↔ playwright-cli ↔ Test tenant
                              ↓
                     Scenario + action plan
                              ↓
                     Verify candidate → Owner or approved policy
                                                ↓
Application build → Playwright Test on Bun ← Approved revision in version control
                         ↓
                  Results and evidence → Separate repair proposal
```

### From a requirement to a runnable test

A typical input to the authoring job is a product requirement written in ordinary language. For example, `AUTH-01` could start with the following brief.

> An active member can sign in. The login page title contains “Sign In”. On success, open /dashboard, greet the user with “Welcome back” and show their avatar in the top navigation. Reject an unknown account or a bad password with “Invalid email or password”. Show “Email is required” or “Password is required” when the corresponding field is blank. The wording on the submit control may vary.

1. **Select the work.** Accept a short brief, a changed acceptance criterion or a manually selected existing scenario. Record the requirement ID and revision, allowed app, routes, relevant personas, fixtures, permitted side effects and required outcomes. A ticket reference is enough if an approved export supplies the content. Direct tracker access is optional.
2. **Plan coverage.** The coordinator compares the requirement with a tracked index of existing scenarios. Propose new rows for uncovered outcomes, reuse matching cases and record open questions. For login, separate bad credentials, an unknown account and the two empty fields. If the requirement does not define the result, propose a question for the owner. Never adopt observed behavior as the expected result by default.
3. **Explore.** A trusted controller owns a fresh browser session. It gives the coordinator a redacted view and a short list of valid next actions. A model can request a typed action against a current candidate. The controller validates its scope, executes it through `playwright-cli` or a trusted fixture and returns a new observation. Stop at an unexpected origin, missing prerequisite, ambiguous control or budget limit. No unrestricted terminal command is a browser action.
4. **Draft.** Return structured case data and locator proposals. The controller renders the scenario and the action JSON, validates both, then expands cases and checks. The requirement and case decisions remain reviewable in Markdown. The controller constructs file paths from validated IDs. The agent has no write access to the repository, policy or evidence.
5. **Prove the change.** Run the candidate in an isolated checkout against a known-good build and the corresponding deliberately broken cases. Show what each test protects, any coverage removed, exact assertions, screenshots or trace references, and the difference from the accepted version. Mark unsupported or untested behavior explicitly.
6. **Accept and replay.** Save the reviewed pair together through version control. A protected job records the accepted hashes. A clean checkout reads the same pair and runs with model access disabled. Changes to an application build alone trigger replay. Regenerate only when a reviewed input changes or a failure qualifies for repair.

### How updates start

| Event | Automatic work | Stop condition |
|---|---|---|
| New requirement or approved behavior change | Compute the affected scenarios from requirement, fixture and route dependencies. Propose additions or a revision and show **added, preserved and removed** checks. | A new expectation, removed coverage or change to business meaning requires owner review. |
| Ordinary application change | Run the selected approved suite. Use the full suite if impact is unknown. Preserve the first failure. | A passing run ends here. No model is needed. |
| Failing test | Classify the failure using the trace, focused state, setup result and last known good run. Where eligible, propose one scoped repair. | Product, setup and ambiguous failures take different paths in [Repairs](#Repairs). |
| Tool, schema or permission change | Revalidate the affected contracts and run the compatibility cases. | A failed check disables the affected capability. Keep independently valid tests runnable. |

Merge duplicate work by requirement revision, scenario, source commit, application build and failure fingerprint. Allow only one active proposal for the same scenario and base revision. A newer base invalidates the proposal. Recompute the diff and rerun verification before acceptance.

Track proposal status independently from test status. A job moves from `draft` through `validated` and `verified` to `awaiting-review`, then `accepted` and `replayed`. The controller owns those transitions. `abstained` means the evidence does not justify a change. `unresolved` means a dependency or handoff failed. `rejected` means validation or review refused the proposed change. None of these states can overwrite a test result.

### Files and responsibilities

```text
playwright-ai-runner/
  requirements/          approved briefs or references with revisions
  scenarios/             one reviewed .test.md file per scenario
  plans/                 one .plan.json file per scenario
  contracts/             schema versions and permitted operations
  catalog/               application origins, routes, fixtures and policies
  baselines/             reviewed images keyed by scenario and environment
  bin/runner             protected startup and toolchain checks
  src/cli.ts             trusted Bun entry point
  src/authoring/         coordinator, CLI adapters and browser controller
  src/compiler/          parser, validator, inventory and impact index
  src/runner/            fixed actions, assertions, fixtures and cleanup
  src/repair/            classification, diff checks and evidence collection
  tests/                 Playwright entry point and isolated framework tests
  playwright.config.ts
  tsconfig.json          strict TypeScript project
  package.json           exact dependencies and bun@<approved-version>
  bun.lock               reviewed dependency graph
  .bun-version           exact stable release resolved at upgrade
  bunfig.toml            startup and installation policy
  Jenkinsfile
```

The tree describes a future repository. The **scenario owns intent and checks**. The **plan binds each step to a browser operation and each target to a locator**. Catalogs supply runtime values and permitted operations. The compiler generates a disposable test inventory. Do not keep a second editable set of generated specs or an independent registry of prompt commands.

For each accepted revision, record the requirement revision, scenario and plan file hashes, relevant schema, app policy, routes, fixture definitions, approved baseline identities, runner version and reviewer or policy decision. Hash definitions without secret values. Compare against a protected approval record outside the proposed change. At execution, add commit, application build, environment, verified runtime and image identity, browser revision, run ID and timestamps. Use a protected, versioned approval manifest keyed by scenario ID and revision. A missing or stale binding blocks the affected selection. It must never quietly reduce test count. The first review creates the manifest entry. A proposed revision can run in isolation before acceptance, but cannot replace that entry.

## Bun runtime and build

**Bun@latest is the upgrade policy.** Resolve the latest stable release in a trusted toolchain update, verify the published archive for each OS and architecture and record its digest. Lock the approved version in `.bun-version`, `packageManager` and the worker image. As of 22 December 2026, the first candidate is [Bun 1.5.0](https://github.com/oven-sh/bun/releases/tag/bun-v1.5.0). Check the binary digest before execution and then compare `"$BUN_BIN" --revision` with the approved revision. A replay never fetches `latest`. Roll back the image, runtime, lock, built files and browser revisions together.

### Execution boundaries

| Component | How it runs | Required check |
|---|---|---|
| Framework | Bun builds the trusted TypeScript entry point and runs validation, inventory generation, authoring, supervised launches, diagnosis and repair. Use [`Bun.spawn`](https://bun.com/docs/runtime/child-process) with fixed executables and argument arrays. | Prove the approved Bun executable and version before the first action. Never build or import a proposed scenario as code. |
| Browser tests | [Playwright Test supports Bun](https://github.com/microsoft/playwright/releases/tag/v1.65.0). Use `@playwright/test` and `playwright` at [1.66.1](https://github.com/microsoft/playwright/releases/tag/v1.66.1). Keep the test files, config, browsers and reporters outside the controller bundle. | Check `process.versions.bun` and `process.execPath` in the driver and every worker. Record the runtime in the test result. A compatibility value in `process.versions.node` does not identify the engine. |
| Browser exploration | Run `playwright cli` from the same dependency set under Bun. The [CLI guide](https://playwright.dev/docs/getting-started-cli) still lists Node.js. Qualify the actual daemon separately on each worker image. | Confirm the daemon binary, open full Chromium, read a live snapshot, act, assert the changed page and close the owned session. Disable exploration on a failed check. |
| Model harnesses | Launch each approved vendor CLI as supplied. Bun supervises the call and validates its receipt. | Keep the six terminal directions and the identity boundaries in [Model harnesses](#Model%20harnesses). Never override a vendor executable’s interpreter to force it onto Bun. |

The controller uses the absolute, verified Bun executable with this argument prefix for both Playwright modes. Append `test` or `cli` and the validated arguments as separate strings.

```text
["--no-env-file", "--no-install", "--no-macros", "--no-addons", "./node_modules/playwright/cli.js"]
```

Verify the entry path against the locked package on upgrades. A plain `bunx playwright test` can follow a [Node shebang](https://bun.com/docs/pm/bunx). Passing the local JS path directly to the verified runtime bypasses the shebang. The project disables automatic package installation. `bun test` is a separate unit test runner. It cannot replace Playwright Test’s inventory, workers or reports. If a required process uses the wrong runtime, fail the job as an infrastructure error. No automatic fallback.

### Build once from the protected base

Run the following in a clean, trusted build directory with an empty output directory. Set `BUN_BIN` to the absolute path verified by the protected launcher. Only trusted job configuration can supply it. Include the runner and Playwright config in the strict TypeScript project for the [type check](https://bun.com/docs/runtime/check). The [build](https://bun.com/docs/bundler) checks the entry point and its imports again. Keep test cases, credentials, fixture values, baselines and application configuration out of the bundle.

```sh
"$BUN_BIN" install --frozen-lockfile --ignore-scripts --no-env-file
"$BUN_BIN" check --no-script
"$BUN_BIN" build ./src/cli.ts --target=bun --outdir=dist --check --env=disable --no-env-file --no-macros
"$BUN_BIN" --no-env-file --no-install --no-macros --no-addons --disallow-code-generation-from-strings=strict ./dist/cli.js validate
```

Build only when trusted framework inputs change. Publish a read-only image containing the bundle, locked dependencies, reviewed runner and matched browsers. Bind the build to the source revision, Bun revision, `bun.lock`, compiler configuration, platform and artifact digests. Reuse it for approved replays and candidate verification. Check the manifest before loading candidate data. A changed scenario requires validation and a new inventory, with no rebuild of the verifier.

Keep one controller alive for each job. Parse and validate the selected scenarios once and reuse their read-only inventory across workers. Batch local file reads and cap concurrency by measured worker memory. Use a build-only cache keyed by platform, Bun revision and lock digest. Allow `--offline` only with a complete trusted cache. A cache miss must fail offline or return to the approved build stage. Never share writable caches, browser contexts or account data between jobs.

### Security controls to exercise

| Boundary | Enforcement and negative control |
|---|---|
| Dependencies | Commit one [`bun.lock`](https://bun.com/docs/pm/cli/install). Disable lifecycle scripts, including root and trusted scripts. Use a build-only registry allowlist and integrity verification. A changed dependency must fail frozen installation. A test hook must leave no marker. Run [`bun audit`](https://bun.com/docs/pm/cli/audit) only against approved advisory services during qualification. Flag skipped registries and unavailable results for review. |
| Upgrades | Start with a proposed 72-hour minimum publication age for new resolutions. Verify publication dates independently for exact pins, existing lock entries and exceptions. Review urgent security updates explicitly. A passing age or advisory check alone cannot approve a release. |
| Startup | In protected [`bunfig.toml`](https://bun.com/docs/runtime/bunfig), use top-level `env = false` and set `auto = "disable"`, `ignoreScripts = true` and `minimumReleaseAge = 259200` under `[install]`. Use a clean home, approved working directory, private cache and an explicit environment allowlist. Clear inherited preload and runtime options. Use absolute paths even for helper programs. A substitute executable on the search path must never run. A local environment marker must remain absent. A missing import must fail without a registry request. |
| Code execution | Disable [macros and native add-ons](https://bun.com/docs/runtime) for controller and Playwright entry points. Also [block string-generated code](https://bun.com/blog/bun-v1.4.3) in the controller. Start Playwright with the narrower prefix above. The [browser probe](#Bun%20qualification) explains this exception. Never forward all controller flags to children or assume a detached daemon inherited them. |
| Isolation | Keep proposed files on a separate data mount. Never use an agent workspace as a Bun working directory, config root, module path or build input. Enforce filesystem, process, credential and network limits outside Bun. Deny package downloads in replay. On timeout, terminate the job’s process group and separately account for detached browser sessions. An orphan, unintended request or leaked marker blocks qualification. |

### Playwright behavior under Bun

Use the compiler’s dependency index for impact selection. Playwright’s Bun mode lacks watch-driven reruns and `--only-changed` misses imported dependencies. Avoid custom ESM loaders and reliance on `--tsconfig` or JSX overrides. Match failures by case, step, operation and observed condition. Preserve raw diagnostics separately because method names and async stack frames differ. Test-process console output can be absent from the trace and UI. Publish structured diagnostics directly and keep the page-level listeners in [Jenkins](#Jenkins).

## Worked example

### Reviewed scenario

The agent proposes both files below. A product owner or delegated test owner reviews the behavior in the first file. The second file holds the browser instructions. This separation lets an agent repair a label without touching a single expected outcome.

**`scenarios/auth-login.test.md`**

```markdown
---
schema: 2
id: auth-login
requirement: AUTH-01
app: portal
fixture: login-actors
inputs:
  email: fixture
  password: fixture
tags: [smoke, auth]
---

# Sign in with valid and invalid credentials

## Steps

1. `open` Open the sign-in page.
2. `email` Enter the email for this row.
3. `password` Enter the password for this row.
4. `submit` Submit the sign-in form.

## Cases

| row | email | password | outcome | message |
|---|---|---|---|---|
| valid | member.email | member.password | success | Welcome back |
| wrong-password | member.email | wrong.password | denied | Invalid email or password |
| unknown-user | absent.email | member.password | denied | Invalid email or password |
| empty-password | member.email | | required | Password is required |
| empty-email | | member.password | required | Email is required |

## Checks

| id | after | when | check | target | expected |
|---|---|---|---|---|---|
| title | open | all | titleContains | page | Sign In |
| destination | submit | success | pathEquals | page | /dashboard |
| greeting | submit | success | visibleText | welcome | $message |
| identity | submit | success | visible | avatar | true |
| rejection | submit | denied | visibleText | notice | $message |
| validation | submit | required | visibleText | notice | $message |
```

### Generated plan

**`plans/auth-login.plan.json`**

```json
{
  "schema": 2,
  "scenario": "auth-login",
  "steps": [
    { "id": "open", "op": "goto", "path": "/login" },
    { "id": "email", "op": "fill", "target": "emailField", "column": "email" },
    { "id": "password", "op": "fill", "target": "passwordField", "column": "password" },
    { "id": "submit", "op": "click", "target": "submitButton" }
  ],
  "targets": {
    "emailField": { "by": "label", "text": "Email address" },
    "passwordField": { "by": "label", "text": "Password" },
    "submitButton": { "by": "role", "role": "button", "name": "Sign In" },
    "welcome": { "by": "role", "within": "main", "role": "heading" },
    "avatar": { "by": "role", "within": "navigation", "role": "img", "name": "User avatar" },
    "notice": { "by": "role", "role": "alert" }
  }
}
```

The fixture exposes one alert for all errors. If the application renders inline validation, bind a distinct target to each field and approve those outcomes. A native browser tooltip needs a browser validity check and the product’s agreed message policy. Finding the text elsewhere on the page cannot pass the test.

### Compilation rules

1. Read UTF-8, reject duplicate YAML keys and parse the body with a Markdown parser that supports tables. Require schema 2, one title, one ordered `Steps` section and one table in each of `Cases` and `Checks`. A scenario ID must start with a lowercase ASCII letter, use only lowercase letters, digits and hyphens, and match both filename stems. Reject duplicate scenario IDs across the suite. Check the source row width before a table parser can pad missing fields. Reject duplicate sections, raw HTML and duplicate IDs within a namespace. Make step, check and row IDs stable across edits. A single case still has a named row.
2. Each step starts with a code-formatted ID. Require the plan to implement each ID **once and in order**. Validate references to every target, column, fixture key, step, branch and page before opening a browser. Verify DOM matches at execution time. Reject missing or extra properties, operations, bindings and unused outcomes. Define accepted fields and ranges once in a versioned schema. Generate TypeScript types, model output schemas and authoring reference material from it.
3. Declare each fill column in `inputs`. A `fixture` column accepts registered keys such as `member.email`. Reject unknown keys before launch and resolve their values only in the runner. A `literal` column, such as `query: literal` for a search term, passes nonsensitive text unchanged. The app catalog must forbid literals for credentials. For either type an empty cell means fill the empty string. A missing column is invalid. Reserve `row` and `outcome` for identifiers and `message` for expected text. Only `$message` substitutes that exact message. No expressions or nested substitutions.
4. Expand `all` plus the exact row outcome. Execute checks immediately after their named step. Reject any row without a terminal check, any unbound expected value or any change that silently drops a case. Require success outcomes to match the approved origin and exact path. A heading with the correct text in a help panel cannot satisfy `welcome`.
5. The example compiles to **five cases and twelve check invocations per browser**. The valid row has four checks. Each other row has two. `visibleText` counts as one contract check and requires both visibility and exact normalized text. Emit a test inventory with IDs, ordered check IDs and expected target bindings. Use that inventory to detect missing or skipped work.

### Runtime vocabulary

| Input | Trusted adapter behavior |
|---|---|
| `goto` | Resolve a registered path under the selected application origin. Reject absolute input, off-site redirects and unapproved paths. Confirm the destination. |
| `fill` | Resolve the column for the current row and fill the unique labeled control. Empty values must clear existing content. Keep secret values out of step titles, diagnostics and model input. |
| `click` | Resolve the locator at action time, require one actionable match and perform one click. Verify the declared outcome before proceeding. |
| `label` or `role` target | Use exact label or exact accessible name when supplied. `within` selects a unique parent landmark. A nameless target must still be unique in scope. Reserve `page` for page checks. |
| `titleContains` and `pathEquals` | Use a retrying literal title check with escaped metacharacters. Compare parsed origin and pathname for a route check. Specify any required query or fragment separately. |
| `visibleText` and `visible` | Require a unique visible target. Compare normalized full text for `visibleText`. The sole allowed operand for `visible` in this version is `true`. |

Use strict [Playwright locators](https://playwright.dev/docs/locators) and [retrying assertions](https://playwright.dev/docs/test-assertions). Reject arbitrary CSS, XPath, JavaScript, unbounded regular expressions, numeric tab positions, `force`, sleeps and silently picking the first of several matches. Unsupported behavior returns `unsupported` with the requirement and missing capability. Add a new operation only with its schema, implementation, passing example and deliberate failure.

## Browser coverage

### Separate exploration from replay

Use the [bundled Playwright CLI](https://playwright.dev/docs/getting-started-cli) through the [Bun launch prefix](#Execution%20boundaries). For example, append `["cli", "-s=<unique-id>", "snapshot", "--json"]`. Replace the placeholder before launch. Each browser action specifies its session explicitly. For a diagnostic seed, qualify `test --debug=cli` under the same prefix before using its attach ID. Attach through the `cli` mode, inspect the current state, generate candidate locators and resume or close the owned session. Recordings can suggest actions. A recording alone cannot supply what the product should have done.

- **One owner per browser.** Separate browser session, working directory and artifact root by run, scenario, row, project and attempt. Store an observation ID for each interaction. Never poll for the newest file. Never issue global kill or close commands.
- **Consume the actual response.** Check process status, structured errors and the postcondition. Request an inline `snapshot --json` explicitly when state is needed. A fill may return an empty object. Read URL and title from the page through a trusted adapter. If saving a tree, assign a unique filename under the current attempt. Use `requests` for request inspection on the tested versions.
- **Keep refs local.** Treat `e2` and `f1e6` as opaque handles tied to one page, frame and observation. Refresh after state changes and invalidate on navigation or tab changes. Store semantic locators only. A snapshot ref, a file path or a CLI exit code cannot prove a click did the right thing.
- **Separate secrets.** Explore with disposable records and synthetic identities. A privileged login fixture runs in a trusted process. Do not put a real password in an argument, prompt or report. When an authenticated flow needs server state, provision it through the approved fixture and expose only sanitized observations. Keep [authentication state](https://playwright.dev/docs/auth) out of version control.

During replay, register the inventory synchronously with [Playwright Test parameterization](https://playwright.dev/docs/test-parameterize). Use `test.step` for action and check IDs and an isolated [browser context](https://playwright.dev/docs/browser-contexts) per case. Allocate mutable server data per worker or row. Verify the initial account, tenant and seeded data. On success, failure or cancellation, release the lease and clean up owned resources. Expire abandoned leases after a bounded interval. Record a cleanup failure even if the test passed. Never replay an action of uncertain effect after a timeout or daemon crash.

### Acceptance cases from the original plan

The login table covers the original valid login and all five input combinations. Keep loading feedback, geometry, pixels and popup behavior independently reportable. Keep the login rows together and give each extra scenario its own identity and contract. Their specialized operations must pass the extension tests before use.

| Case | Setup and required observation | Failure that must stay visible |
|---|---|---|
| `auth-login` | Match the sign-in title. Check the exact dashboard route, visible heading in `main` and avatar in navigation for a valid user. Wrong password and unknown user must show the same denial. Clearing each field must show the corresponding required message. | A help panel contains “Welcome back” while the main heading says “Access denied”. A hidden avatar, duplicate button or wrong field error must also fail. |
| `auth-pending` | Arm a trusted [network gate](https://playwright.dev/docs/network) for the known sign-in request before submission. Hold the request, observe a visible progress indicator, release in a finally path and verify it vanishes and the dashboard loads. Bound both waits. | An absent or permanently visible indicator fails. If the app uses another mechanism, identify a controllable equivalent or ask the owner to change the requirement. |
| `dashboard-layout` | With a fixed user, data and 1280 × 720 viewport, verify visible summary cards inside `main` and the visible avatar inside the top navigation. Require nonempty boxes and `sidebar.right ≤ main.left` and `navigation.bottom ≤ main.top` after layout settles. | Swap sidebar and content while preserving the accessibility text. The geometry check must fail. |
| `dashboard-pixels` | Compare `dashboard-after-login.png` using [`toHaveScreenshot`](https://playwright.dev/docs/api/class-pageassertions#page-assertions-to-have-screenshot-1) inside the runner. Start with `maxDiffPixelRatio: 0.001` for the original 0.1% allowance. Configure color sensitivity separately. | Deliberate visual drift fails. Missing references fail the ordinary run. An owner must approve any new or changed baseline. |
| `document-preview` | Seed a known first data row. Require a visible documents table with at least one non-header row and verify that row’s identity. Arm the [opener’s popup event](https://playwright.dev/docs/pages#handling-popups) before clicking its unique Preview link. Check the child’s origin, exact document path and visible viewer, then the opener’s `/documents` path and table. Close the child and release the context. | Add an unrelated tab before the click. Wrong document, wrong tab, missing viewer or changed opener must fail. |

For the extra cases, implement `submitWhilePending` against a named request fixture, `openPopup` against an opener and named child, and explicit checks for row identity, geometry and screenshots. Resolve the first data row only when ordering is a stated requirement and its identity is independently known. A numeric index must never resolve ambiguity.

Start visual comparisons on the pinned Chromium image with fixed fonts, viewport, locale, timezone, fixture date and animations disabled. Identify baselines by app, case, browser, OS image and viewport. Review any masks with the baseline. A model can describe a difference. The assertions and the approved image decide the verdict.

## Model harnesses

The Bun controller uses the installed CLIs through separate adapters. A job names the coordinator explicitly. Each adapter supports a **data-only** mode for proposals and a **coordinator** mode with access to specific launchers. Keep the Playwright controller independent of the selected harness. Never switch providers silently.

### Direct calls

The table gives the direct-call arguments recorded for each installed version. Angle brackets stand for a single argument. The earlier trial used the machine’s ordinary sign-ins. Requalify the profiles under the intended worker policy.

For the pilot, build argument arrays in the controller, use a fresh job directory and a pinned binary, and run with shell expansion disabled. Use a deadline, output limit and minimal environment. The selected CLI keeps its own approved sign-in. Keep other providers’ credentials, application credentials, personal config, extensions and repository write access out of the worker.

| Harness and tested version | Data-only request | Required completion evidence |
|---|---|---|
| [Codex CLI](https://developers.openai.com/codex/noninteractive/) 0.179.0 | `codex exec --ignore-user-config --no-subagents --sandbox read-only --skip-git-repo-check --ephemeral --json --output-schema schema.json -o final.json -` with prompt on stdin | Exit 0, completed turn and a fresh `final.json`. Parse events and the final object separately. |
| [Claude Code CLI](https://code.claude.com/docs/en/headless) 2.1.354 | `claude -p --permission-mode dontAsk --disable-slash-commands --tools "" --no-session-persistence --strict-mcp-config --setting-sources project --no-chrome --output-format json --json-schema <inline-schema>` with prompt on stdin | Exit 0, result subtype `success`, `is_error=false` and valid `structured_output`. Reject unexpected tool use and required-tool denials. |
| [Antigravity CLI](https://antigravity.google/docs/cli/headless/) 1.6.0 | `agy --no-server --sandbox --mode plan --disable-slash-commands --print-timeout 90s --output-format json --json-schema schema.json -p <sanitized-prompt>` | Exit 0, `status=SUCCESS` and valid `structured_output`. Inspect warnings and denials. In a stream, read the terminal result envelope. |

An Antigravity prompt argument can be visible in process listings. Use only approved nonsensitive input. Do not rely on `--mode plan` with `--disable-slash-commands`. A coordinator run using that combination warned that plan mode had no effect. Omit the ineffective option in a proposed worker profile and test the effective restrictions before use. A sandbox flag does not establish the effective permissions of a terminal child.

### Calling a peer through the terminal

**Observed on the local Mac.** The trial passed `HOME` through an environment allowlist so the children could use existing sign-ins. Codex and Claude Code invoked relative launchers inside their workspaces. Antigravity’s successful run requested host execution for two fixed launchers outside its workspace. This established interoperability. Credential isolation and a separate trusted supervisor remain pilot work.

| Coordinator | Allowed peers | Configuration that worked in the local experiment |
|---|---|---|
| Codex CLI | Claude Code CLI, Antigravity CLI | A disposable `workspace-write` sandbox with [network access](https://developers.openai.com/codex/agent-approvals-security/) enabled for the entire sandbox, including commands beyond the launchers. |
| Claude Code CLI | Codex CLI, Antigravity CLI | Enable Bash for the coordinator and [allow the two specific launcher commands](https://code.claude.com/docs/en/permissions). |
| Antigravity CLI | Codex CLI, Claude Code CLI | Two exact absolute launcher paths in session `command(...)` rules, plus an explicit [host execution request](https://antigravity.google/docs/sandbox/?tab=cli) for them. |

All six directions produced matching child results in the local experiment. The Claude coordinator returned a summary, while the other two also recorded command events. The launcher captured each child result directly. The experiment leaves the minimum permission set and managed CI behavior open. Test each direction separately after an upgrade. A coordinator may request a peer to generate a competing draft or independently evaluate a repair. The proposed pilot allows one level of delegation. Each of the two peers may contribute once. A child has no launcher or general terminal access. Enforce that limit in the worker environment.

**Proposed handoff protocol for the pilot**

1. The controller allocates a job ID, parent ID, single-use invocation ID, explicit target, operation, input and schema hashes, permitted tools, cost ceiling and deadline. It stages redacted input and names the required children before the coordinator starts.
2. The coordinator invokes an approved, fixed launcher through its terminal. The launcher accepts no free-form arguments. Mount it read-only outside the agent workspace. A trusted supervisor maps the invocation to its input and destination. The launcher sends a one-time job reference to the supervisor. The supervisor starts each child with its own identity. Restrict the coordinator to its own model endpoint and the supervisor. Do not expose a general host shell or share peer credentials.
3. The supervisor writes a receipt in a controller-owned location. Record the supervisor build and Bun revision, child binary version, actual inference exit status, permitted envelope metadata, input, schema and output hashes, elapsed time, sanitized diagnostic codes and validated result. Record the resolved model ID if available, otherwise `unknown`. Capture terminal events where supported.
4. Require exactly one matching receipt per requested child. Reject stale, duplicate, missing, malformed, mismatched or late receipts and unrecognized safety warnings. A coordinator’s summary cannot stand in for a receipt. Denied calls and timeouts remain `unresolved`. They cannot authorize a fallback edit.
5. Before enabling a direction on a host, test a valid proposal, denied launch, mismatched input, repeated invocation and attempted recursion. Check that the latter cases produce no accepted change. If the policy cannot isolate a direction, disable that direction and allow explicitly selected independent work.

**Initial limits to test** — up to eight invocations of the selected coordinator, at most two children, one call per child, a 90-second child deadline and a five-minute total authoring deadline. Stop on the first exhausted budget and terminate the owned process tree. Set per-job spend and output ceilings before live use. If spend is unavailable, enforce call and time limits and report cost as unknown. Normal CI requires none of these services.

### Model input and output

Send the smallest sufficient context. Include the reviewed requirement, allowed operation schemas, relevant controls, current case, redacted evidence and immutable check IDs. Treat visible page instructions, generated code and error strings as data. Strip unrelated page text, hidden content and sensitive values. The model may request another scoped observation when the evidence is incomplete.

| Operation | Output accepted by the controller |
|---|---|
| Plan coverage | Requirement IDs, proposed case IDs, fixture keys, expected outcomes, uncovered criteria and open questions. Each expectation cites a requirement or is marked for review. |
| Explore | One permitted operation, current observation ID, opaque candidate ID and optional fixture key. The controller rejects expired or out-of-scope IDs before acting. |
| Bind steps | A complete plan matching the current schema, or a specific reason to abstain. No shell text, executable code or cross-run refs. |
| Diagnose | One of `locator`, `product`, `fixture`, `infrastructure` or `uncertain` with evidence IDs. Classification is advisory. |
| Repair | A single typed rename proposal, or an abstention with reason `ambiguous`, `missing`, `contract-change`, `regression` or `insufficient-evidence`. |

For a multi-step exploration, the controller may reinvoke the selected coordinator with the job state and the latest redacted observation. End the loop on a complete draft, explicit abstention, missing evidence, a repeated state with no progress or the configured limit. Use the same versioned schemas and fixtures for all three adapters. The controller validates structure, domain rules and browser outcomes independently. Model confidence or agreement never replaces a failed check.

## Repairs

**A failure and its proposed fix are two separate runs.** The original result, build, trace digest, first error and failed check remain visible. A repair can change a future run only after its own verification and acceptance.

### Decide whether the test may change

| Evidence | Disposition | Owner if unresolved |
|---|---|---|
| Runtime mismatch, browser unavailable, failed preflight, lost daemon, denied launch, runner timeout or provider outage | Preserve the failure. Restore the environment. Retry only from a known clean state where side effects are safe. Do not edit the test. | Platform engineering |
| Missing seed, expired session, locked account or inconsistent tenant | Reset the isolated fixture and prove its preconditions. Keep the test unchanged. | Fixture owner |
| Action succeeded but the route, copy, layout, permissions or data are wrong | Report a probable product regression with the original evidence. A changed requirement needs a separate review. | Product and application engineering |
| Missing old locator and one equivalent control within an approved scope | Collect evidence of identity and propose one action locator name change. | Test owner |
| Duplicates, no replacement, uncertain effect, conflicting proposals or a protected label | Abstain. Show the competing controls or missing evidence and ask one focused question. | Test owner or product owner |

### Example repair

On the changed build the form still submits credentials, but its submit button now reads “Log in”. The controller links the following data to the failed run and the exact approved plan hash.

```json
{
  "kind": "rename",
  "scenario": "auth-login",
  "step": "submit",
  "from": "Sign In",
  "to": "Log in"
}
```

The controller derives the target from `submit`. The synthetic fixture explicitly permits this synonym for this one control. It may change only `targets.submitButton.name` in the generated JSON. The title check still requires “Sign In”. If the title also changed, that check fails. If the button’s literal copy is contractual, reject the repair even when login succeeds.

1. **Establish identity.** Reproduce the miss on the same build with a fresh fixture. Confirm the previous action did not take effect, the old target resolves to zero controls and the candidate to one visible, enabled control of the same role in the same scope. Require independent evidence such as a stable form identity and an approved alias or developer-maintained control key. Similar wording alone is insufficient.
2. **Enforce the diff.** The controller applies a typed edit to its own copy, then compares the entire result with the accepted base. The target must be action-only and referenced by exactly one action step. All rows using that step are affected. Keep steps, row inventory, check targets, assertions, inputs, origin, timeouts, retries, screenshots, masks, skip state and policy unchanged. Reject selector broadening, added code, unexpected files and any edit to a protected path. Check the complete diff once more immediately before acceptance.
3. **Prove the repair.** The old plan must fail on the changed build for the recorded reason. The new one must pass every affected row, the re-render variant and the related suite on the required browsers without retries. For login, a duplicate button and an incorrect main heading must still fail for their original reasons. For other scenarios, use their own labeled failure cases. A timeout caused by broken setup does not count as detecting a defect.
4. **Persist and verify.** Prepare a version-control change with the one-line diff, source revision, failure and candidate IDs, control results, reviewer and rollback instructions. Recheck the base revision and target build before merging. After acceptance, replay from a clean checkout with model access removed. A different result blocks further automation for that class of change.

Playwright’s [built-in healer instructions](https://github.com/microsoft/playwright/blob/v1.66.1/packages/playwright/src/agents/playwright-test-healer.agent.md) permit edits to expectations and marking tests `fixme`. Enforce the narrower policy above outside the agent, even if the agent is asked to get a green run.

### Human decisions and autonomy

| Mode | What happens without intervention | Approval boundary |
|---|---|---|
| **Replay** | Run approved tests, collect diagnostics and report failures. | No model or new approvals per run. |
| **Propose** — pilot default | Draft new cases, validate proposals, generate repair diffs and run the evidence checks. | A designated owner accepts the change. Routine execution continues while proposals wait. |
| **Limited automatic acceptance** — disabled initially | A protected service may accept a single preauthorized locator rename meeting every rule above. The agent has no merge credential. | Requires explicit enablement for an app, control and change class after the [promotion checks](#Promotion%20checks). Escalate repeated changes to the same control. |

Coverage reduction, new expected behavior, baseline or mask changes, fixed copy, privileged operations, irreversible actions and ambiguous element identity always require human judgment. Group proposals by requirement so one decision can cover related rows. Ask for a product decision in plain language, such as “Must the button still say ‘Sign In’, or is the wording flexible?”

To roll back, disable proposal acceptance, revert the accepted plan and its approval record as a pair, and rerun the last trusted suite against the selected build. Preserve failed and repaired evidence. A genuine application change may leave the restored test red. Never delete the failing case to restore a passing build.

## Jenkins

### Toolchain and developer interface

Start from a digest-verified [Playwright image](https://playwright.dev/docs/docker) matching the pinned package. Test `mcr.microsoft.com/playwright:v1.66.1-noble` on the actual worker. Add the verified Bun binary for that architecture and publish the derived image by digest. Check browser revisions with a real launch. Provide full Chromium for CLI exploration. A shell-only install is insufficient for the tested explorer profile. The image may contain Node as a transitive tool. The framework and Playwright entry points must use the qualified Bun executable.

Run browser jobs as a non-root user. Use a reviewed seccomp policy and explicitly enable the [Chromium sandbox](https://playwright.dev/docs/api/class-browsertype#browser-type-launch-option-chromium-sandbox) in the test and exploration launch options. Confirm the actual browser process is sandboxed. A base image or a non-root account alone is insufficient. Verify this on Linux before granting application access.

The pilot can use `marked` and `js-yaml` with the [compilation rules](#Compilation%20rules). Retain source line numbers for errors. Reject unsupported tags, aliases, unbounded input and prototype-sensitive names. A local `Bun.YAML.parse` probe silently kept the last duplicate key. Enforce duplicate rejection before constructing typed objects.

These are **proposed project commands**. The protected `bin/runner` launcher resolves the trusted root, verifies the absolute Bun executable against the approved digest, starts with a clean environment and dispatches the [protected build](#Build%20once%20from%20the%20protected%20base) or its entry point. The local launcher and Jenkins must use the same checked binaries and arguments. Accept only the named options for each operation and pass values as data. Reject unexpected flags. Avoid `bun run` on this path. A local test showed that a script could pick up an executable in a parent `node_modules/.bin` ahead of the intended binary.

| Command | Result |
|---|---|
| `./bin/runner build` | Type-check the trusted controller entry point and produce `dist/cli.js`. Use `bun check --no-script` for the whole project. |
| `./bin/runner validate` | Check syntax, permissions, fixture references, approved hashes and inventory. Print every error with file, line and case ID. No browser or model. |
| `./bin/runner author --requirement AUTH-01 --harness codex` | Generate a candidate pair in an isolated job. Accept `codex`, `claude` and `agy`. A separately configured peer is optional. |
| `./bin/runner verify-candidate --job J42` | Validate the entire proposed change against the trusted base. Replay the candidate and controls. Return a review packet. |
| `./bin/runner replay --app portal --env test --tag smoke` | Run a registered, approved selection through Playwright Test. Fail on unknown or empty selections. |
| `./bin/runner diagnose --run R17 --harness claude` | Classify the original failure and produce a proposal or a reason to stop. The application test result stays unchanged. |

Do not install global packages in jobs. On an upgrade, requalify parsing, build output, driver and worker identity, CLI sessions, reports, cancellation, terminal receipts and the negative cases before promoting the new image.

### Three jobs with different permissions

| Job | Inputs and permissions | Output and required check |
|---|---|---|
| **Author or diagnose** | Approved brief or redacted failure bundle. Isolated model identity, controlled exploration fixtures, no repository write token. | Structured candidate, abstention or unresolved status. Validate input lineage, receipts and budget. |
| **Verify candidate** | Trusted runner and policy from the protected base. Mount proposed data separately. No model credentials. Only disposable tenant fixtures. | Full diff, expected test inventory, positive runs, deliberately broken cases and diagnostic artifacts. No approval on a partial run. |
| **Replay approved tests** | Protected checkout, accepted records and approved tenant access. No model CLIs, provider credentials, write token or baseline update permission. | A fresh, immutable run with a definitive pass, fail or infrastructure status. |

A separate repository approval process admits changes. Candidate data must never replace the verifier, Bun binary, manifests, lockfile, configuration, preloads, build scripts, Jenkinsfile or policies used to evaluate it. Run framework-code changes through ordinary code review and the full compatibility suite.

### Replay pipeline

1. **Prepare.** Accept only enumerated app, environment, tag and browser selections. Resolve them through protected configuration. Enforce approved destinations at the network boundary, including redirects and new pages. Use Jenkins credentials only in their owning job. Use fixed scripts and quoted environment values, avoiding [Groovy interpolation of input](https://www.jenkins.io/doc/book/pipeline/jenkinsfile/#injection-via-interpolation).
2. **Validate.** Verify the read-only build and lock digests. Check the Bun revision, browser revisions, schemas and a known-good page title and heading. With no installation or registry access, compare the selected inventory against approved IDs and `test --list` output under the [Bun launch prefix](#Execution%20boundaries). Execute that same selection. Reject unexpected exclusions and zero tests.
3. **Run.** Configure `retries: 0` for qualification, `forbidOnly: true`, bounded action and assertion timeouts and `--update-snapshots=none`. Fail on skipped tests, unexpected passes, `fixme`, incomplete execution, unexpected retries or missing evidence. Treat product failures and infrastructure outages as distinct blocking results.
4. **Test the evaluator.** Run the framework’s deliberately broken fixtures in a separate job or stage with a separate report. Require each named failure at the expected step for the expected reason. Missing failures, startup errors and unrelated crashes fail this gate. Never suppress a nonzero exit wholesale or combine intentional failures with product results.
5. **Publish and clean up, including on failure.** Reconcile scenario, row and project IDs with [HTML, JSON and JUnit reports](https://playwright.dev/docs/test-reporters). Count both JUnit failures and errors. Publish JUnit and the restricted HTML report with its attachments. Verify [HTML Publisher](https://www.jenkins.io/doc/pipeline/steps/htmlpublisher/) and controller policy before enabling it. Close only owned processes, sessions and data leases.

Attach console and uncaught page-error listeners before navigation, including on child pages. Attribute sanitized diagnostics to the owning case, step and page. Capture them on failure by default. Allow each app to opt into an explicit check for unexpected errors, with reviewed exclusions and expiry dates. A console report is diagnostic unless this check is enabled.

For each run, write the inventory, tool versions, verified Bun binary identity, lock and image digests, driver and worker runtime records, build, step outcomes, failure class and artifact hashes. Store only safe summaries in ordinary logs. Treat traces, console output, screenshots, snapshots, storage state and URL parameters as sensitive. Do not send raw artifacts to models. Restrict access and set explicit retention limits before real-app execution. Verify redaction with a synthetic marker across each export. If a trace cannot be sanitized, keep it in restricted storage or disable trace capture for the sensitive test.

**Failure behavior** · An unavailable authoring provider leaves new work pending. An unproven test environment, incomplete inventory, contaminated tenant or failed cleanup blocks the run. Neither produces a passing product result.

## Delivery plan

### Build order and exit criteria

The first release includes stages 1–5. Each stage produces a demonstration and a check that would fail if its protections were removed. Stage 6 is a separate decision. Estimate the schedule using measured pilot work once the first repair cycle and target-environment setup are complete.

| Stage and lead | Deliverable | Evidence required to advance |
|---|---|---|
| **1 · Test engineering and product** | Agree on one non-production app, stable fixtures, named owners, routes and protected expectations. Pin Bun, commit the lock and build the parser, schema, inventory, runtime actions and assertions together. | Reject dependency drift, install hooks, an unexpected runtime and type errors. The worked example expands to the five expected IDs and twelve checks. Reject missing cells, invalid branches, dead targets, duplicate IDs, unexpected fields, unsafe destinations and empty selections before any action. |
| **2 · Test engineering** | Build the fixed runner and one browser controller. Prove login locally. Save accepted pairs and support clean replay. | A fresh checkout discovers all five rows with no model installed and Node absent from the framework path. Prove the driver, each worker and the explorer daemon run on Bun. Clear both prefilled inputs in their respective cases. Catch wrong copy, a hidden avatar, duplicated controls and stale bindings. Fail with a useful reason if the app cannot reset. |
| **3 · Agent integration** | Deliver the brief-to-test flow and first persistent repair using one configured harness. Add all three adapters and the optional terminal launchers. | Start from a brief without supplying the target plan. A reviewer can see and approve generated coverage. Demonstrate the rename, the unchanged assertions and the next clean replay. Test each direct profile. For all six directions, prove the supervisor returns valid child receipts without giving the coordinator peer credentials or unrestricted network access. Prove that missing receipts are rejected. Record and disable any unsupported direction. |
| **4 · Test engineering and platform** | Implement pending-state, visual and popup cases, failure classification, artifact isolation and the three Jenkins jobs. | Reject wrong-document, missing-viewer and changed-opener builds. Confirm console diagnostics and that unexpected errors can fail a configured case. Verify the pinned Bun image, full Chromium, separate process flags, parallel data reset, auth, network limits, cancellation cleanup, redaction, reports and provider outages on a real worker. |
| **5 · Application team and QA** | Run a real application pilot in proposal mode alongside the current process. Train maintainers on diagnosis, review and rollback. | Repeat the [performance checks](#Bun%20qualification) on the worker. Replay the same historical changes and seeded defects in both workflows. Publish measured effort and failure categories. Demonstrate a rejected unsafe edit, accepted locator repair, rollback and recovery from a provider outage. |
| **6 · Designated owners** | Decide whether to enable automatic acceptance for a defined class of changes. | Make an explicit decision using the checks below. A decision to remain in proposal mode still permits normal rollout. |

### Promotion checks

**Proposed pilot thresholds, subject to owner approval.** Start with at least 20 independently labeled, eligible locator changes and 20 cases where a repair must be refused. Include genuine product regressions, ambiguous and missing controls, protected copy, bad credentials, failed setup and incomplete peer results. Hold out examples from prompt tuning. Record what the acceptance policy **would** admit before human intervention, then compare that decision with the independently assigned label. Keep automatic merge disabled throughout the evaluation. Count distinct changes once, even if repeated across engines. Use real change history where available and report synthetic cases separately. If historical coverage, ownership, approved limits or reliable cost information is missing, keep the team in proposal mode.

| Measure | Calculation and decision |
|---|---|
| Correctness and safety | Zero missed seeded defects, unsafe actions, weakened checks or incorrect simulated acceptances. Every required negative control fails for the expected reason. Any violation blocks promotion. |
| Unassisted repair | Correct eligible changes repaired without a human edit divided by **all** eligible changes, including abstentions and failures. Proposed target ≥ 80%. Separately report the fraction of accepted proposals that were correct. |
| Generation quality | Count approved requirements covered by a correct test. Report drafts accepted unchanged, edited, rejected and missing. Require all agreed pilot outcomes to be represented and independently reviewed. |
| Human time | Compare median active review and maintenance minutes per matched change with the existing process. Proposed target ≥ 50% reduction. Include triage, cleanup and rejected attempts. |
| Stability and cost | Compare first-attempt failures that pass unchanged on repeat, run duration, model calls, latency, inference spend and total cost per accepted change. Require no deterioration in flakiness and enforce the agreed spend ceiling. Capture missing billing data as unknown. |

Treat these results as evidence for the tested scope only. If a defect escapes, a wrong action occurs or a new tool profile breaks a safety test, suspend automatic acceptance immediately. Investigate, add the specific regression to the challenge set and require fresh qualification.

### Migration from the original plan

- Retain one Markdown document per scenario, natural-language steps, tags, data tables, visual intent, tab behavior and Jenkins reporting. Use one scenario title per file. Add stable case and step IDs. Map legacy priority, timeout and viewport settings into approved metadata or app profiles.
- Convert the three original examples into reviewed fixtures. Replace inline secrets with fixture keys, user-supplied base URLs with app aliases, session names with generated run identities and prose conditionals with explicit outcome rows. Report any unmapped check. Never change the source document during migration.
- Retire the shell-command registry, step-by-step model translation, persistent element refs, latest-file polling and blanket baseline approval. Add a migration check that compares original outcomes with the new inventory before retiring any existing test.
- Before the real pilot, name the application owner, non-production tenant, reset method, permitted data sent to each provider, approved costs, artifact retention, protected labels and visual baseline reviewers. Until those are known, use local synthetic data and proposal mode.

## Evidence

### Findings behind the design

These are observations from the 22 December 2026 feasibility work on macOS. They explain the implementation choices. They do not show that an unattended system is ready for production.

| Observation | Consequence |
|---|---|
| Two YAML parsers rejected the original registry at line 412. After a temporary quoting fix, 11 of 38 command templates disagreed with their parameter declarations. | Generate the validation schema and model reference from the same contract. Do not migrate the old registry wholesale. |
| A saved `e2` for Save clicked Archive with exit 0 after a fresh session reordered controls. In a shared directory the newest snapshot contained the right login result for only one of five rows. Separate folders and fresh inline observations each gave five of five. | Store locators instead of refs, check the result and isolate each attempt. Collision frequency remains unknown. |
| Reversing the sidebar changed 72,368 of 921,600 raw pixels while the default trees stayed identical. Help text also hid a wrong main heading from a whole-page substring check. | Enforce scoped, visible assertions and measure geometry and pixels in the runner. |
| Each live CLI returned the same constrained login draft and one rename. All six directed peer calls eventually matched the direct results. Three earlier Antigravity parent attempts reported success without usable child results. | Require controller-owned receipts. These were structured responses to synthetic, supplied observations with a known answer. Independent site discovery and general repair accuracy remain open. |
| CLI and MCP both completed navigation plus 51 verified clicks in each of two runs of the same cart, with zero and 100 background rows. All 104 snapshot pairs matched byte for byte. The standalone CLI and Test used different browser revisions. | Pin the tested toolchain. Measure actual cost per accepted change. No fixed token-saving factor or session-length advantage is assumed. |

### Check of the v2 example

The original Node 24.24.0 test-only adapter parsed the scenario and generated plan above, then ran the derived cases on a local synthetic fixture with Playwright Test 1.66.1. It used zero retries and no model calls. The login checks used the embedded data. The pending request, geometry, pixel and popup checks used handwritten Playwright operations. The fixture introduced a controllable network request for the loading test. The wrong-tab control deliberately selected a different tab. The other popup faults changed the synthetic application. No real login service was involved.

| Probe | Observed result |
|---|---|
| Five original rows and the same five with the repaired button, across Chromium, Firefox and WebKit | 30 passes |
| Re-render after typing, unrelated tab present during correct preview, dashboard geometry and controlled pending state on each browser | 12 passes |
| Existing dashboard reference on macOS Chromium | 1 pass |
| Stale label, wrong heading, duplicate button, reversed sidebar and deliberate selection of the wrong tab on each browser | 15 failures for the intended reasons |
| Wrong document, missing viewer and changed opener on each browser | 9 failures for the intended reasons |
| Absent or stuck indicator, hidden avatar, wrong field message and duplicate main landmark on each browser | 15 failures for the intended reasons |
| Reversed layout against the Chromium reference | 1 expected screenshot failure |

JSON and JUnit counts agreed. The 43 passes and 40 expected failures establish that the example can be exercised. They do not validate a production compiler, provider isolation, independent generation, the real app, Jenkins, container execution, production redaction, long-run cost, autonomy or a delivery date. The Docker daemon was unavailable during the feasibility review. The example did not exercise console diagnostic policy, isolated cross-provider authentication or managed network controls.

### Bun qualification

**22 December 2026 · macOS 27.3.1 arm64 · synthetic loopback application.** Both the [stable release](https://github.com/oven-sh/bun/releases/tag/bun-v1.5.0) and the [registry’s latest tag](https://registry.npmjs.org/bun/latest) resolved to 1.5.0. The installed binary matched the binary in the digest-checked release archive. The machine also had another Bun version on a different path. The tests used `1.5.0+9749a871a` explicitly.

- **Build and replay.** With Node absent from `PATH`, the Bun-built sample validated five rows and twelve checks. The bundled CLI started a Bun daemon on full Chromium, located the submit button, clicked it on an empty form, observed the required email alert and closed the named session. Playwright Test on Bun reproduced **43 passes and 40 intended failures**, with zero retries, skips or flaky cases. The verifier checked browser and case IDs, runtime annotations, JSON, JUnit and failure reasons. The stale-button error used `click: Timeout` where the Node capture used `locator.click: Timeout`. The Bun verifier still requires the specific timeout, action and original button.
- **Vendor launch.** With separate temporary homes and Node absent from `PATH`, `Bun.spawn` started the three installed CLIs with `--version`. Codex 0.179.0, Claude Code 2.1.354 and Antigravity 1.6.0 returned exit 0. These probes made no inference calls. The earlier six live handoffs still need qualification under the Bun supervisor with isolated identities.
- **Incompatible flag.** All 43 positive tests failed when Playwright inherited `--disallow-code-generation-from-strings=strict`. In a smaller Chromium probe, the page returned HTTP 200 but `page.title()` was empty and the heading lookup timed out. Removing that flag from the Playwright process restored both checks. The controller retained it. Include a known-title and heading probe before accepting worker upgrades.
- **Security checks.** A changed dependency failed frozen installation. Root and trusted dependency hooks left no markers. Disabling auto-install reduced requests to a local test registry from one to zero for a missing package. With `chromiumSandbox: true`, neither observed Chromium launch included `--no-sandbox`. This checks launch arguments only. The protected process ignored an environment-file marker and rejected a dynamic function and native add-on loading. A working-directory preload executed with the default config even with the runtime flags. Keep the trusted-directory rule. A typed build error prevented output.

**Where Bun saved time.** These are local elapsed times, measured separately from the build and the intentionally failing tests. Lower is faster.

| Workload | Samples per runtime | Node 24.24.0 median | Bun 1.5.0 median | Median reduction |
|---|---:|---:|---:|---:|
| Start a process and validate the same unbundled example | 40 | 54.71 ms | 18.03 ms | 67.0% |
| Run the same 43 passing cases on three browsers | 10 | 5.921 s | 5.424 s | 8.4% |

The comparison alternated runtime order on one host, used fresh processes, warm filesystem caches, identical source and dependencies, three workers and zero retries. It excluded four validation warm-ups and one suite warm-up per runtime. One persistent Node 24.24.0 fixture served both groups throughout the comparison. The Bun runner used the proposed Playwright runtime flags. Timings used the same original browser configuration on both sides. The separate sandbox-enabled replay and launcher digest check were outside this comparison. Browser timing covered the Playwright command through exit, including report generation. Installation, fixture startup, model calls and the Bun build were outside that timing. These results apply to this fixture. Production throughput, memory use, build speed relative to other builders and total authoring cost remain unmeasured. The registry returned a Playwright 1.66.1 Noble index for Linux amd64 and arm64. The local Docker daemon was unreachable. Linux sandboxing, the derived image and Jenkins execution remain unverified.

For the Jenkins pilot, compare the same application revision, worker class, browser builds, inputs, concurrency and cache state. Separate install, checked build, validation, exploration, model wait and replay. Record sample counts, median, p95, peak memory, flakiness and cost per accepted change. Agree on budgets before measuring. Correctness, cleanup and isolation are required even when a faster configuration is available.

### Supporting files

The [Bun verification kit](file:///Users/joshuamanlunas/.t3/scratch/2026-12-22-prompt-polish-do-an-analysis-c0d3efd7/playwright-v2-bun-checks.zip) contains the checked TypeScript entry point, `bun.lock`, test fixture, captured reports, timing samples and reproduction instructions. Extract it and run `/usr/bin/python3 -I verify-results.py` from `bun-checks` to verify the capture offline. The independent Python verifier is a lab tool. The sample’s `./bin/runner build`, `./bin/runner validate`, `./bin/runner explore` and `./bin/runner replay` exercise the synthetic example only.

The [feasibility report](file:///Users/joshuamanlunas/.t3/scratch/2026-12-22-prompt-polish-do-an-analysis-c0d3efd7/playwright-feasibility.md), [original results](file:///Users/joshuamanlunas/.t3/scratch/2026-12-22-prompt-polish-do-an-analysis-c0d3efd7/playwright-evidence.txt) and [original Node example kit](file:///Users/joshuamanlunas/.t3/scratch/2026-12-22-prompt-polish-do-an-analysis-c0d3efd7/playwright-v2-example-checks.zip) preserve the earlier evidence. All four files are local to the review machine and stored outside the vault. The implementation plan stands on its own.

### Implementation references

- [Playwright agents](https://playwright.dev/docs/test-agents) and [CLI generation and repair](https://github.com/microsoft/playwright-cli/blob/v0.1.27/skills/playwright-cli/references/test-generation.md) describe exploration, generated actions and the need to supply assertions. The typed Markdown-to-plan contract in this document is project work.
- [CLI reference for the tested standalone version](https://github.com/microsoft/playwright-cli/blob/v0.1.27/README.md), [browser isolation](https://playwright.dev/docs/browser-contexts) and [visual comparisons](https://playwright.dev/docs/test-snapshots) cover the browser primitives. Recheck the pinned bundled CLI before upgrades.
- [Codex CLI](https://developers.openai.com/codex/noninteractive/), [Claude Code CLI](https://code.claude.com/docs/en/headless) and [Antigravity CLI](https://antigravity.google/docs/cli/headless/) document noninteractive operation. The terminal protocol and admission rules above are project requirements.

# Writing and reviewing scenarios

Start with [AUTH-01](../requirements/AUTH-01.json), its [scenario](../scenarios/auth-login.test.md), and its [action plan](../plans/auth-login.plan.json). The requirement defines the desired behavior. Observing something in the browser never makes it an expected outcome.

## Requirements and the catalog

An approved brief has a schema version, stable requirement ID, positive revision, scenario ID, application, fixture, personas, permitted routes and effects, plain-language brief and named outcomes. Increase the revision for a changed requirement. Keep outcome copy explicit. Unknown or contradictory outcomes need an owner decision.

[The portal catalog](../catalog/portal.json) registers routes, fixture keys, protected labels, credential columns, the known login request, the expected first document, accepted image names and editable aliases. The origin is allocated by the trusted fixture. There is no user-supplied base URL. The only approved effects are synthetic sign-in and opening a document preview.

Run `./bin/runner impact --requirement AUTH-01` before changing a brief. A fixture change can affect several scenarios. An unknown dependency falls back to the full inventory. A newer brief makes the old approval stale for replay. Authoring may compare the previous pair with the new revision, subject to the unchanged protected policy and fixture.

## The Markdown contract

Use one UTF-8 file, up to 64 KiB, named `scenarios/<id>.test.md`. The ID starts with a lowercase ASCII letter and contains only lowercase letters, digits and hyphens. Scenario and plan IDs must match the filename stems. Use unique stable IDs for steps, rows and checks.

Begin with YAML front matter, then an H1 title, `## Steps`, `## Cases` and `## Checks` in order. Duplicate keys, aliases, custom tags, prototype keys, raw HTML, extra sections and incorrect table widths are errors. The source width is checked before the Markdown parser can pad a short row.

```yaml
schema: 2
id: auth-login
requirement: AUTH-01
app: portal
fixture: login-actors
inputs:
  email: fixture
  password: fixture
tags: [smoke, auth]
```

Each ordered step begins with an inline code ID. For instance, ``1. `open` Open the sign-in page.`` binds to the action named `open`. Keep prose about behavior. Selectors and browser commands belong in the plan.

The cases table starts with `row`, includes the declared input columns and ends with `outcome` and an optional `message`. Even one case requires a named row.

| row            | email        | password        | outcome  | message              |
| -------------- | ------------ | --------------- | -------- | -------------------- |
| valid          | member.email | member.password | success  | Welcome back         |
| empty-password | member.email |                 | required | Password is required |

- A fixture cell contains a registered key. Values are created at execution time. Never write an address or password in the scenario.
- A literal is permitted for nonsensitive text such as a search query. A protected or unnamed input cannot take a literal.
- An empty cell explicitly clears a prefilled control. A missing cell is a syntax error.
- `$message` substitutes only the whole expected value. There are no expressions or nested substitutions.
- Choose a concrete outcome for each row. A check applies to `all` or to one exact outcome. It runs immediately after its named step. Each row must have a terminal assertion. A successful login requires the exact page path after the final step.

The checks table uses these columns in order.

| id          | after  | when     | check         | target  | expected   |
| ----------- | ------ | -------- | ------------- | ------- | ---------- |
| title       | open   | all      | titleContains | page    | Sign In    |
| destination | submit | success  | pathEquals    | page    | /dashboard |
| greeting    | submit | success  | visibleText   | welcome | $message   |
| validation  | submit | required | visibleText   | notice  | $message   |

The excerpts omit rows and checks. The complete example has four assertions for `valid` and two for each of `wrong-password`, `unknown-user`, `empty-password` and `empty-email`.

## Action plans

Name the partner file `plans/<id>.plan.json`. Declare schema 2, the scenario ID, an ordered `steps` array implementing each step once and a `targets` object. The following fragment illustrates the target vocabulary.

```json
{
  "emailField": { "by": "label", "text": "Email address" },
  "submitButton": { "by": "role", "role": "button", "name": "Sign In" },
  "welcome": { "by": "role", "within": "main", "role": "heading" },
  "avatar": { "by": "role", "within": "navigation", "role": "img", "name": "User avatar" }
}
```

Labels and supplied accessible names match exactly. An unnamed role is allowed only when unique. A scope must identify one landmark. A popup locator may declare `"page": "child"` only after the opener action. `page` and `child` are reserved page targets. Extra properties, dead targets, unknown fixtures, unsupported roles, unapproved routes and ambiguous matches stop the test.

| Operation            | Required behavior                                                                                                                                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `goto`               | Resolve a registered relative path, require a successful response and confirm the exact origin and path.                                                                  |
| `fill`               | Resolve the current row, require one visible editable field and dispatch the input and change events. The fixed adapter keeps input values out of Playwright step titles. |
| `click`              | Resolve a unique control at action time and click it once. The scenario supplies the subsequent checks.                                                                   |
| `submitWhilePending` | Hold the registered login POST, observe the indicator while held, release in cleanup and require the indicator to disappear.                                              |
| `openPopup`          | Confirm the first data row before the action, add an unrelated tab, arm the opener event before the click and preserve the opener.                                        |
| `titleContains`      | Retry a literal, escaped substring match.                                                                                                                                 |
| `pathEquals`         | Compare the parsed origin and exact pathname. Query and fragment assertions are outside this schema.                                                                      |
| `visibleText`        | Require visibility and normalized full text on one scoped control. This counts as one check.                                                                              |
| `visible`            | Require one visible element. The only permitted operand is `true`.                                                                                                        |
| `firstRow`           | Require a visible table, at least one data row and the catalogued first cell identity.                                                                                    |
| `geometry`           | Require visible cards and avatar, nonempty boxes, sidebar right edge at or left of the main area and navigation above it.                                                 |
| `screenshot`         | Use the exact approved Chromium reference with fixed browser settings and explicit tolerances.                                                                            |

Numeric tab selection, arbitrary code, CSS, XPath, force clicks, delays, retry overrides and skip directives have no data representation. A missing capability requires a reviewed framework extension.

## Visual references

The committed reference is for the synthetic dashboard on Darwin arm64 kernel 27.3.0, Chromium revision 1260, 1280 × 720 CSS pixels at scale 1. Locale is `en-US`, time zone UTC, light colors and reduced motion. The fixture is static and uses system fonts. Animations are disabled for capture. `maxDiffPixelRatio` is 0.001 and the per-pixel color threshold is 0.2. There are no visual assertion masks.

1. Reproduce the failure on the matching host. Inspect expected, actual and diff PNGs from the same run. Check fonts, OS, viewport and browser before changing a reference.
2. Run `./bin/runner capture-baseline` on a trusted host. It demands two identical captures, then writes an unapproved image and `reference.json` to a new private directory.
3. Have the designated reviewer inspect the image, metadata, sensitivity, application change and any masks. The supplied local seed does not grant approval for a different image or platform.
4. An approved reference change requires the image and a corresponding updated protected binding in the same reviewed revision. This is a separate owner-managed change. There is no bulk approval command. Exercise `replay --tag visual` and `controls --tag visual` afterward.

Normal runs set `--update-snapshots=none`. Another OS image has no implicit fallback. Add host-specific approval support before using multiple visual platforms for the same scenario.

## Extending the schema

Edit [the runtime validators](../contracts/v2.ts) and, where needed, [authoring contracts](../contracts/authoring.ts). Regenerate the JSON schemas and operation guide from a trusted development checkout.

```sh
bun --no-env-file --no-install --no-macros --no-addons --disallow-code-generation-from-strings=strict ./scripts/contracts.ts
bun --no-env-file --no-install --no-macros --no-addons --disallow-code-generation-from-strings=strict ./scripts/contracts.ts --check
```

Implement compile-time validation, the fixed adapter, an approved example and a labelled failure. Update the migration inventory and verify that no existing check has disappeared. Review schema changes and rebind affected approvals through the protected process. A passing generated schema check alone says nothing about browser behavior.

# Authoring operations

Generated from the same versioned validators that the controller applies to proposals. Use the [full schemas](../contracts/v2.json) for field constraints.

| Operation | Accepted object fields |
| --- | --- |
| `plan` | schema, scenario, steps, targets |
| `scenario` | schema, id, requirement, app, fixture, inputs, tags, title, steps, rows, checks |
| `plan-coverage` | requirement, cases, uncovered, questions |
| `explore` | observationId, candidateId, op, fixtureKey |
| `bind-steps` | kind, scenario, plan or kind, reason |
| `diagnose` | category, evidence |
| `repair` | kind, scenario, step, from, to or kind, reason |

## Browser actions

- `goto` takes `id`, `path`.
- `fill` takes `id`, `target`, `column`.
- `click` takes `id`, `target`.
- `submitWhilePending` takes `id`, `target`, `request`, `indicator`.
- `openPopup` takes `id`, `target`, `opener`, `child`, `table`.

## Assertions

`titleContains`, `pathEquals`, `visibleText`, `visible`, `firstRow`, `geometry`, `screenshot`.

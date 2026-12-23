---
schema: 2
id: dashboard-layout
requirement: DASH-01
app: portal
fixture: dashboard
inputs: {}
tags: [dashboard, layout]
---

# Keep the summary cards below navigation and right of the sidebar

## Steps

1. `open` Open the seeded dashboard at the approved desktop viewport.

## Cases

| row | outcome |
|---|---|
| desktop | ready |

## Checks

| id | after | when | check | target | expected |
|---|---|---|---|---|---|
| identity | open | all | visible | avatar | true |
| layout | open | ready | geometry | page | dashboard |

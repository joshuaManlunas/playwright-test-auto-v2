---
schema: 2
id: dashboard-pixels
requirement: DASH-02
app: portal
fixture: dashboard
inputs: {}
tags: [dashboard, visual]
---

# Match the fixed desktop Chromium dashboard reference

## Steps

1. `open` Open the seeded dashboard at the approved desktop viewport.

## Cases

| row | outcome |
|---|---|
| desktop | ready |

## Checks

| id | after | when | check | target | expected |
|---|---|---|---|---|---|
| pixels | open | ready | screenshot | page | dashboard-after-login.png |

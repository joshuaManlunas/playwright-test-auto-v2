---
schema: 2
id: auth-pending
requirement: AUTH-02
app: portal
fixture: login-actors
inputs:
  email: fixture
  password: fixture
tags: [auth, pending]
---

# Show progress until sign-in completes

## Steps

1. `open` Open the sign-in page.
2. `email` Enter the member's email.
3. `password` Enter the member's password.
4. `submit` Hold the sign-in request, check progress, release it and check that progress ends.

## Cases

| row | email | password | outcome |
|---|---|---|---|
| member | member.email | member.password | success |

## Checks

| id | after | when | check | target | expected |
|---|---|---|---|---|---|
| destination | submit | success | pathEquals | page | /dashboard |
| greeting | submit | success | visibleText | welcome | Welcome back |

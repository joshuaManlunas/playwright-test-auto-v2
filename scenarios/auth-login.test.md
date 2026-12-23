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

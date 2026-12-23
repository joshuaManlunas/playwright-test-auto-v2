---
schema: 2
id: document-preview
requirement: DOC-01
app: portal
fixture: documents
inputs: {}
tags: [documents, popup]
---

# Preview the first document and keep the list open

## Steps

1. `open` Open the list and identify the first document.
2. `preview` Open Preview on that row in its own tab.

## Cases

| row | outcome |
|---|---|
| first-document | ready |

## Checks

| id | after | when | check | target | expected |
|---|---|---|---|---|---|
| first | open | all | firstRow | documents | DOC-001 |
| document | preview | ready | pathEquals | child | /documents/001 |
| viewer | preview | ready | visible | viewer | true |
| opener | preview | ready | pathEquals | page | /documents |
| list | preview | ready | visible | documents | true |

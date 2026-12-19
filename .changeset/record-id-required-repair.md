---
"agent-wiki-core": patch
---

Name `note record-id plan` in the `required` header-write repair when a family with `recordIdRequired: true` is missing `record_id`, keeping every other required field's repair unchanged, and add fixture tests proving `recordIdRequired` on area and project families through `note create`, `family check`, and `note edit plan`.

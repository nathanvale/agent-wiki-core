---
"agent-wiki-core": patch
---

Deepen internal item-store read/write outcomes (`StoreOutcome`, `StoreWriteOutcome`, `BatchWriteOutcome`), split required and optional store resolution, consolidate shared text and rooted-path helpers, close remaining T4 `Repair:` and uncapped file-read defects, and lock them down with four zero-hit AST pattern gates (`outcome-refusal-repair`, `bounded-file-reads`, `code-unit-compare`, `programs-inspect-truncation`).

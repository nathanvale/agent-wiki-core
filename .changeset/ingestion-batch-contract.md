---
"agent-wiki-core": minor
---

Add the version 1 ingestion batch contract (addition 0): the `agent-wiki-core/ingestion` entry with `checkBatch`, `batchContract` and the `BatchV1`, `IngestedItemV1`, `BatchFinding` and `IngestionDeclarations` types, plus the generated JSON Schema, example declarations and valid and invalid batches under `examples/ingestion/`. Adds `zod` as a dependency.

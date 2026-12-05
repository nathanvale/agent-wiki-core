---
"agent-wiki-core": minor
---

Add the optional `unfiled` list to contract version 1 ingestion batches (raising contract addition to 1), enforce the four unfiled rules in `checkBatch` with the new `undeclared-family` finding kind, regenerate the batch JSON Schema, and resolve annotated record IDs in `ingestion-batch push` so unfiled records wait with mark `unfiled` and already-filed annotated records are reported under `nowFiled` and marked `filed`.

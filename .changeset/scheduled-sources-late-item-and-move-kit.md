---
"agent-wiki-core": minor
---

Add optional `scheduled: true` on source declarations in `IngestionDeclarations` (rejecting non-`true` values and any `ownWordsSource` marked `scheduled: true`), apply read-time late-item evaluation so future items (`occurred > arrived`) on a scheduled source are never marked `late`, wire the injected ingestion clock into `ingestion-batch plan` so `wouldBeLate` matches `ingestion-batch push`, and add `scheduledMoveFixture` and the `scheduled-move` check to `connectorConformance` with a scheduled calendar reference connector example.

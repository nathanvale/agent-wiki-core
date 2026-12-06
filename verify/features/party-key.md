# Spec H: party keys, people list and chapter plan

Party-keyed ingestion batches reach the item store without reading `people-list.json`, `chapter plan` resolves linked party keys and their coverage through `people-list.json`, and re-pointing a row moves items and coverage without touching store bytes.

## Sub-features

- `spec-h-1`: Push a party-keyed batch, list items in `chapter plan` with an undated row, see zero items when the row is removed, and re-push with an invalid `people-list.json`.
- `spec-h-2`: Push two party-keyed batches linked to X, verify `chapter plan` coverage for X, re-point the row to Y, verify X loses and Y gains items and coverage, and re-send both batches unchanged.

## How to get to it (user POV)

Mount the fixture consumer CLI (`tests/fixtures/consumer-cli.ts`) with ingestion and relationship enabled, push a version 1 batch carrying `parties` and item `party` fields, edit `people-list.json` in the wiki root, and run `chapter plan --wiki <root> --record <id> --json`.

## Driving it with verify-cli

Preconditions: run `bun install --frozen-lockfile` once and create a run folder outside the repository (`RUN=$(mktemp -d -t wcore-271.XXXXXX)/run`).

```sh
FIXTURE_WIKI_INGESTION=on \
FIXTURE_WIKI_RELATIONSHIP=on \
FIXTURE_WIKI_INGESTION_CLOCK=2026-06-15T10:00:00Z \
FIXTURE_WIKI_CLOCK=2026-06-15T12:00:00Z \
  bun node_modules/agent-cli-kernel/skills/verify-cli/verify.ts launch "$RUN" tests/fixtures/consumer-cli.ts

FIXTURE_WIKI_INGESTION=on \
FIXTURE_WIKI_RELATIONSHIP=on \
FIXTURE_WIKI_INGESTION_CLOCK=2026-06-15T10:00:00Z \
FIXTURE_WIKI_CLOCK=2026-06-15T12:00:00Z \
XDG_STATE_HOME="$RUN/scratch/state" \
  bun node_modules/agent-cli-kernel/skills/verify-cli/verify.ts drive "$RUN" verify/scenarios/spec-h-1-party-key-reaches-chapter-plan.json

FIXTURE_WIKI_INGESTION=on \
FIXTURE_WIKI_RELATIONSHIP=on \
FIXTURE_WIKI_INGESTION_CLOCK=2026-06-15T10:00:00Z \
FIXTURE_WIKI_CLOCK=2026-06-15T12:00:00Z \
XDG_STATE_HOME="$RUN/scratch/state" \
  bun node_modules/agent-cli-kernel/skills/verify-cli/verify.ts report "$RUN"
```

## Gotchas

- `verify-cli` inherits one environment for the whole `drive`, so `FIXTURE_WIKI_INGESTION`, `FIXTURE_WIKI_RELATIONSHIP`, `FIXTURE_WIKI_INGESTION_CLOCK` and `FIXTURE_WIKI_CLOCK` must be set on `launch`, `drive` and `report`, while `XDG_STATE_HOME` is set only on `drive` and `report` so `launch` sees a new, empty run folder.
- The target is `tests/fixtures/consumer-cli.ts` because `src/cli.ts` mounts no ingestion or relationship commands.

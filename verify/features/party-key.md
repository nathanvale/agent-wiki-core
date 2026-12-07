# Spec H: party keys, people list and chapter plan

Party-keyed ingestion batches reach the item store without reading `people-list.json`, `chapter plan` resolves linked party keys and clips coverage through `people-list.json`, `item-store summary` counts party keys and unlinked party keys and items per source, and `chapter plan`, `item-store summary` and `family check` refuse an invalid `people-list.json` with the same repair.

## Sub-features

- `spec-h-1`: Push a party-keyed batch, list items in `chapter plan` with an undated row, see zero items when the row is removed, and re-push with an invalid `people-list.json`.
- `spec-h-2`: Push two party-keyed batches linked to X, verify `chapter plan` coverage for X, re-point the row to Y, verify X loses and Y gains items and coverage, and re-send both batches unchanged.
- `spec-h-3`: Push items on both sides of a change date for one party key with two dated rows plus items for an unlinked party key, verify `chapter plan` splits items and clips coverage at the change date, verify `item-store summary` counts unlinked party keys and items, then write two overlapping rows and verify `chapter plan`, `item-store summary` and `family check` each refuse with position and kind.
- `spec-h-4`: Push party-keyed items and record-keyed items for one record, delete its note, verify `family check` reports both `orphaned-items` and `people-list-record-missing` with separate counts, then re-file the note and verify both findings clear.

## How to get to it (user POV)

Mount the fixture consumer CLI (`tests/fixtures/consumer-cli.ts`) with ingestion and relationship enabled, push a version 1 batch carrying `parties` and item `party` fields, edit `people-list.json` in the wiki root, and run `chapter plan --wiki <root> --record <id> --json`, `item-store summary --wiki <root> --json` and `family check --wiki <root> --json`.

## Driving it with verify-cli

Preconditions: run `bun install --frozen-lockfile` once. Give each scenario its own fresh run folder outside the repository.

### spec-h-1

```sh
RUN_H1="$(mktemp -d -t wcore-273.XXXXXX)/run"

FIXTURE_WIKI_INGESTION=on \
FIXTURE_WIKI_RELATIONSHIP=on \
FIXTURE_WIKI_INGESTION_CLOCK=2026-06-15T10:00:00Z \
FIXTURE_WIKI_CLOCK=2026-06-15T12:00:00Z \
  bun node_modules/agent-cli-kernel/skills/verify-cli/verify.ts launch "$RUN_H1" tests/fixtures/consumer-cli.ts

FIXTURE_WIKI_INGESTION=on \
FIXTURE_WIKI_RELATIONSHIP=on \
FIXTURE_WIKI_INGESTION_CLOCK=2026-06-15T10:00:00Z \
FIXTURE_WIKI_CLOCK=2026-06-15T12:00:00Z \
XDG_STATE_HOME="$RUN_H1/scratch/state" \
  bun node_modules/agent-cli-kernel/skills/verify-cli/verify.ts drive "$RUN_H1" verify/scenarios/spec-h-1-party-key-reaches-chapter-plan.json

FIXTURE_WIKI_INGESTION=on \
FIXTURE_WIKI_RELATIONSHIP=on \
FIXTURE_WIKI_INGESTION_CLOCK=2026-06-15T10:00:00Z \
FIXTURE_WIKI_CLOCK=2026-06-15T12:00:00Z \
XDG_STATE_HOME="$RUN_H1/scratch/state" \
  bun node_modules/agent-cli-kernel/skills/verify-cli/verify.ts report "$RUN_H1"
```

### spec-h-2

```sh
RUN_H2="$(mktemp -d -t wcore-273.XXXXXX)/run"

FIXTURE_WIKI_INGESTION=on \
FIXTURE_WIKI_RELATIONSHIP=on \
FIXTURE_WIKI_INGESTION_CLOCK=2026-06-15T10:00:00Z \
FIXTURE_WIKI_CLOCK=2026-06-15T12:00:00Z \
  bun node_modules/agent-cli-kernel/skills/verify-cli/verify.ts launch "$RUN_H2" tests/fixtures/consumer-cli.ts

FIXTURE_WIKI_INGESTION=on \
FIXTURE_WIKI_RELATIONSHIP=on \
FIXTURE_WIKI_INGESTION_CLOCK=2026-06-15T10:00:00Z \
FIXTURE_WIKI_CLOCK=2026-06-15T12:00:00Z \
XDG_STATE_HOME="$RUN_H2/scratch/state" \
  bun node_modules/agent-cli-kernel/skills/verify-cli/verify.ts drive "$RUN_H2" verify/scenarios/spec-h-2-fixing-a-match.json

FIXTURE_WIKI_INGESTION=on \
FIXTURE_WIKI_RELATIONSHIP=on \
FIXTURE_WIKI_INGESTION_CLOCK=2026-06-15T10:00:00Z \
FIXTURE_WIKI_CLOCK=2026-06-15T12:00:00Z \
XDG_STATE_HOME="$RUN_H2/scratch/state" \
  bun node_modules/agent-cli-kernel/skills/verify-cli/verify.ts report "$RUN_H2"
```

### spec-h-3

```sh
RUN_H3="$(mktemp -d -t wcore-273.XXXXXX)/run"

FIXTURE_WIKI_INGESTION=on \
FIXTURE_WIKI_RELATIONSHIP=on \
FIXTURE_WIKI_INGESTION_CLOCK=2026-06-15T10:00:00Z \
FIXTURE_WIKI_CLOCK=2026-06-15T12:00:00Z \
  bun node_modules/agent-cli-kernel/skills/verify-cli/verify.ts launch "$RUN_H3" tests/fixtures/consumer-cli.ts

FIXTURE_WIKI_INGESTION=on \
FIXTURE_WIKI_RELATIONSHIP=on \
FIXTURE_WIKI_INGESTION_CLOCK=2026-06-15T10:00:00Z \
FIXTURE_WIKI_CLOCK=2026-06-15T12:00:00Z \
XDG_STATE_HOME="$RUN_H3/scratch/state" \
  bun node_modules/agent-cli-kernel/skills/verify-cli/verify.ts drive "$RUN_H3" verify/scenarios/spec-h-3-people-list-rows-and-refusals.json

FIXTURE_WIKI_INGESTION=on \
FIXTURE_WIKI_RELATIONSHIP=on \
FIXTURE_WIKI_INGESTION_CLOCK=2026-06-15T10:00:00Z \
FIXTURE_WIKI_CLOCK=2026-06-15T12:00:00Z \
XDG_STATE_HOME="$RUN_H3/scratch/state" \
  bun node_modules/agent-cli-kernel/skills/verify-cli/verify.ts report "$RUN_H3"
```

### spec-h-4

```sh
RUN_H4="$(mktemp -d -t wcore-274.XXXXXX)/run"

FIXTURE_WIKI_INGESTION=on \
FIXTURE_WIKI_RELATIONSHIP=on \
FIXTURE_WIKI_INGESTION_CLOCK=2026-06-15T10:00:00Z \
FIXTURE_WIKI_CLOCK=2026-06-15T12:00:00Z \
  bun node_modules/agent-cli-kernel/skills/verify-cli/verify.ts launch "$RUN_H4" tests/fixtures/consumer-cli.ts

FIXTURE_WIKI_INGESTION=on \
FIXTURE_WIKI_RELATIONSHIP=on \
FIXTURE_WIKI_INGESTION_CLOCK=2026-06-15T10:00:00Z \
FIXTURE_WIKI_CLOCK=2026-06-15T12:00:00Z \
XDG_STATE_HOME="$RUN_H4/scratch/state" \
  bun node_modules/agent-cli-kernel/skills/verify-cli/verify.ts drive "$RUN_H4" verify/scenarios/spec-h-4-people-list-record-missing.json

FIXTURE_WIKI_INGESTION=on \
FIXTURE_WIKI_RELATIONSHIP=on \
FIXTURE_WIKI_INGESTION_CLOCK=2026-06-15T10:00:00Z \
FIXTURE_WIKI_CLOCK=2026-06-15T12:00:00Z \
XDG_STATE_HOME="$RUN_H4/scratch/state" \
  bun node_modules/agent-cli-kernel/skills/verify-cli/verify.ts report "$RUN_H4"
```

## Gotchas

- `verify-cli` inherits one environment for the whole `drive`, so `FIXTURE_WIKI_INGESTION`, `FIXTURE_WIKI_RELATIONSHIP`, `FIXTURE_WIKI_INGESTION_CLOCK` and `FIXTURE_WIKI_CLOCK` must be set on `launch`, `drive` and `report`, while `XDG_STATE_HOME` is set only on `drive` and `report` so `launch` sees a new, empty run folder.
- The target is `tests/fixtures/consumer-cli.ts` because `src/cli.ts` mounts no ingestion or relationship commands.

### spec-h-5

```sh
RUN_H5="$(mktemp -d -t wcore-275.XXXXXX)/run"

FIXTURE_WIKI_INGESTION=on \
FIXTURE_WIKI_RELATIONSHIP=on \
FIXTURE_WIKI_INGESTION_CLOCK=2026-06-15T10:00:00Z \
FIXTURE_WIKI_CLOCK=2026-06-15T12:00:00Z \
  bun node_modules/agent-cli-kernel/skills/verify-cli/verify.ts launch "$RUN_H5" tests/fixtures/consumer-cli.ts

FIXTURE_WIKI_INGESTION=on \
FIXTURE_WIKI_RELATIONSHIP=on \
FIXTURE_WIKI_INGESTION_CLOCK=2026-06-15T10:00:00Z \
FIXTURE_WIKI_CLOCK=2026-06-15T12:00:00Z \
XDG_STATE_HOME="$RUN_H5/scratch/state" \
  bun node_modules/agent-cli-kernel/skills/verify-cli/verify.ts drive "$RUN_H5" verify/scenarios/spec-h-5-push-plan.json

FIXTURE_WIKI_INGESTION=on \
FIXTURE_WIKI_RELATIONSHIP=on \
FIXTURE_WIKI_INGESTION_CLOCK=2026-06-15T10:00:00Z \
FIXTURE_WIKI_CLOCK=2026-06-15T12:00:00Z \
XDG_STATE_HOME="$RUN_H5/scratch/state" \
  bun node_modules/agent-cli-kernel/skills/verify-cli/verify.ts report "$RUN_H5"
```

### spec-h-6

```sh
RUN_H6="$(mktemp -d -t wcore-276.XXXXXX)/run"

FIXTURE_WIKI_INGESTION=on \
FIXTURE_WIKI_RELATIONSHIP=on \
FIXTURE_WIKI_INGESTION_CLOCK=2026-06-15T10:00:00Z \
FIXTURE_WIKI_CLOCK=2026-06-15T12:00:00Z \
  bun node_modules/agent-cli-kernel/skills/verify-cli/verify.ts launch "$RUN_H6" tests/fixtures/consumer-cli.ts

FIXTURE_WIKI_INGESTION=on \
FIXTURE_WIKI_RELATIONSHIP=on \
FIXTURE_WIKI_INGESTION_CLOCK=2026-06-15T10:00:00Z \
FIXTURE_WIKI_CLOCK=2026-06-15T12:00:00Z \
XDG_STATE_HOME="$RUN_H6/scratch/state" \
  bun node_modules/agent-cli-kernel/skills/verify-cli/verify.ts drive "$RUN_H6" verify/scenarios/spec-h-6-example-flow.json

FIXTURE_WIKI_INGESTION=on \
FIXTURE_WIKI_RELATIONSHIP=on \
FIXTURE_WIKI_INGESTION_CLOCK=2026-06-15T10:00:00Z \
FIXTURE_WIKI_CLOCK=2026-06-15T12:00:00Z \
XDG_STATE_HOME="$RUN_H6/scratch/state" \
  bun node_modules/agent-cli-kernel/skills/verify-cli/verify.ts report "$RUN_H6"
```

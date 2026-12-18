# Ingestion and connectors

Read this reference when writing, checking or running a connector, or opening an original.

## Batches and the push

A connector reads one declared source outside the wiki core and pushes ingestion batches into the item store. Validate every batch with `checkBatch` from `agent-wiki-core/ingestion` (or check its structure against `examples/ingestion/batch-v1.schema.json`), preview with `ingestion-batch plan`, write atomically with `ingestion-batch push`, and inspect store counts with `item-store summary`.

Follow these connector rules on every push:

- Fix `window.through` when reading starts, before querying the source.
- Take the resume point from the store's latest push reply (`coveredTo`), never from the connector's own record of what it sent.
- Start each push a few days before `coveredTo` and rely on the item store to drop unchanged repeats.
- Keep a batch until its own push exits 0; re-send it after a crash or an unknown outcome, and discard it once the push exits 0.
- Never drop an unsent batch because a later reply's `coveredTo` is past its `through`.
- Refill from the source any coverage gap a reply lists.

## Item consent

An ingested item may carry an optional strict `consent` object recording that every participant agreed to the item:

- `consent.from`: the literal `"all-participants"`.
- `consent.recorded`: the local date (`YYYY-MM-DD`, no time zone) the consent was given.
- `consent.reference`: optional contact-safe reference in the batch reference shape pointing to where the consent is recorded at the source (passes the strict contact check; never echoed on refusal).

Item consent is about one item, never a standing person-level consent state on a record. It holds no participant names and no text.

To enforce item consent on a kind, declare `consent: "required"` on that kind in `IngestionDeclarations`. Enforcement is opt-in per kind (consistent with ADR 0002: the wiki core provides the mechanism, and each consumer wiki declares its own policy). When a kind declares `consent: "required"`, `checkBatch` refuses any item of that kind without `consent` (`consent-missing` at `items.N.consent`), and `connectorConformance` fails sample batches that omit it (`sample-batch-invalid`). Consent on a kind that does not require it is accepted and stored.

Withdrawn consent is handled as a retraction: the connector retracts the item, it stops being eligible, and `chapter plan` reports dangling-locator counts for approved chapters with recorded claim evidence (not drafts). Erasure (`ingestion-batch push --erase`) removes all stored consent fields together with the erased record's revisions.

## Strictest-only item kinds

Declare `holds: "strictest"` on an item kind in `IngestionDeclarations` when items of that kind belong only in a wiki that may hold strictest notes.

- `wikiCoreFor` refuses to start when any declared item kind sets `holds: "strictest"` unless `relationship` is enabled with `relationship.highestLevel: "strictest"` on a custom note surface whose `SurfaceProfile.highestLevel` is `"strictest"` (no shipped note surface holds strictest notes).
- The startup refusal never echoes the item kind name.

## Own-words source and transcripts

The item store keeps no message, mail or transcript text: only items from the one source declared as `ownWordsSource` in `IngestionDeclarations` (such as `reflection`) may carry `text`.

- When an item carries `text` and its kind disallows text (`text: false`), `checkBatch` refuses it with `text-not-allowed` at `items.N.text`.
- When an item carries `text` from a source other than `ownWordsSource` (even if its kind allows text, or when `ownWordsSource` is omitted), `checkBatch` refuses it with `text-not-own-words` at `items.N.text`, and `connectorConformance` fails any sample batch that sends text on a non-own-words source (`sample-batch-invalid`).
- When both `ingestion` and `relationship` are enabled, `wikiCoreFor` requires `ingestion.ownWordsSource` to equal `relationship.reflectionSource`, and requires `relationship.reflectionKind` to name a declared text-enabled item kind (`maxCharacters`) in `ingestion.kinds` that does not declare `consent: "required"` (select or declare a separate text-enabled kind without `consent: "required"` rather than removing consent from an existing kind).
- `item-store summary` reports `nonOwnWordsTextRows` for any pre-existing eligible item revisions holding text from another source so they can be removed by erasure.

A transcript is a source like any other: the item store holds a source locator to the transcript (or to one line of it) and never its words. When the owner's own tools make a transcript from audio that has none, keep the transcript file beside its audio at the source, at the same privacy level, and point the source locator at that file.

## Scheduled sources

Declare `scheduled: true` on a source in `IngestionDeclarations` when its records are appointments or planned events (such as a calendar). An `ownWordsSource` cannot be declared `scheduled: true`.

- **Future windows and items:** a scheduled source's batches may claim covered windows ending in the future and push items whose `occurred` instant is after arrival time.
- **Read-time late-item rule:** on a scheduled source, an item with `occurred > arrived` is never marked `late` even inside a covered window claimed by an earlier push. Once `occurred <= arrived`, normal coverage-span late-item rules apply unchanged. `ingestion-batch plan` evaluates new items against the injected ingestion clock so `wouldBeLate` matches `ingestion-batch push`. Turning `scheduled: true` on for an existing source recalculates `late` at read time and updates chapter `evidenceBasis` deterministically.
- **Future-item chapter cutoff:** `chapter plan` never selects items whose `occurred` is past the cutoff, so a scheduled item counts toward a chapter only after it has happened (as a contact episode of the other class).
- **Moved events and cancellations:** when an event moves, push an item revision with the same item ID and source locator and the new `occurred` instant. When an event is cancelled, retract it so it stops being eligible.
- **Multi-person events:** push one item per subject, each with its own item ID and sharing the same source locator. Store only the event time, subject, kind, channel and source locator; titles, places and descriptions stay at the source and are read through the original resolver.
- **Read-only rule:** connectors never write back to calendars or propose events. Proposing an event is a suggestion the owner accepts in the source's own tool, and no shared command writes to an external source.

## What every connector provides

Every connector provides two things, and the core tests both:

1. A stable **source locator** for every item, built from a lasting identity and encoded under a declared, versioned **locator scheme**.
2. An **original resolver**: a read-only function kept in the consumer's private wiki and never in the wiki core, taking a source locator and returning the original text on demand or one of three fixed failures.

## Identity preference order

Pick the first identity kind the source supports and declare it in `locator.identity`:

1. `source-id` (**native identity**): the source's own lasting global identifier for the record, such as a global message ID, a mail `Message-ID` header, a calendar event `UID`, or an external note ID (such as a meeting-tool `page-...` ID) paired with a block ID.
2. `content` (**content identity**): the SHA-256 fingerprint of the original bytes when the source has no native identity, such as an audio file or an exported file. Byte-identical originals share one record and one source locator; the locator survives renames and moves and changes when the bytes change.

Never build a source locator from a local row number, an offset, a position in an export, or a file path. Encode the full identity, never a prefix of it. When a record's identity has several parts, encode all of them.

## Locator scheme grammar and opaque codes

Declare a `locator` scheme on each connector source in `IngestionDeclarations`:

```json
{
  "locator": {
    "identity": "source-id",
    "versions": [1]
  }
}
```

When a source declares a scheme, `checkBatch` requires every item's locator to match `<source>:[<path>/]v<N>.<code>`:

- `<path>` is optional: one to three names in the name shape joined by `/`, naming the record kind within the source.
- `v<N>` is the scheme version: a positive integer with no leading zero. Versions never change meaning. When an encoding changes, add a new version beside the old ones and keep old versions readable; never remove or re-point an earlier version.
- `<code>` is 1 to 200 characters of lower-case letters and digits starting with a letter.

Use `opaqueCode(bytes)` and `opaqueBytes(code)` from `agent-wiki-core/ingestion` to encode and decode identities without throwing:

- `opaqueCode` prefixes `b` before unpadded lower-case RFC 4648 base32 so every digit run touches a letter and digit-only identities pass the strict contact check.
- `opaqueCode` accepts up to 124 input bytes (200 output characters). If a source's native identity can exceed 124 bytes, declare a new scheme version (for example `v2`) over a fixed-width SHA-256 fingerprint of the native identity and keep `v1` readable.

## Conformance kit

Import `connectorConformance` from `agent-wiki-core/connector-kit` and run it in the connector's own test suite before the first push, because a source locator is permanent once a chapter cites it.

The kit checks nine areas and returns findings carrying only `{ check, kind }` (never locators, identities, paths, error text, or original text):

1. `scheme-declaration`: valid scheme declaration, matching identity kind, identity behavior (`source-id` stable across edits; `content` stable across paths and distinct for distinct bytes), and `countName` when counted in summaries.
2. `locator-grammar-and-contact`: grammar, declared version, and strict contact check on every produced locator.
3. `identity-round-trip`: `readIdentity` recovers `identityOf(record)` and matches every recorded historical locator.
4. `export-stability-and-distinctness`: repeatable locators, identical mappings across `sourceReads` (`first` and `reorderedMoved`), and distinct locators for distinct records or distinct bytes.
5. `prefix-resistance`: identities sharing a long prefix produce distinct locators.
6. `version-compatibility`: every declared version is covered and decodes; undeclared versions return `{ status: "version-unknown" }`.
7. `original-resolver`: a working resolver returns `found` with expected text, `not-found` for deleted records, and `version-unknown` for unknown versions; unreachable resolver returns `unavailable`; neither throws.
8. `sample-batches`: every sample batch passes `checkBatch` under the connector's declarations.
9. `scheduled-move`: when the source declares `scheduled: true`, `scheduledMoveFixture` is required and proves that moving an event keeps the same item ID and source locator, changes `occurred`, and produces valid batches under `checkBatch`.

Copy and own `examples/ingestion/fixture-resolver.ts` alongside `examples/ingestion/chat-connector.ts` and `examples/ingestion/chat-fixture.json` (or `examples/ingestion/calendar-connector.ts` and `examples/ingestion/calendar-fixture.json` for a scheduled source) as a working starting point so copied connectors can resolve `./fixture-resolver.ts`. The kit proves stability across source reads, while multi-machine sync stability of a real connector's external identity is proven only on two real machines.

## Original resolver contract

An `OriginalResolver` (`(locator: string) => Promise<OriginalOutcome>`) is read-only, reads the source directly on the owner's machine inside the consumer's private wiki, keeps no copy, and never sits in or runs from the wiki core.

A resolver never throws. Every failure returns one of three fixed statuses:

- `not-found`: the record was deleted, unsent, or withdrawn at its source.
- `unavailable`: the source cannot be reached from this machine (for example missing, unreadable, symlinked, oversized, or corrupt).
- `version-unknown`: the locator names a scheme version the resolver cannot read.

Nothing a resolver returns is written to a note, the weekly log or the item store.

## Ask-then-open for source originals

When `evidence show` returns a source-locator entry, it includes an `original` field (`OriginalAccess`: `"open" | "ask-owner" | "none"`), computed strictly from the source's declared `locator` scheme, whether the item is held as eligible for this record in the item store, and the reply's `draftLevel`:

1. `none`: the item's source declares no `locator` scheme, or the item is not held as eligible for this record in the item store (absent, retracted, or belonging to another record). Do not call an original resolver.
2. `ask-owner`: the source declares a `locator` scheme, the item is held as eligible for this record, and the reply's `draftLevel` is `"strictest"` (a strictest note in a wiki whose `highestLevel` is `"strictest"`). Ask the owner before calling the consumer wiki's own original resolver.
3. `open`: the source declares a `locator` scheme, the item is held as eligible for this record, and `draftLevel` is not `"strictest"`. The consumer wiki's own original resolver may be called on demand for the owner.

Link reference entries, chapter references, and weekly log entries carry no `original` field. The wiki core never calls an original resolver, and nothing a resolver returns is written to a note, the weekly log or the item store.

## Worked examples

All examples below are fictional.

### Message store with a global message ID

- Source: `chat`, scheme `{ "identity": "source-id", "versions": [1] }`.
- Native identity: global message ID `msg-global-4812`.
- Locator: `chat:thread/v1.bnvzwollhnrxweylmfu2dqmjs` (`opaqueCode` of the UTF-8 bytes of `msg-global-4812`).

### Meeting notes with external note ID and transcript line block ID

- Source: `meeting-notes`, scheme `{ "identity": "source-id", "versions": [1] }`.
- Native identity: external note ID (`page-702`) and line block ID (`block-19`) joined as `page-702/block-19`.
- Locator: `meeting-notes:line/v1.bobqwozjng4ydel3cnrxwg2znge4q` (`opaqueCode` of the UTF-8 bytes of `page-702/block-19`).

### Calendar with event UID and repeating occurrence start

- Source: `calendar`, scheme `{ "identity": "source-id", "versions": [1] }`.
- Native identity: event `UID` paired with occurrence start as `uid-8841/2026-11-05T09:00:00Z`.
- Locator: `calendar:occurrence/v1.bovuwiljyha2dclzsgazdmljrgewtankuga4tumbqhiydawq` (`opaqueCode` of the UTF-8 bytes of `uid-8841/2026-11-05T09:00:00Z`).

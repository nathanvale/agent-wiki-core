# Notes and families

## Family table ownership

Each consumer wiki owns its family table in `family-table.json` at its wiki root. The wiki core imposes no fixed record families.

Run `family list --wiki <root>` to learn a consumer wiki's defined families, reserved families, base tag, discovery tags, tag limit, and accepted renames from its table.

## Starting a record

Run `note create --wiki <root> --family <name> [--variant <name>] --title <text>` to start a new record. It renders a clean record from the family table (each required heading, with no template hint comments and no optional headings), fills `title`, `created`, any date-templated family fields such as `updated` that the family declares, and `record_id` where the family requires one, places the note at its expected path, and writes it once. Then fill any required sections, add an optional section only when it has content (append it through `note edit plan` and `note edit apply` with `"createIfMissing": true`), and run `family check` and `note check` before treating the note as filed.

## Filing an unfiled note

Run `note file --wiki <root> --record <unfiled note> --family <name> [--variant <name>] [--source <text>]` to file a note waiting in the unfiled folder. It fills the required header fields the family needs (deriving `record_id` by the core rule when missing), writes the filed note to its expected path, and removes the unfiled copy. When the family marks a `plainText` heading and the unfiled body has no level-two heading of its own, `note file` places the body under that opening heading, keeping a leading `# Title` line first. Passing `--source <text>` writes `- <text>` under the family's marked `sourceLines` heading (the owner names the source once, and the agent passes it on each note of the batch). When a family and its variant both mark a heading, the family's mark wins. Its result lists the findings of `family check`'s per-note record check on the filed note; checks that read other notes or the item store are not run. The note is filed either way: fix the findings, then run `family check`. Run `family check` and `note check` afterward to confirm the filed note meets the note contract.

## Editing an existing note

Use the two-step plan and apply flow to change header fields or unsealed section lines on a filed note without editing the Markdown file directly:

1. Run `note edit example` to print valid `--edit-file` JSON text to stdout together with its schema identifier and schema path (`examples/note-edit/edit-file.schema.json`).
2. Write the intended `headerWrites` and/or `sectionLineEdits` to a UTF-8 JSON file, then run `note edit plan --wiki <root> --note <path> --edit-file <file>` (or pass `--record <record_id>` instead of `--note <path>`). `--note` and `--record` are mutually exclusive: use `--note` for any filed note addressed by wiki-relative path, or `--record` when addressing a note by its `record_id`. `note edit plan` writes nothing and returns `baseFingerprint`, `afterFingerprint`, and the planned changes. When the edit changes the note and the note's family declares an `updated` field, `note edit plan` and `note edit apply` also set `updated` to the wiki calendar's day unless the edit file sets `updated` itself.
3. Confirm the planned changes with the wiki owner, then run `note edit apply --wiki <root> --note <path> --edit-file <file> --base-fingerprint <hex> --after-fingerprint <hex>` (or `--record <record_id>`). A consumer wiki may mount its own save command in place of `note edit apply`; use the one the wiki mounts. Passing both `--base-fingerprint` and `--after-fingerprint` from the plan prevents concurrent or drifted writes. `note edit apply` refuses unattended runs and refuses edits to identity fields (`title`, `record_id`, `family`, `variant`) or command-owned sections. A `replaced_by`-only header edit is accepted once the target note is filed, unique, and not earlier than the note being marked; it leaves `updated` unchanged and refuses mixing `replaced_by` with any other change. Run `family check` and `note check` afterward to confirm the edited note meets the note contract.

Worked `--edit-file` JSON example (showing `headerWrites` plus `append` omitting `createIfMissing`, `append` with `createIfMissing: false`, `replace`, and `remove`):

```json
{
  "headerWrites": [
    {
      "name": "status",
      "value": "active"
    },
    {
      "name": "serves",
      "value": "Operations"
    }
  ],
  "sectionLineEdits": [
    {
      "kind": "append",
      "section": "Overview",
      "line": "- Order cedar siding panels."
    },
    {
      "kind": "append",
      "section": "Notes",
      "line": "- Timber delivery confirmed for Friday.",
      "createIfMissing": false
    },
    {
      "kind": "replace",
      "section": "Overview",
      "matchLine": "- Timber delivery tentative.",
      "nextLine": "- Timber delivery booked for Friday."
    },
    {
      "kind": "remove",
      "section": "Overview",
      "matchLine": "- Check spare latch inventory."
    }
  ]
}
```

## Assigning a record ID

Use the two-step plan and apply flow to plan and apply initial record ID writes for family-folder notes: pass `--note <path>` for one family-folder note, or omit `--note` for the whole wiki. The core derives each ID from the note's title (header `title` or level-one heading), lists current holders, and writes the `record_id` line; the caller supplies no ID value (`note edit plan` and `note edit apply` continue to refuse `record_id` writes).

1. Run `note record-id plan --wiki <root> [--note <path>]`, where `--note` is the wiki-relative path of one family-folder note; omit `--note` for the whole wiki as one record ID backfill plan (for example, `--note wiki/projects/garden-shed.md` for one note, or `note record-id plan --wiki <root>` for the whole wiki). It writes nothing and returns `status: "planned"` with `planFingerprint` and each derived `record_id`, or `status: "complete"` when no target note needs a `record_id`. The whole-wiki plan is all-or-nothing: any refusal refuses the whole plan, listing each refusal at once (`--note` plans one note around an unrelated refusal).
2. Confirm the planned writes with the wiki owner, then run `note record-id apply --wiki <root> [--note <path>] --plan-fingerprint <sha256>`. `--plan-fingerprint` is the expected SHA-256 hex fingerprint from `note record-id plan`; apply re-plans and refuses when it differs, so concurrent or drifted writes are not applied. Whole-wiki apply checks and writes each entry in path order; if an entry is refused after earlier entries were written, it stops, confirms only the entries already written (leaving no unresolved operation in the state store), and reports `DOMAIN_NOTE_RECORD_ID_STOPPED` (outcome `failed`, transaction state `completed`, handoff guidance) naming the refused note, code, and cause and every entry already written. A refusal at the first entry (nothing written) reports `DOMAIN_PRECONDITION_UNMET` (`refused`). `note record-id apply` refuses unattended runs, and returns `status: "complete"` without writing if every note in scope already holds its `record_id`. Run `family check` and `note check` afterward to confirm the notes meet the note contract.

Refusal codes and repairs:

- `record-id-not-assignable`: the note is not a `.md` file placed directly in a family folder, has a missing or invalid header, has a `family` header mismatch, has a blank or malformed `record_id`, has a non-string `title`, has no derivable ASCII ID, or is missing an unrelated required family field. Repair: fix the placement, header, title, or required field named in the message, then run `note record-id plan` again.
- `record-id-held`: the derived `record_id` is already held by another filed note, shared by multiple notes, blocked by an unclear note, or reserved earlier in the plan. Repair: retitle one of the notes or resolve the duplicate or unclear holder, then run `note record-id plan` again.
- `record-id-lost`: the note has no `record_id` line but carries `agent-wiki-core-block` markers; no route derives a new ID for it. Repair: for a lost line, run `git log --follow -p -S 'record_id:' -- <path>` and restore the `record_id` line in Obsidian; for a copy, remove the copied marker lines in Obsidian and run `note record-id plan` again.
- `record-id-plan-changed`: the note or holders changed between plan and apply, or `--plan-fingerprint` does not match the fresh plan. Repair: run `note record-id plan` again and pass its new `--plan-fingerprint` to `note record-id apply`.

## Base fields

Every family template carries five base fields in order:

- `family` — record family name declared in `family-table.json`
- `title` — record title
- `summary` — non-empty short summary within `summaryMaxLength`
- `created` — ISO date (`YYYY-MM-DD`) when the note's content was first true
- `tags` — YAML list of tags

By default on every filed note, `family`, `summary`, and `created` are required, and `family-table.json` can switch each of them off (`familyHeader`, `summaryRequired`, `createdRequired` in `table-settings.md`); `tags` is not required unless `family-table.json` sets `baseTag` (which reports `base-tag-missing` when absent); `title`, `aliases`, `record_id`, and `replaced_by` are understood when present. `variant` is also a base field, required where the note's family declares `variants` (rendered after `tags` in each variant's family template). Any family fields declared for that family in `family-table.json` follow the rendered base fields in table order.

## Tags and tag limit

- Carry the base tag and discovery tags declared in `family-table.json`; use no research tags.
- A note's tag limit comes from `tagLimit` in `family-table.json` (default `2`, two in the example). It counts every tag on the note, the base tag included. A `null` `tagLimit` turns the limit off.
- Add a new tag value only through a reviewed family-table change.

## Folders

- Every filed record sits directly in its family folder; there are no subfolders (a hard rule in `table-settings.md`).
- Group notes across a family with relative Markdown links, the `variant` field, and saved views instead of nested folders.

## Required headings

Each family's heading rule sits in `family-table.json`. Every heading the table does not mark `optional: true` is one of that family's required headings. Every required heading must appear in the record as `## <name>` and hold content beyond its hint comment. A heading (on a family or a variant, each counted separately) may also carry optional booleans `"plainText": true` (at most one per heading list; receives a plain unfiled note's body during `note file`) and `"sourceLines": true` (at most one per heading list; receives `- <text>` from `note file --source`).

## Variants

Any record family in `family-table.json` may declare `variants`, giving that family one family template per variant (`templates/<family>-<variant>.md`) instead of a single `templates/<family>.md`. Each consumer wiki owns its variants and may add, edit, rename, or replace them directly in `family-table.json`.

- **Variant entry**: `{ "name": "<name>", "headings": [{ "name": "<heading>", "hint": "<optional hint>" }] }`. Each variant name matches `^[a-z][a-z0-9-]*$` and is unique within its family.
- **Variant heading rule**: Every heading inside a variant is optional by definition (omit the `optional` key). A variant adds optional headings and keeps all of its family's required headings.
- **Heading placement (`afterVariants`)**: On a family heading, set `"afterVariants": true` to render that heading after the variant's headings; family headings without `afterVariants` render before them. Use `afterVariants` only on a family that declares `variants`.
- **Variant check**: On a family that declares `variants`, every record must carry the `variant` header field (after `tags` in rendered family templates). The variant check reports `variant-missing` when `variant` is absent and `variant-not-installed` when `variant` is not declared for that family in `family-table.json`. On a family without `variants`, `variant` is neither required nor refused.
- **Shipped example variants**: Run `family example research` to print the shipped research example with its four example research variants (`engineering`, `holiday`, `product`, and `personal`). Pass `--variant <name>` to include a subset.
- **Copy-and-own**: Paste the printed entry into `family-table.json` to add or drop optional headings or declare a wiki's own variants on any family; each consumer wiki owns its copy and may rename or replace any part of it.

### Variant worked example

Given a generic `event` family with two variants in `family-table.json`:

```json
{
  "baseTag": "example-wiki",
  "discoveryTags": ["operations", "community"],
  "tagLimit": 2,
  "families": [
    {
      "family": "event",
      "folder": "wiki/events/",
      "familyFields": [{ "name": "status", "value": "seed" }],
      "headings": [
        {
          "name": "Goal",
          "hint": "What this event sets out to achieve.",
          "optional": false
        },
        {
          "name": "Follow-up",
          "hint": "Actions after the event.",
          "optional": true,
          "afterVariants": true
        }
      ],
      "variants": [
        {
          "name": "workshop",
          "headings": [
            {
              "name": "Materials",
              "hint": "Slides, tools, or handouts to prepare."
            }
          ]
        },
        {
          "name": "meetup",
          "headings": [
            {
              "name": "Agenda",
              "hint": "Topics and speakers."
            }
          ]
        }
      ]
    }
  ]
}
```

A valid filed record at `wiki/events/spring-workshop.md` (following `templates/event-workshop.md`, with `Goal` before the variant heading `Materials` and `Follow-up` after it):

```markdown
---
family: event
title: "Spring Workshop"
summary: "Hands-on session covering tool maintenance for new members."
created: "2026-04-19"
tags: [example-wiki, community]
variant: workshop
status: active
---

# Spring Workshop

## Goal

Walk new members through sharpening and storing shared tools.

## Materials

Workbench checklist and spare blades.

## Follow-up

Publish the checklist in the shared folder.
```

## Research notes

- A research note is a snapshot that answers one question as of its created date.
- When the answer changes, file a later research note that replaces it, then mark the earlier note with `replaced_by` through `note edit plan` and `note edit apply` as a `replaced_by`-only edit.
- Edit a research note after filing only for typos, broken links, or marking it with `replaced_by` through `note edit plan` and `note edit apply` after filing the later note.
- The shipped research example declares `Question`, `Answer`, `Findings`, and `Evidence` as required headings and `Open questions` as optional, with optional variant headings (`Options compared`, `Method`, `Follow-up`, `Deadlines`, `Getting there`, `Requirements`, `Options`, `Who it affects`). These headings are shipped as an example, not a core rule.

### Worked example: holiday shape

The holiday shape is a worked example, not a rule:

- File the trip itself as a project record.
- File dated research notes (`variant: holiday`) that link to the trip project record.
- File bookable places as organizations and towns as places.

## Promoting old notes

- Promote old notes one at a time through the unfiled folder with `note file`, where the caller chooses and passes `--variant` when the target family declares variants.

## Worked example

Given a generic `project` family in `family-table.json`:

```json
{
  "baseTag": "example-wiki",
  "discoveryTags": ["operations", "planning"],
  "tagLimit": 2,
  "families": [
    {
      "family": "project",
      "folder": "wiki/projects/",
      "familyFields": [{ "name": "status", "value": "seed" }],
      "headings": [
        {
          "name": "Purpose",
          "hint": "Why this project matters.",
          "optional": false
        },
        {
          "name": "Notes",
          "hint": "Working notes.",
          "optional": true
        }
      ]
    }
  ]
}
```

A valid filed record at `wiki/projects/garden-shed.md`:

```markdown
---
family: project
title: "Garden Shed"
summary: "Build a weatherproof storage shed at the back of the yard."
created: "2026-04-12"
tags: [example-wiki, operations]
status: active
---

# Garden Shed

## Purpose

Keep tools dry and off the garage floor.

## Notes

Timber delivery booked for Friday.
```

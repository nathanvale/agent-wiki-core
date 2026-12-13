# Relationships

Guide for drafting, auditing, and closing a relationship section through the wiki commands. All judgment for writing chapters lives here; deterministic checks live in the commands.

## Relational angles

Read the chapter window's evidence through nine relational angles, informed by Esther Perel's published work (used as analytical angles, never impersonating the author):

1. **The live dimension**: what feels active, changing, or tender between us right now.
2. **The pattern between us**: the recurring loop we co-create, not a trait inside one person.
3. **The owner's part**: what I brought, withheld, initiated, or avoided.
4. **Verbs in motion**: what happened in concrete actions rather than fixed adjectives.
5. **Both true**: two realities that hold at the same time without cancelling each other.
6. **Closeness and space**: how distance and nearness moved across the window.
7. **Rituals**: recurring moments, check-ins, or shared habits that held or slipped.
8. **Rupture and repair**: where friction appeared and whether or how we returned to each other.
9. **The story we tell**: the framing I carry about this relationship and whether the evidence still fits it.

## Voice rules

Write every chapter under eleven voice rules, informed by James Baldwin's published work (used as writing rules, never impersonating the author):

1. **Reveal, do not categorise**: show what happened instead of attaching a label to a person.
2. **Hold two truths**: keep tension visible instead of flattening it to one verdict.
3. **Describe the dance, not the dancer**: write about the interaction between us, never a character judgment.
4. **Start with the owner's part**: name my own move first when describing a dynamic.
5. **Say it plainly**: state facts and observations without euphemism or inflation.
6. **Without rancour**: keep anger, score-keeping, and sarcasm out of the record.
7. **Give the same benefit of the doubt**: extend the charity I would want for my own short replies.
8. **Leave room for their side**: every source in the store comes from the owner's devices or the owner's words; this rule is the guard against treating one perspective as the whole truth.
9. **Write as if they will read it**: keep every line fair, honest, and defensible if the other person saw it.
10. **Mark observation, inference and the owner's word**: keep the three separate with their memo marks.
11. **Plain over literary**: choose direct, everyday wording over metaphor or ornament.

## Lenses

An archetype may declare a lens (a book and its author). When a record's archetypes declare lenses, follow the archetype table's lens wording word for word (the archetype table owns it). State the book's three core ideas in one line each before applying them, and record them in `recalled ideas`. Check a real lens against the book before citing `recalled ideas` so nothing is invented or misattributed.

## Weekly step

Each week, append discrete events and disclosures to the weekly log through `weekly-log apply`, then feed the fact tables (`Standing facts`, `Plans`, and `Superseded facts`) from any `fact-new`, `fact-change`, `health`, or `plan` rows before closing a chapter. Copy facts verbatim into their table rows and rewrite only interpretation (chapters and the through-line): never leave a concrete name, date, or number in prose alone, and move changed standing facts to `Superseded facts` with an `Until` date instead of overwriting or dropping them.

## Capture and check-in

Capture the owner's own words as a reflection through `reflection add` (dated now, with an optional `--refers-to` span); capture never writes a weekly-log row directly. Run `weekly-log plan --check-in` (optionally with `--week <YYYY-Www>`) to list records seen in the week with check-in questions, captured reflections, appended rows, pending suggestions, and overdue next-time notes.

Four core log kinds support capture and check-in:

- `next-time`: something to raise or do at the next meeting, with `-` in the event cell; stays open until closed by `done` or withdrawn by `correction`.
- `done`: owner closure citing one or more earlier open rows (`next-time`, `commitment`, `plan`, `booking`, or `care`) in `refs`.
- `care`: a reason to go gently with the person for now, in the owner's words.
- `suggestion`: a proposed row whose summary opens with `<proposed-kind>: ` for owner review.

**Owner-kind rule**: only the owner's approval appends an owner kind (`conflict`, `repair`, `care`, `correction`, `done`, `pattern-confirmed`, `pattern-dismissed`) or a row that accepts a suggestion.

**Suggestion rule**: a `suggestion` row is never edited and is never counted in plan totals or pattern sightings; accept it by appending a new row of the matching proposed kind citing the suggestion in `refs`, or decline it by appending a `correction` row citing it in `refs`.

## Pattern closing order

Describe any pattern as what happens between two people, never as a trait of one person. When closing a chapter with a pattern decision, follow this order:

1. Append the `pattern-confirmed` or `pattern-dismissed` row to the weekly log through `weekly-log apply`, copying deduplicated evidence from its sightings and never citing the open window as a chapter; the appended decision row counts toward `log rows` provenance.
2. Run `chapter plan --draft`, citing `log <id>` on any `Pattern:` claim once two non-overlapping chapters exist; a confirmation built on `before-first` and the first chapter waits until a second chapter exists before becoming a `Pattern:` line.
3. Run `chapter apply`.

## Chapter revisions

- Never edit a sealed approved chapter.
- To change an approved chapter, ask the owner to reopen it with a reason (`chapter reopen --wiki <root> --record <ID> --reference <yyyy-mm> --because-file <path>`).
- A chapter revision is drafted, audited, and approved like any closing (`chapter plan --revise`, `chapter apply --draft --revise`): it rewrites the through-line, keeps every earlier version whole in the item store, and keeps the chapter key and block ID even when the moment title changes.
- After a chapter revision, read `reconfirm` to the owner so they confirm or dismiss affected patterns.

## January fold

This volume's chapters stay in full. From 1 January in the wiki's declared local time zone, `chapter plan` lists earlier approved chapters under `foldDue` and prints `volumeStems` (the volume title prefix and summary stem to copy verbatim). Hand-kept chapters are never listed in `foldDue` and are never folded. Draft a volume summary for each due volume in the scratch file (either as a fold-only draft when `due` is false or alongside the next closing), audit with `chapter plan --draft`, and write through `chapter apply`. `chapter apply` renders each volume collapsed with block ID `^v-<volume>` and marks each folded chapter `left-note` in the item store while keeping its full text, seal, and provenance fields whole. To inspect any approved chapter from the item store, whether `in-note` or `folded`, run the read-only `chapter show --wiki <root> --record <ID> --chapter-key <yyyy-mm>` command.

## Five steps

1. **Run `chapter plan`.** Inspect the plan output. If `danglingLocators` lists chapters, review every approved block citing them; generated blocks follow the log. If the chapter is not due, nothing closes: the draft chapter belongs to the nightly writer, so propose only changes to other approved blocks and skip to step 4. If three questions are listed, ask the owner all three, push approved answers as one `reflection` batch via `ingestion-batch push` (with `refersTo` for the chapter's period or earlier), and re-run `chapter plan`. **Done when** you hold current `windowLabel`, `summaryStem`, `provenanceStem`, and `summaryNow` with no unanswered questions, or confirmed no chapter is due.
2. **Ground each lens and draft in a scratch file outside the wiki.** Ground every declared lens using the archetype table's lens wording (three core ideas, one line each, in `recalled ideas`). Draft in a scratch file outside the wiki using the relational angles and voice rules, in the first person for the owner. Open with front matter holding only `summary`: the through-line (at most 200 characters, rewritten from `summaryNow` and all approved chapters/volumes, weighted towards this chapter; on a person record, third person starting with the person's first name). Title the chapter with the plan's window label and a suggested moment title: the period's biggest moment in sentence case, starting from the draft chapter's suggestion (a quiet period still gets one: `"A quiet, steady month"`). Copy `summaryStem` and `provenanceStem` verbatim. End the summary line with `approved by <attribution>`. Complete provenance in order: `claim evidence`, optional `recalled ideas`, then `approved <ISO date> by <attribution>`. Write `provenance: <fields>` under the chapter (scratch draft only; `chapter apply` stores it in the item store). **Done when** the scratch draft holds `summary`, the plain-form section, and `provenance: <fields>`.
3. **Read the draft to the owner for context.** Read the draft to the owner for context every time before auditing; the owner keeps, edits, or replaces the moment title and adds missed meaning. Push added context via `ingestion-batch push` as a `reflection` batch, re-run `chapter plan`, and redraft with updated `summaryStem` and `provenanceStem`. **Done when** the owner has read the draft and any added context is reflected in a fresh plan and redraft.
4. **Audit with `chapter plan --draft` until `awaiting-approval`.** Run `chapter plan --draft` on the scratch file and read the findings list, not the exit code. Fix every finding until `awaiting-approval` has zero findings. After pushing a reflection, hitting `provenance-differs`, or crossing local midnight, run a fresh `chapter plan` and redraft before auditing again. `awaiting-approval` means clean; only the owner's reading at closing is approval. **Done when** `chapter plan --draft` reports `awaiting-approval` with zero findings.
5. **Close and verify.** When a chapter is due, show the owner only four things: the new chapter, its moment title, any changed lines in other blocks, and proposed `summary` beside current `summary`; the owner approves all four together. When no chapter is due, show only changed lines in other approved blocks and any proposed `summary` beside current `summary`. If `summary` changes, redraft and audit again. On approval, confirm the approver, run `chapter apply` on the audited scratch draft, then run `family check` and `note check` until both report zero findings. Never edit the note, wherever it lives; how a command-written block looks belongs to the note surface, and every finding is repaired only through the command it names. **Done when** `chapter apply` succeeds and `family check` and `note check` report zero findings.

## Memo discipline

A chapter is an analytic memo. Open every claim line with its memo mark:

- `Observed:` cites source locators for concrete events or counts.
- `Inferred:` cites the observations or reflections it rests on.
- `Owner's word:` cites a reflection from the owner.
- `Pattern:` names a recurring pattern across two non-overlapping chapters and carries the owner's dated confirmation.

Never merge observation, inference, and the owner's word into one sentence; keep them apart on separate lines.

- **Remembered-later reflections**: a claim resting only on a reflection marked remembered later carries the same caution as a tone claim.
- **First person and through-line**: write every drafted line in the first person for the owner, except a person record's through-line (`summary`), which is third person and starts with the person's first name.
- **Health rule**: a health fact enters only as `Owner's word:` or a standing fact the owner confirmed. Never write an inferred health history; the draft audit refuses any `Inferred:` claim carrying a health word.
- **Audit trail**: append-only chapters and their recorded evidence lists in the item store form the audit trail.

## Flow table

| Source | Item store | Weekly log | Chapter plan output | Model prompt | Note |
| --- | --- | --- | --- | --- | --- |
| `chat`, `mail` (written sources; other people's words) | Dates, channels and locators; no message text | An event or fact in the owner's plain words with its locator (a booking, a date, a name); never quotes a message and never reads tone into one | The same fields | Only what the plan printed | A locator as evidence, kept in the block entry; never a quote or a reading of tone. A fact from a message enters as a log row in plain words |
| `reflection` (the owner's own words) | Text, within the item kind's limit | May hold the owner's words | Text | Text | The owner's word, marked as such, citing the reflection |

An item flows only where its source's row allows, judged by the norms of the place it came from. The table above is the shipped example. A consumer wiki keeps its own flow table in its own agent instructions with a row for each source it declares; use the consumer's table whenever one exists. Treat any source with no row in the active table as allowed in the item store and nowhere else. Plan output and a draft go only where `draftLevel` allows; never send plan output or a draft to a model or place that cannot hold `draftLevel`.

Log rows are appended only through `weekly-log apply`. Never edit a weekly log file by hand, and repair every row finding only through the command it names.

## Generated blocks

The brief (`The story so far`) and `Coming up` are generated blocks: `brief refresh` and `chapter apply` rebuild them from the weekly log, the item store and the clock.

- Never draft or hand-edit a generated block, in a scratch draft or in the note.
- To change one, change the log (a row, `done`, or a capture) and run `brief refresh` (`--wiki <root> --record <ID>`).
- When asked to refresh a brief, push the scheduled source first, then run `brief refresh`.

When `family check` reports a hand edit to a generated block, run the `brief refresh --wiki <root> --record <ID> --rescue` it names: the kept lines become a reflection and an `owner-note` row, and the block is rebuilt. A weekly check-in withholds that reflection wherever it withholds the `owner-note` row, so a rescue from a `high` note stays withheld at a `normal` check-in.

## Inspecting evidence

When asked for a claim's evidence or what a whole note rests on, run `evidence show --wiki <root> --record <ID>` (optionally with `--reference <reference>` for one chapter key, claim address, or evidence entry) and answer in chat in a place allowed for `draftLevel`. Never write an evidence entry or message text into a note.

## Format reference

Plain-form relationship section grammar; note-surface rendering belongs to the surface.

- **Block order**: optional brief block (`### The story so far`, at most five labelled cue lines), optional `### Coming up` table (both are generated blocks, never drafted), optional `### Standing facts`, optional `### Plans`, chapters newest first (optional draft first, then approved descending by key), volumes newest first, and optional `### Superseded facts` last.
- **Volume summary**: `### <volume> · volume, <N> chapters · <Moment title>`, summary line copied from `volumeStems`, blank line, 1 to 8 memo-marked claims; draft provenance: `provenance: foldedChapters <yyyy-mm, ...>; claim evidence <entries>`.
- **Standing facts table**: `### Standing facts`, header `Fact | Value | Since | As of` (`-` for empty, partial dates/spans for `Since`, full date optionally followed by `check` for `As of`); draft provenance `provenance: row <N>: group=<group>; known-by=<known-by>; evidence=<entries>` stays in the store only.
- **Plans table**: `### Plans`, header `Plan | As of | Plan status` (`As of` is a full date optionally followed by `check`; `Plan status` is `open`, `done`, or `dropped`); draft provenance `provenance: row <N>: evidence=<entries>` stays in the store only.
- **Superseded facts table**: `### Superseded facts`, header `Fact | Value | Since | Until` (empty entries use `-`; `Since` and `Until` accept partial dates or spans), append-only and never edited or removed; draft provenance `provenance: row <N>: group=<group>; known-by=<known-by>; evidence=<entries>` stays in the store only.
- **Chapter title**: `### <windowLabel> · <moment title>` with one ` · ` separator. Labels: `<yyyy-mm> <Month>`, `<yyyy-mm> Q<n> <Mon> to <Mon>`, `<yyyy-mm> <Mon> to <Mon>`. Moment title starts capitalized with no middle dot. Draft titles end with `draft, closes <d Mon>`.
- **Summary line**: plain text with no bold or italics, parts joined by ` · `:
  - Dates: `<d Mon> to <d Mon> <yyyy>` (or `<d Mon> <yyyy> to <d Mon> <yyyy>` across years), ending with `so far` on a draft chapter.
  - Counted evidence: `no messages`, or up to three kinds descending by count then name (`<N> <kind>`), optionally followed by `and <N> other`.
  - Gaps: `no gaps`, `1 gap`, or `<N> gaps`.
  - Approval: `approved by <attribution>` on an approved chapter (followed by `· revised <d Mon> <yyyy>` on a revised chapter), or `not yet approved` on a draft chapter.
- **After-summary lines**: draft detail lines appear only on a draft chapter (`Suggested moment: <moment title>`, at most one; `Recalled ideas from <book>: <idea> / <idea> / <idea>`, one per lens); `Revised because: <reason>` appears directly under the summary line on a revised approved chapter.
- **Claims**: one blank line after the summary line (or after-summary lines), then bullets opening with `Observed:`, `Inferred:`, `Owner's word:`, or `Pattern:`. No inline evidence, footnotes, or trailing bracketed lists. A tone word backed only by written sources must state tone is `unclear`. A `Pattern:` line cites two non-overlapping chapters in `claim evidence` and carries `Owner confirmed <YYYY-MM-DD>`.
- **Draft provenance line**: `provenance: <fields>` appears only in the scratch draft (never in a filed note). Pairs are `<key> <value>` joined by `; ` in order:
  - From `provenanceStem`: `window`, optional `skipped`, `counted`, `written episodes`, `other episodes`, `reflections`, optional `remembered later`, optional `log rows`, optional `archetype versions`, `coverage gaps`, `read-through`, `evidence basis`.
  - Added by the drafter: `claim evidence` (`none`, or ascending `<n>: <entry>, <entry>` joined by ` | ` with `<source>:<reference>`, `chapter <yyyy-mm>`, or `log <row id>`), optional `recalled ideas` (`<book>: <idea> / <idea> / <idea>` joined by ` | `), and on an approved chapter `approved` (`<YYYY-MM-DD> by <attribution>`), optionally followed on a revised chapter by `revised` (`<YYYY-MM-DD>`) and `replaces` (`<seal>`).

### Worked example

Two consecutive monthly chapters in plain form, newest first:

```markdown
### 2026-04 April · Sunday walk by the canal

1 Apr to 30 Apr 2026 · 6 texts, 1 reflection · no gaps · approved by Owner

- Observed: We exchanged short check-ins during the week and walked along the canal on the second Sunday.
- Inferred: Setting a regular Sunday time made it easier for me to reach out without waiting for a reason.
- Owner's word: I felt calmer once we agreed to keep Sundays unhurried.

### 2026-03 March · A quiet, steady month

1 Mar to 31 Mar 2026 · 4 texts · no gaps · approved by Owner

- Observed: We traded brief schedule messages across four days in March.
- Inferred: Because we only exchanged short texts, the tone between us stayed unclear while both of us were busy.
```

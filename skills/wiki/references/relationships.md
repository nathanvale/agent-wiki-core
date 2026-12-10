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

An archetype may declare a lens (a book and its author). When a record's archetypes declare one or more lenses, follow the archetype table's lens wording word for word (the archetype table owns that wording; this page keeps no copy of it). State the book's three core ideas in one line each before applying them, and record them in `recalled ideas`. When a lens names a real book, check a real lens against the book before citing `recalled ideas` so no recalled idea is invented or misattributed. For example, with a fictional book such as *The Quiet Harbour* by M. Solis, state its three core ideas first, apply them to the window, and record them in `recalled ideas`.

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

## January fold

This volume's chapters stay in full. From 1 January in the wiki's declared local time zone, `chapter plan` lists earlier approved chapters under `foldDue` and prints `volumeStems` (the volume title prefix and summary stem to copy verbatim). Hand-kept chapters are never listed in `foldDue` and are never folded. Draft a volume summary for each due volume in the scratch file (either as a fold-only draft when `due` is false or alongside the next closing), audit with `chapter plan --draft`, and write through `chapter apply`. `chapter apply` renders each volume collapsed with block ID `^v-<volume>` and marks each folded chapter `left-note` in the item store while keeping its full text, seal, and provenance fields whole. To inspect any approved chapter from the item store, whether `in-note` or `folded`, run the read-only `chapter show --wiki <root> --record <ID> --chapter-key <yyyy-mm>` command.

## Five steps

1. **Run `chapter plan`.** Inspect the plan output for the record. If the plan lists any chapters under `danglingLocators`, review every approved block that cites a listed chapter; the generated blocks follow the log on their own. If `chapter plan` reports that a chapter is not due, there is nothing to close: the draft chapter belongs to the nightly writer, so propose only changes to other approved blocks and skip to step 4. If the plan lists the three questions, ask the owner all three, push the approved answers as one `reflection` batch through `ingestion-batch push`, and run `chapter plan` again. Whenever an answer is about the chapter's period or an earlier time, include `refersTo` with the span it is about. **Done when** you hold the current plan output (`windowLabel`, `summaryStem`, `provenanceStem`, `summaryNow`) and no unanswered plan questions remain, or you confirmed no chapter is due.
2. **Ground each lens and draft in a scratch file outside the wiki.** Ground every lens declared by the record's archetypes using the archetype table's lens wording (three core ideas, one line each, recorded in `recalled ideas`) before drafting. Draft in a scratch file outside the wiki using the relational angles and voice rules, written in the first person for the owner. Open the scratch file with front matter holding only `summary`: the through-line, one line of at most 200 characters rewritten from `summaryNow` and every approved chapter and volume summary, weighted towards this chapter; on a person record, write `summary` in the third person starting with the person's first name (the first word of the note name). Title the chapter with the plan's window label and a suggested moment title: the period's biggest moment in sentence case, starting from the draft chapter's suggestion; a quiet period still gets one (`"A quiet, steady month"`). Copy `summaryStem` and `provenanceStem` verbatim as printed. Complete the summary line with `approved by <attribution>`. Complete the provenance fields in order by adding `claim evidence` for every drafted claim, then `recalled ideas` when any lens was grounded, then `approved <ISO date> by <attribution>` with the closing date and intended approver. Write the completed stem as `provenance: <fields>` under the chapter; `provenance: <fields>` belongs only in the scratch draft, because `chapter apply` stores it in the item store and no note carries it. **Done when** the scratch draft holds the proposed `summary`, the plain-form relationship section, and the completed `provenance: <fields>` line under the new chapter.
3. **Read the draft to the owner for context.** Read the draft to the owner for context every time before auditing for closing; the owner keeps, edits, or replaces the suggested moment title and adds any meaning the logs missed. Push that context as a `reflection` batch through `ingestion-batch push`, run `chapter plan` again, and redraft with the updated `summaryStem` and `provenanceStem`. **Done when** the owner has read the draft, chosen or adjusted the moment title, and any added context is pushed and reflected in a fresh plan and redraft.
4. **Audit with `chapter plan --draft` until `awaiting-approval`.** Run `chapter plan --draft` against the scratch file and read the findings list, not the exit code. Fix every finding until the audit reports `awaiting-approval` with zero findings. Whenever a reflection is pushed or the audit reports `provenance-differs`, run a fresh `chapter plan` and redraft before the next audit. If a closing crosses local midnight, run a fresh `chapter plan` and redraft, because the approval date and any unfinished window move with the day. `awaiting-approval` means the draft is clean; only the owner's reading at closing is approval. **Done when** `chapter plan --draft` reports `awaiting-approval` with zero findings on the current scratch draft.
5. **Close and verify.** At the closing, when a chapter is due, show the owner only four things: the new chapter, its moment title, any changed lines in other blocks, and the proposed `summary` beside the note's current `summary`; the owner approves all four together. When no chapter is due, show only the changed lines in other approved blocks and any proposed `summary` beside the current `summary` for approval. In either case, if `summary` changes, redraft and audit again. On approval, confirm the approver, run `chapter apply` on the audited scratch draft, then run `family check` and `note check` until both report zero findings. Never edit the note, wherever it lives; how a command-written block looks belongs to the note surface, and every finding is repaired only through the command it names. **Done when** `chapter apply` succeeds and both `family check` and `note check` report zero findings.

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

This section states the plain-form relationship section grammar in prose so agents do not need to read TypeScript source inside an installed package. How a command-written block looks in a specific wiki belongs to its note surface.

- **Block order**: optional brief block (`### The story so far`, at most five labelled cue lines), optional `### Coming up` table (both are generated blocks, never drafted), optional standing facts table (`### Standing facts`), optional plans table (`### Plans`), followed by chapters newest first (optional draft chapter first, then approved chapters descending by chapter key), volumes newest first (descending by calendar volume), and optional superseded facts table (`### Superseded facts`) last.
- **Volume summary**: `### <volume> · volume, <N> chapters · <Moment title>`, a plain summary line copied from `volumeStems`, one blank line, and 1 to 8 memo-marked claims. Its draft provenance line is `provenance: foldedChapters <yyyy-mm, ...>; claim evidence <entries>`.
- **Standing facts table**: `### Standing facts` holding a four-part Markdown table with exact header `Fact | Value | Since | As of`, where empty entries use `-`, `Since` accepts partial dates or spans, and `As of` is a full date optionally followed by `check`. Each row's fact group, known-by, and evidence live in the block entry (`provenance: row <N>: group=<group>; known-by=<known-by>; evidence=<entries>`) and never appear in the note.
- **Plans table**: `### Plans` holding a three-part Markdown table with exact header `Plan | As of | Plan status`, where `As of` is a full date optionally followed by `check` and `Plan status` is `open`, `done`, or `dropped`. Each row's evidence lives in the block entry (`provenance: row <N>: evidence=<entries>`) and never appears in the note.
- **Superseded facts table**: `### Superseded facts` holding a four-part Markdown table with exact header `Fact | Value | Since | Until`, where empty entries use `-` and `Since` and `Until` accept partial dates or spans. Each row's fact group, known-by, and evidence live in the block entry (`provenance: row <N>: group=<group>; known-by=<known-by>; evidence=<entries>`) and never appear in the note; superseded rows are append-only and never edited or removed.
- **Chapter title**: `### <windowLabel> · <moment title>` with a single ` · ` separator. Monthly window label: `<yyyy-mm> <Month>`. Quarterly window label: `<yyyy-mm> Q<n> <Mon> to <Mon>`. Span window label: `<yyyy-mm> <Mon> to <Mon>`. Moment title starts with a capital letter and holds no middle dot. A draft chapter title ends with `draft, closes <d Mon>`.
- **Summary line**: plain text with no bold or italics, parts joined by ` · `:
  - Dates: `<d Mon> to <d Mon> <yyyy>` (or `<d Mon> <yyyy> to <d Mon> <yyyy>` across years), ending with `so far` on a draft chapter.
  - Counted evidence: `no messages`, or up to three kinds descending by count then name (`<N> <kind>`), optionally followed by `and <N> other`.
  - Gaps: `no gaps`, `1 gap`, or `<N> gaps`.
  - Approval: `approved by <attribution>` on an approved chapter, or `not yet approved` on a draft chapter.
- **Draft chapter detail lines** (immediately after the summary line on a draft chapter only, never on an approved chapter):
  - `Suggested moment: <moment title>` (at most one line)
  - `Recalled ideas from <book>: <idea> / <idea> / <idea>` (one line per lens)
- **Claims**: one blank line after the summary line (or draft detail lines), then bullet lines opening with `Observed:`, `Inferred:`, `Owner's word:`, or `Pattern:`. A claim line never shows inline evidence, footnotes, or a trailing bracketed list. A tone word backed only by written sources must state that tone is `unclear`. A `Pattern:` line cites two non-overlapping chapters in `claim evidence` and carries `Owner confirmed <YYYY-MM-DD>`.
- **Draft provenance line**: `provenance: <fields>` appears only in the scratch draft (never in a filed note). Pairs are `<key> <value>` joined by `; ` in order:
  - From `provenanceStem`: `window`, optional `skipped`, `counted`, `written episodes`, `other episodes`, `reflections`, optional `remembered later`, optional `log rows`, optional `archetype versions`, `coverage gaps`, `read-through`, `evidence basis`.
  - Added by the drafter: `claim evidence` (`none`, or ascending `<n>: <entry>, <entry>` segments joined by ` | `, where each entry is a `<source>:<reference>` locator, a chapter reference `chapter <yyyy-mm>`, or a log reference `log <row id>`), optional `recalled ideas` (`<book>: <idea> / <idea> / <idea>` joined by ` | `), and on an approved chapter `approved` (`<YYYY-MM-DD> by <attribution>`).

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

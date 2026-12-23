# Wiki core glossary

This file is the source of truth for the words the wiki core owns: a wiki and
what it holds, families, the note contract, what a check reports,
and how a wiki consumes the core. No other glossary defines them.
`GLOSSARY-MAP.md` names the glossaries that own every other word, and how
these words become names in code.

Each term below is the word to use, with what it means and the words to avoid.

## Language

An `_Avoid_` line lists words not to use for its term. The ban is for that
term only: `base` is avoided for a saved view and is still the right word in
base tag. A note in parentheses narrows the ban further: it covers the words before
it, back to the previous note or semicolon. A word with no note after it is
never used to name its term, in prose or in a file, folder or symbol name.

### The core and the wikis that use it

**Wiki core**:
This repository's package: the commands, rules and skills that every wiki
shares. Say core once the context is clear.
_Avoid_: engine, framework, library; kernel (the kernel is the CLI core this
package is built on)

**Consumer wiki**:
A repository that holds one wiki and takes its shared commands from the wiki
core. Say consumer once the context is clear.
_Avoid_: client, downstream, host; generated repository (the template's word
for any repository it made)

**Core pin**:
The one full commit of the wiki core that a consumer wiki names. Everything a
consumer gets from the core comes from that commit. Code may say version and
tag.
_Avoid_: release; Pin (unqualified: the kernel owns Pin)

**Core pin move**:
Changing a consumer wiki's core pin to another commit, with whatever the
consumer guard then asks for. Code may say update.
_Avoid_: upgrade, bump; Pin move (unqualified: the template owns Pin move)

**Shared command**:
A command the wiki core ships for consumer wikis to mount.
_Avoid_: core command, generic command; plugin (Obsidian's)

**Mount**:
To add a shared command to a consumer wiki's own command-line tool, under
that tool's name.
_Avoid_: install (a pointer skill is installed), register, wire

**Capability**:
A named part of the wiki core that a consumer wiki switches on. A consumer
that leaves it off gets none of its fields, rules or commands.
_Avoid_: feature (verify-cli's); module; plugin (Obsidian's); add-on (the kernel owns Add-on);
capabilities (a kernel command's list of the add-ons it uses)

**Wiki skill**:
The guide skill the wiki core ships for agents working in a consumer wiki. It
tells them to act through the command-line tool and to check before filing.
_Avoid_: guide (unqualified), manual, wiki guide skill

**Shipped pointer**:
The pointer skill for the wiki skill, as the wiki core ships it at the core
pin.
_Avoid_: stub, shim

**Installed pointer**:
A consumer wiki's own copy of the shipped pointer, in its skill folder.
_Avoid_: local skill, copy (unqualified)

**Maintainer skill**:
The skill for agents changing the wiki core itself. It lives in this
repository's own skill folder and is never shipped to a consumer wiki.
_Avoid_: contributor guide, dev skill, core skill

**Consumer guard**:
The check a consumer wiki runs on its own install of the wiki core. It reads
files only and changes nothing.
_Avoid_: doctor (the template owns Doctor), validator, verifier, install check

**Install finding**:
A finding of the consumer guard: one way a consumer wiki's install differs
from what its core pin gives, with its repair.
_Avoid_: guard problem, install error, mismatch (unqualified)

**Nested kernel**:
A second copy of the kernel installed under the wiki core, because the core
and the consumer wiki name different kernel commits. It is an install
finding.
_Avoid_: duplicate kernel, kernel conflict

**Agent guard**:
The check an agent harness runs before an agent's file tool writes, and the
git pre-commit check that runs when an agent commits. It refuses a direct
write or commit to a note or to the weekly log and names the route to use.
_Avoid_: hook (the harness's word), write lock; guard (unqualified: the
consumer guard checks an install, the link guard answers for a cross-note
link)

**Public surface**:
What the wiki core promises a consumer wiki to keep stable: its commands as
discovery prints them, its named export entries and their symbols, the header
fields and environment variables it reads, and its shipped skill files.
`recorded-surface.json` records it.
_Avoid_: API (unqualified), exports

**Shipped content**:
Every file the wiki core ships for people or agents to read: its skills,
README, AGENTS.md, glossaries, docs and examples. The leak check refuses
personal content in it.
_Avoid_: public files, distribution

**Example**:
A family, variant, settings file or saved view the wiki core ships for a wiki to
copy. The wiki owns its copy. Code may say default.
_Avoid_: preset, built-in

**Installed example**:
A family table entry copied from what `family example` prints, with a record
of the example's name, its chosen variants and their fingerprint.
_Avoid_: installed family (that is a family whose template is in the wiki)

### A wiki and what it holds

**Wiki**:
One domain's Markdown knowledge: its notes and its family templates.
_Avoid_: second brain, knowledge base; vault (Obsidian's)

**Wiki root**:
The folder that holds one wiki. A shared command's `--wiki` option takes a
wiki root. Obsidian calls it a vault.
_Avoid_: repo; vault (Obsidian's); workspace (Obsidian's)

**Wiki folder**:
The `wiki/` folder inside a wiki root. It holds the family folders and the
family-free folders.
_Avoid_: vault (Obsidian's); wiki (for the folder: a wiki is the whole)

**Unfiled folder**:
The one folder inside the wiki folder where notes wait before they are filed. A
note there need not meet the note contract. A wiki may have none.
_Avoid_: waiting area, inbox, staging folder

**Item store**:
The private store, outside the wiki root and never committed, that holds one
wiki's ingested items, coverage claims, push receipts and block entries. It
keeps locators to sources and none of their text; the only text it holds is
the owner's own. No ingested item is overwritten, and only an erasure removes
one; a block entry is replaced when its block is written again.
_Avoid_: database, cache, landing zone; inbox (the unfiled folder's usual
name); store (unqualified: the kernel has a rooted store)

**Suite folder**:
An optional single folder name a consumer wiki passes as `suite` to nest a
CLI's state and item store under `$XDG_STATE_HOME/<suite>/<cli>/`. It follows
the single-segment rule, and `<CLI>_STATE_DIR` wins over it.
_Avoid_: root folder, namespace folder

**Note**:
One Markdown file inside the wiki folder, or its counterpart on a note surface
that is not files. A family template, a design doc and an instruction file such
as `AGENTS.md` are not notes. Code may say entry.
_Avoid_: page, document

**Header fields**:
The named values at the top of a note, between its opening and closing `---`
lines, as written. Obsidian calls them properties.
_Avoid_: metadata, properties, frontmatter (one word)

**Record**:
A note that owns one thing, such as one person or one project, and belongs to a
record family. Code may say entry.
_Avoid_: entity; item (an ingested item is evidence about a record)

**Record ID**:
The stable identity of a record. A new record ID is formed as
`<family>_<snake_case title>` from the record's family and title (both
snake-cased), and does not change when the record's title, path or spelling
does. Evidence may name a record ID before its record is filed and after it is
gone. Code may say key.
_Avoid_: slug

**Record ID reading**:
What a note's `record_id` header field reads as: `absent` (no key), `blank`
(empty or null, not a holder), `id` (one valid record ID), or `unclear`
(malformed, duplicated or inside unreadable header fields, with any valid
candidate record IDs and any written malformed string values it might hold).

**Family-folder note**:
A filed note placed directly inside a family folder (not in a subfolder, an
unfiled folder, or a family-free folder).

**Holder** (record ID assignment):
A filed note whose header fields hold a `record_id`, in a family folder or a
family-free folder.

**Target note** (record ID assignment):
A family-folder note directly in its folder, with header fields and no
`record_id` key. A blank or null `record_id` is neither target nor holder.

**Derived record ID**:
The record ID formed for a family-folder note from its folder's family and its
title (header `title`, else the first level-one heading), using the same shape
as `note create`.

**Lost record ID** (record ID assignment):
A target note whose body carries an `agent-wiki-core-block` marker line outside
a code fence, showing a route once wrote to it by record ID. No route derives a
new ID for it.

**Initial record ID write**:
The one-line `record_id` header write on a target note, made only through
`note record-id apply`.

**Record ID grant**:
The decision that a target note is eligible for an initial record ID write,
naming its path, family, and derived record ID.

**Record ID backfill plan** (record ID assignment):
The read-only output of `note record-id plan` without `--note`: one entry per
target note in path order, and a plan fingerprint.

**Plan fingerprint** (record ID assignment):
The SHA-256 of a record ID plan's entries; `note record-id apply` requires it
and refuses if a fresh plan differs.

**Alias**:
Another name a reader might use to look for a record.

**Status**:
Where a record is in its life: seed while it is being planned, active while
it is happening, archived once it is done or dropped. It is a family field
that the core's example families carry, not a base field.
_Avoid_: stage, state (for a record)

**Fingerprint**:
The SHA-256 of a note's, an installed example's, an ingested item's or a
batch's content, or of a chapter plan's evidence.
_Avoid_: checksum, digest; hash (unqualified); fingerprint for a sealed
block's hash (that is its seal)

**Research note**:
A record of the research family that answers one question as of its created
date. A later research note replaces it; it is never brought up to date.
_Avoid_: research page, living note

**Saved view**:
An Obsidian Base file that lists notes matching a filter.
_Avoid_: base (unqualified: the base tag is something else), query

**Wiki calendar**:
The one module that owns a consumer wiki's clock and declared time zone. It
checks time zone and clock settings at mount and supplies each subject's
calendar (`family`, `ingestion`, `relationship`) with one `read()` per run.
_Avoid_: clock service, timezone manager

**Declared time zone**:
The one IANA time zone name containing `/` or `UTC` that a consumer wiki
declares for its wiki calendar (`calendar.timeZone` or `relationship.timeZone`).
When none is declared, the wiki calendar defaults to UTC; when both ingestion
and relationship are enabled, a declared time zone is required.
_Avoid_: timezone (one word), local timezone, system timezone

**Default UTC calendar**:
The wiki calendar variant returned when a consumer wiki declares no time zone
and no enabled capability requires one. Its `dayOf` and `read().day` use UTC
and it carries no `timeZone` field.
_Avoid_: fallback clock, implicit timezone

### Families

**Record family**:
The grouping of records by what they own, such as people, projects or products.
A family decides the record's folder, its family templates and its headings. Say
family once the context is clear. Code may say type and kind.
_Avoid_: category, taxonomy

**Family table**:
A consumer wiki's one table that defines every record family, the reserved
families, the family-free folders, the base tag, the discovery tags, the tag
limit and the accepted renames. It is the file `family-table.json` in the
wiki root. The wiki core reads it; each consumer writes its own.
_Avoid_: schema (the note contract is the schema), registry

**Family folder**:
The one folder inside the wiki folder that holds a family's records. It is
flat: no note sits in a folder below it.

**Defined family**:
A record family that the family table gives a family template and a heading
rule.

**Installed family**:
A defined family whose family template is in the wiki.

**Reserved family**:
A record family that the family table names with a family folder and no
family template yet.

**Family-free folder**:
A folder inside the wiki folder that holds notes of any family or none.

**Family template**:
The Markdown file a new record of one family starts from. A family with
variants has one family template per variant.
_Avoid_: template (unqualified: Template is the repository that makes
repositories)

**Variant**:
One of several family templates that a record family declares; a note's
`variant` header field names the one it follows. Code may say type and kind.
_Avoid_: subfamily, research type

**Heading rule**:
The record of which headings a family's records carry, in what order, and
which may be left out when empty. The family table holds it. The headings it
does not mark optional are the family's required headings. A variant has its
own heading rule, whose headings are all optional.
_Avoid_: heading template, outline

**Plain-text heading**:
The one heading a family or variant marks with `plainText: true` in the family
table to receive the body of a plain unfiled note that has no level-two heading
of its own during `note file`.

**Source-lines heading**:
The one heading a family or variant marks with `sourceLines: true` in the
family table to receive a source line written by `note file --source`.

**Source line**:
A single-line bullet (`- <text>`) that `note file --source` writes under a
family's or variant's source-lines heading to record where an unfiled note came
from.

**Base tag**:
The tag every record carries.

**Discovery tag**:
A tag that says where a reader might look. One discovery tag can cross families.
Code may say label.
_Avoid_: category

**Tag limit**:
The most tags one note may carry, the base tag included, as the family table
sets it.

**Accepted rename**:
A change of a family name, a family folder or a heading that a wiki's owner
accepted and that an existing wiki has to follow.
_Avoid_: migration

**Wiki rule**:
A rule about records that one consumer wiki adds to the wiki core's own. The
core runs it beside its own rules and reports its findings the same way. Code
may say override.
_Avoid_: custom rule, plugin rule

**Table setting**:
A key in the family table that turns one policy rule on or off, or sets its
value, for the whole wiki or one family. A key left out takes the core's
default. Code may say option and config.
_Avoid_: flag

**Hard rule**:
A rule the wiki core enforces in every wiki because one of its commands breaks
without it. The contribution guide names that command.
_Avoid_: core policy, invariant

### The note contract

**Note contract**:
The one statement of which header fields a filed note carries: the base fields,
plus, for a record, the family fields of its record family. A filed note with no
family carries the base fields only. Family templates, check rules and the wiki
skill's field text all come from it. Code may say spec.
_Avoid_: schema (unqualified), front matter rules

**Base field**:
A header field of the note contract that the wiki core reads on every note,
whatever its family. `family`, `summary`, `created` and `tags` are required;
`title`, `aliases`, `record_id` and `replaced_by` are understood when
present. Table settings say which of them a filed note must carry. Every
family template carries the required ones and `title`. The created date is
one. `variant` is one, required where the note's family declares variants.
_Avoid_: required field (a family field can be required too), core field

**Family field**:
A header field that the notes of one record family carry on top of the base
fields. A consumer wiki's family table names them. The family table gives
each one the value a new family template starts with.
_Avoid_: extra, custom field

**Created date**:
The base field `created`: the local day the note's content was first true, in
the wiki's declared time zone (UTC when none is declared), as an ISO date.
_Avoid_: creation time, date added, timestamp

**Created date source**:
Where `note file` took a note's created date from: `created` (the `created`
header field), `date` (the `date` header field), `file-name` (a leading
`YYYY-MM-DD` in the unfiled file's name), or `today` (the wiki calendar's
current day). Reported as `createdFrom` in `note file` results.
_Avoid_: date origin, created kind, source (unqualified)

**Filed**:
Said of a note that sits in a family folder or a family-free folder, not the
unfiled folder, and so must meet the note contract.
_Avoid_: published, live, committed

**Import**:
Bringing one outside document into a wiki as a note through the command-line
tool, which gives it the header fields the note contract asks for.
_Avoid_: migrate; ingest (an ingested item never becomes a note); copy (for an
import: a file copied by hand skips the contract)

**Note name**:
The file name every filed note carries, made from its title, or, where the
family table allows dated names, from its created date and its title.
_Avoid_: slug, filename (one word, for the rule)

**Name change**:
Moving a filed note to the path its family and title give, together with
every relative link the move needs rewritten.
_Avoid_: rename (unqualified: an accepted rename is a family's)

**Kept original**:
A verified copy of a file that a name change will alter, held until the change
completes. Code may say snapshot.
_Avoid_: backup

**Collision**:
A planned change or name change that would move a file onto a path that
already exists, or give two filed notes the same note name.

**Note edit**:
An owner-confirmed change to a filed note's header fields or single unsealed
section lines, planned before writing without requiring ingestion.
_Avoid_: direct edit, note patch

### What a check reports

**Finding**:
One thing a check reports about one path, with a kind and a detail, or about one
position in a batch, with a kind only. A finding of `family check` also names
the check that reported it. Code may say problem and error.
_Avoid_: issue (a GitHub issue is a tracker item, not a finding), violation

**Note check**:
The check that runs the pinned Markdown linter over a wiki root's notes and
family templates and fails on any Markdown finding. It names each file to the
linter, so an ignore file cannot hide one.
_Avoid_: lint, markdown lint

**Checked file**:
One Markdown file that the note check gave the linter by name.

**Markdown finding**:
A finding of the note check: one linter rule that one note or family template
breaks at one line. Each one carries a repair.
_Avoid_: lint error

**Skipped outside link**:
A relative link in a checked file whose target lies outside the wiki root.
The note check lists it and does not report it as a Markdown finding.
_Avoid_: external link (any web link is external)

**Absolute link**:
A link or image in a filed record whose target does not move with the wiki: a
`file:` URL, or a path that starts at a drive, a home folder or the file
system root.
_Avoid_: broken link (the target can exist on this machine), external link

**Wikilink**:
An Obsidian double-bracket link (`[[target]]`) or embed (`![[target]]`) in a
note or family template body. `note check` reports one whose target leads to
no file in the wiki root.

**Record check**:
Every rule about one record on its own: its folder, family, tags, headings,
title, summary, links and body. It is made of independent checks, each named
on its findings: base fields, heading rule, variant, note name, relationship,
seal, surface and wiki rules. A record's findings are every check's findings
together; no check removes another's requirement. The orphan check runs beside
them and is not a record check.

**Drift**:
A finding that an installed family template differs from the family table's
render.

**Planned change**:
One change that an accepted rename would make to a wiki. Planning it changes
nothing.
_Avoid_: migration step

**Duplicate group**:
Two or more records that share a record ID or a contact source, or a title or
alias within one family.

**Match**:
One record that a search found, with what it matched on.

**Answer**:
What a search for a record comes to: none, one or several.
_Avoid_: verdict, result (a command returns a command result)

**Section history**:
For each section of one record, when it was added, when it last changed, how
many times it changed and any earlier names, read from the record's history.

**Untouched**:
Said of a section that has not changed since it was added.

**Tool status**:
What the status command reports: that the command-line tool runs. It is not a
record's status.

<!-- BEGIN:agent-repo-template-glossary -->

## Template words

Bootstrap wrote these words, and the Template upgrade rewrites them; a check refuses a hand edit inside this Marked block. Write this repository's own words above it.

**ADR**:
A decision record: one hard-to-reverse design decision and its trade-offs.

<!-- END:agent-repo-template-glossary -->

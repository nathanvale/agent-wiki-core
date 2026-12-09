# Relationship capture and weekly check-in

Capture, next-time notes, open rows, suggestions, owner kinds, and weekly
check-in terms for the relationship capability.

## Language

### Capture and check-in

**Capture**:
Recording a new weekly log row directly from an owner note or check-in, outside
a full chapter drafting run. Capture appends rows to the weekly log through the
same log-row validation and seal rules as any other weekly log write. See also
Weekly log, Log row and Weekly check-in.
_Avoid_: quick note, jot, log entry

**Next-time note**:
A weekly log row of kind `next-time` left for the next meeting or conversation
with a person. A next-time note holds no event date (its event cell is `-`) and
stays an open row until closed by a `done` row or withdrawn by a `correction`
row. See also Open row, Event date and Log row.
_Avoid_: reminder, next-time task, `next_time`

**Open row**:
A weekly log row of an openable kind (`next-time`, `commitment`, `plan`,
`booking`, or `care`) that has not yet been closed by a `done` row or withdrawn
by a `correction` row. Open rows surface during a weekly check-in so the owner
can act on or close them. See also Openable kind, Next-time note and Weekly
check-in.
_Avoid_: open loop, open item, pending task

**Openable kind**:
One of the five core log kinds whose rows can stay open and be closed by a
`done` row: `next-time`, `commitment`, `plan`, `booking`, or `care`. See also
Open row and Log kind.
_Avoid_: closeable kind, task kind

**Suggestion**:
A weekly log row of kind `suggestion` proposing a future log row for owner
review. Its summary opens with `<proposed-kind>: ` naming a core log kind or an
archetype kind active on that record, and never names `suggestion`, `done`,
`correction`, `pattern-confirmed`, or `pattern-dismissed`. Accepting a
suggestion writes a new row of the proposed kind citing the suggestion row in
`refs`. See also Owner kind and Log row.
_Avoid_: draft row, candidate, proposal

**Owner kind**:
A core log kind that represents an owner judgement or state change (`conflict`,
`repair`, `care`, `correction`, `done`, `pattern-confirmed`, or
`pattern-dismissed`), marked `ownerKind: true` in the log kind registry. A row
that accepts a suggestion by citing it in `refs` with matching kind is also an
owner-kind row. See also Log kind and Suggestion.
_Avoid_: protected kind, human kind, approval kind, manual kind

**Weekly check-in**:
A recurring owner review of open rows, pending suggestions, and recent capture
activity across relationship records. See also Capture, Open row and Suggestion.
_Avoid_: weekly review, interview, check-in survey

### Capture log kinds

These four core log kinds extend the log kind registry for capture and weekly
check-in.

| Log kind | Meaning |
| --- | --- |
| `next-time` | A next-time note left for the next meeting, with no event date (`-`). |
| `done` | Owner closure of one or more earlier open rows for the same record, citing them in `refs`. |
| `care` | A care action, support need, or check-in commitment for the person. |
| `suggestion` | A proposed row for owner review whose summary opens with `<proposed-kind>: `. |

## Names in code

| Term | Folder or file | Symbols, routes and causes |
| --- | --- | --- |
| Next-time note | `src/relationship/weekly-log/rules.ts`, `src/relationship/weekly-log/kind-rules/rules.ts` | core log kind `next-time`; finding kind `next-time-dated` |
| Open row, Openable kind | `src/relationship/weekly-log/rules.ts`, `src/relationship/weekly-log/kind-rules/rules.ts`, `src/relationship/weekly-log/parse/fields/rules.ts` | `openableLogKinds`, core log kinds `done`, `care`; finding kind `done-refs` |
| Suggestion | `src/relationship/weekly-log/rules.ts`, `src/relationship/weekly-log/kind-rules/rules.ts`, `src/family/weekly-log-section-read.ts` | core log kind `suggestion`, `parseSuggestionKind`; finding kind `suggestion-kind` |
| Owner kind | `src/relationship/weekly-log/rules.ts`, `src/relationship/weekly-log/kind-rules/rules.ts`, `src/relationship/archetypes/log-kinds/rules.ts`, `src/commands/mount.ts` | field `ownerKind`, `isOwnerLogKind`, `isOwnerLogRow` (re-exported on `./commands`) |
| Capture, Weekly check-in | `src/relationship/weekly-log/kind-rules/rules.ts` | folder `kind-rules`, `kindRuleFindings` |

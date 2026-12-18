# Relationship links and privacy ceiling

The wiki highest level, cross-note links, link guard, locked storage, withheld
rows and claim addresses for the relationship capability.

## Language

### Privacy ceiling

**Wiki highest level**:
The strictest privacy level a wiki's relationship settings allow its notes and
weekly log to hold, defaulting to `high` and never exceeding the active note
surface's surface profile ceiling. Unlike the surface profile ceiling, which
states what a note surface can hold, wiki highest level states what this wiki
permits. See also Privacy level, Surface profile and Locked storage.
_Avoid_: max level, privacy cap, level ceiling

**Withheld row**:
A weekly log row whose privacy level exceeds the active reading or drafting
level, omitted from the view without revealing its text. See also Log row, Log
reference and Privacy level.
_Avoid_: hidden row, masked row, redacted row

### Links between records

**Cross-note link**:
An owner-approved reference from one record's chapter or log row to a note kept
elsewhere, such as a strictest note, written as an opaque link reference that
names nothing and never as the cited text. A notes app cannot show the cited
note through it. See also Link reference, Link guard and Released form.
_Avoid_: pointer (a shipped pointer is a skill), embed, transclusion, wikilink,
backlink; chapter reference (that stays in one record)

**Link reference**:
The opaque reference carried by a cross-note link that names nothing about the
cited note's title, archetype, date or existence and cannot be resolved by a
notes app. See also Cross-note link, Link guard and Unavailable placeholder.
_Avoid_: handle (an ingestion source's party name), pointer (a shipped pointer
is a skill), link id, wikilink, embed

**Released form**:
How much of a cited note an approved cross-note link lets the citing record
show: the link alone, the cited note to the owner, or a paraphrase in a claim.
See also Cross-note link, Link guard and Unavailable placeholder.
_Avoid_: share level, visibility, permission

**Link guard**:
The one way a cross-note link is checked. It answers with the link's released
form only when the cited note exists and the owner's approval stands; otherwise
it answers with the unavailable placeholder, which is the same in every case.
It never hands the cited text to the wiki core. See also Cross-note link,
Link guard purpose, Released form and Unavailable placeholder.
_Avoid_: proxy, resolver, gate; guard (unqualified: the consumer guard checks
an install)

**Link guard purpose**:
Why the wiki core is asking the link guard about a link reference: `audit`
during a draft audit or apply-time check, or `show` when showing a record's
evidence to the owner. See also Link guard and Link reference.

**Unavailable placeholder**:
The single fixed text rendered when the link guard cannot release a cited note.
It is byte-identical whether the cited note is private, erased, revoked or
missing, and is excluded from released forms. See also Link guard, Released form
and Link reference.
_Avoid_: placeholder, error text, redacted marker

**Locked storage**:
The place that holds strictest notes, outside every wiki that may not hold
them: for example a second wiki in its own repository whose working copy
everyday-wiki tools cannot open, encrypted before it reaches version control
and opened only on purpose. Such a wiki reaches it only through the link guard
and holds at most cross-note links to it. See also Wiki highest level and
Cross-note link.
_Avoid_: vault (Obsidian's); private vault, secure store, safe, holder; store (unqualified:
an item store holds pushed evidence)

**Claim address**:
The stable address of one claim within a record, naming its chapter key and
claim position so a reference can point to one claim without copying its text.
See also Claim and Chapter key.
_Avoid_: claim pointer, claim link, claim locator

## Names in code

| Term | Folder or file | Symbols, routes and causes |
| --- | --- | --- |
| Wiki highest level | `src/relationship/settings/rules.ts`, `src/relationship/privacy/rules.ts`, `src/relationship/privacy/check.ts`, `src/family/rules.ts`, `src/family/weekly-log-check.ts` | field `highestLevel` on `RelationshipSettings`; `defaultWikiHighestLevel`, `wikiHighestLevelOf`, `wikiHighestLevelFinding`, `notePrivacyRefusal`, `notePrivacyLevelForWiki`, `weeklyLogLevelFindings`; check `archetype` kind `level-above-wiki`; refusal `privacy-refused` |
| Withheld row | `src/relationship/privacy/rules.ts`, `src/relationship/weekly-log/plan/rules.ts`, `src/relationship/chapter-plan/prepare.ts`, `src/relationship/draft-audit/evidence/rules.ts`, `src/relationship/draft-audit/rules.ts` | `projectLogRowsByPrivacy`, `withheldRowSummaries`, types `PrivacyLogRowProjection`, `WithheldLogRow`, `WithheldRowSummary`; plan outputs `withheldRows`, `draftLevel`; check `draft-audit` kind `row-withheld` |
| Link reference | `src/relationship/link-guard/rules.ts`, `src/relationship/section/claim-evidence/rules.ts`, `src/relationship/section/provenance/rules.ts`, `src/relationship/section/provenance/fields/rules.ts`, `src/relationship/shape/rules.ts`, `src/relationship/weekly-log/parse/fields/rules.ts` | type `LinkReference`, `parseLinkReference`, `hasNoteLinkReference`, `isValidLinksProvenanceCount`, provenance field `links`; kinds `evidence-link-malformed`, `shape-link-wrapped` |
| Link guard, Link guard purpose, Released form | `src/relationship/link-guard/rules.ts`, `src/relationship/settings/rules.ts`, `src/relationship/draft-audit/links/rules.ts`, `src/relationship/weekly-log/plan/draft-audit/rules.ts`, `src/commands/mount.ts` | types `LinkGuard`, `LinkGuardRequest`, `LinkGuardAnswer`, `LinkGuardPurpose` on `./commands`; fields `linkGuard`, `linkGuardTimeoutMs` on `RelationshipSettings`; `checkLinkReferences`, `chapterLinkAuditFindings`; draft-audit kinds `link-unavailable`, `link-only-claim` |
| Unavailable placeholder | `src/relationship/link-guard/rules.ts`, `src/commands/mount.ts` | `unavailablePlaceholder` (`"(unavailable)"`) on `./commands`; `linkUnavailableText` |
| Locked storage | `src/ingestion/erasure/rules.ts` | locked-storage reminder line in `remainingErasureSteps` |
| Claim address | `src/relationship/evidence-show.ts`, `src/relationship/evidence-show/prepare.ts`, `src/relationship/evidence-show/reference/rules.ts`, `src/relationship/evidence-show/blocks/rules.ts`, `src/relationship/evidence-show/resolve/rules.ts`, `src/relationship/evidence-show/provenance/rules.ts`, `src/relationship/evidence-show/plain/rules.ts` | route `evidence show`, option `--reference`, type `ClaimAddress`, `evidenceShowFor`, `parseEvidenceShowReference` |

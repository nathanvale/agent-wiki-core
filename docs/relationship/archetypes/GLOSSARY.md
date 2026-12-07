# Relationship archetypes

Archetypes, standing facts, the weekly log and cross-note links for the
relationship capability.

## Language

### Archetypes

**Archetype**:
A named, data-only description of one way a record is kept, such as partner,
manager or trip planner: the archetype sections, brief cues, log kinds,
chapter questions, interview prompts, lens, front matter extras and privacy
level it adds, and how long its chapters usually run. A record of any family names one or more: a person, a
project or a trip.
_Avoid_: adapter (a contact adapter is the core's), plugin, profile type,
manifest, persona; template (unqualified)

**Composed archetype**:
What the archetypes one record names act as together: the union of what each
adds, in the order named, at the strictest privacy level and the shortest
chapter length among them. One
archetype never removes another's part, and two different meanings under one
name are refused.
_Avoid_: composed adapter, bundle, mixin, stack

**Archetype section**:
A part of the relationship section that one archetype adds, such as rituals
for a partner.
_Avoid_: lens section, profile section, custom section

**Chapter question**:
A question an archetype asks of every chapter window its records' chapters
read, beside the questions every chapter answers.
_Avoid_: snapshot question, lens question; prompt (an interview prompt is
for the owner)

**Interview prompt**:
A question an archetype offers the owner at a closing, to fill a gap or check
a stale fact.
_Avoid_: survey, check-in question; prompt (unqualified: a model's prompt is
in the flow table)

**Relational angle**:
One of the ways of reading a chapter's evidence that the wiki skill's
relationships page drafts with, such as rupture and repair. Say angle once the context is clear.
_Avoid_: framework, model, perspective; lens (a lens is an archetype's book source)

**Lens**:
An archetype's book source: a book, its author and an optional grounding line.
_Avoid_: angle (a relational angle is a way of reading evidence), framework, prompt

**Recalled ideas**:
The three one-line ideas a drafter states from a lens before applying it, shown
beside the draft chapter and kept in the chapter's block entry after closing.
_Avoid_: book notes, lens summary, takeaways

**Privacy level**:
How strictly the notes an archetype describes are kept: normal, high or
strictest, or the level of the record's other archetypes. Anything drawn from a
note keeps at least its level until the owner releases it. Code may say label.
_Avoid_: security label, confidentiality, sensitivity

### Facts and the weekly log

**Standing fact**:
One fact about a record's person that is kept as its own dated row and never
summarised away, such as a name, an animal, a health fact, an important date
or a stated preference. It carries an as-of date: when it was last confirmed.
_Avoid_: profile field, attribute, detail; fact (unqualified)

**Stale fact**:
A standing fact whose as-of date is older than the age limit for its kind of
fact. It is flagged to check until it is confirmed or replaced.
_Avoid_: drift (an installed family template's), outdated fact, expired fact

**Coming-up entry**:
One dated item about the record's person in the Coming up block: a plan,
booking, open commitment, scheduled item or birthday, generated from the
weekly log, scheduled sources and the person's contact. It stays in view until
it happens or is closed; an open commitment stays after its date.
_Avoid_: upcoming entry, upcoming item, reminder, to-do, event

**Weekly log**:
The owner's one append-only list of dated relationship events across every
record outside locked storage, one log row per event. A correction is a new
row, never an edit.
_Avoid_: journal (the kernel's), diary, activity log, timeline; log
(unqualified)

**Log row**:
One event in the weekly log, with its week, its log kind, the one record it
concerns and the privacy level it was written under. Code may say entry.
_Avoid_: event, item (an ingested item is pushed evidence)

**Log kind**:
A declared kind of log row, such as plan or repair. Every record shares the
relationship capability's kinds, an archetype adds its own, and one log kind
means the same under every archetype. Code may say kind.
_Avoid_: event type, category; item kind (an ingested item's)

**Fact-retention check**:
The check of a draft that every name, date and number in it, or in a
read-model line it removes, still has a home in a fact table of the section or
in the weekly log. A commitment is a log row, kept in view by the generated
coming-up entries, and is not checked here.
_Avoid_: retention check (retention also means how long evidence is kept),
fact check, recall check

### Links between records

**Cross-note link**:
An owner-approved reference from one record's chapter or log row to
a note kept elsewhere, such as a strictest note, written as an opaque link
reference that names nothing and never as the cited text. A notes app cannot
show the cited note through it.
_Avoid_: pointer (a shipped pointer is a skill), embed, transclusion,
wikilink, backlink; chapter reference (that stays in one record)

**Released form**:
How much of a cited note an approved cross-note link lets the citing record
show: the link alone, the cited note to the owner, or a paraphrase in a claim.
_Avoid_: share level, visibility, permission

**Link guard**:
The one way a cross-note link is checked. It answers with the link's released
form only when the cited note exists and the owner's approval stands; otherwise it
gives one answer that is the same in every case. It never hands the cited
text to the wiki core.
_Avoid_: proxy, resolver, gate; guard (unqualified: the consumer guard checks
an install)

**Locked storage**:
The place that holds strictest notes, outside every wiki that may not hold
them: for example a second wiki in its own repository, encrypted before it
reaches version control and opened only on purpose. Such a wiki reaches it
only through the link guard and holds at most cross-note links to it.
_Avoid_: vault, private vault, secure store, safe, holder; store (unqualified:
an item store holds pushed evidence)

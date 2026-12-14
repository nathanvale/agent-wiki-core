---
"agent-wiki-core": minor
---

Add the pure `note edit` planner (`planNoteEdit`, `parseNoteEditChanges`, `parseNoteFingerprint`, and their plain types) on `agent-wiki-core/notes`, widen `HeaderValue` for booleans and finite non-`-0` numbers across header serialization and note surfaces, extract `HeaderFieldWriter` for owner-confirmed header writes, and add an opt-in scalar round-trip check (`checkBooleanAndNumberScalars`) on `NoteSurfaceConformanceFixture`.

---
"agent-wiki-core": minor
---

Add the relationship capture and weekly check-in glossary (`docs/relationship/capture/GLOSSARY.md`), extend the weekly log core kind registry with `next-time`, `done`, `care`, and `suggestion`, add the `ownerKind` registry mark with `isOwnerLogKind` and `isOwnerLogRow` exported on `./commands`, and enforce `next-time-dated`, `done-refs`, and `suggestion-kind` row validation rules in `family check` and `weekly-log plan --draft`.

Core kind reservation and archetype migration: reserving `next-time`, `done`, `care`, and `suggestion` as core log kinds causes `kind-conflict` if an existing consumer `archetypes.json` declares a custom archetype kind with any of those four names. Migration: rename or remove any conflicting custom archetype kind in `archetypes.json` and update affected weekly log rows before adopting this core pin.

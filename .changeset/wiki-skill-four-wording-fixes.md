---
"agent-wiki-core": patch
---

Corrected four statements in the shipped wiki skill to match the CLI and repository files: clarified in `skills/wiki/references/notes-and-families.md` which base fields are required by default and switchable in `family-table.json` and when `base-tag-missing` is reported, replaced the nonexistent filing plan reference with `note file` and `--variant`, distinguished the `package.json` Bun version range from the exact `mise.toml` Bun pin in `skills/wiki/references/privacy-and-repair.md`, and updated `skills/wiki/SKILL.md` step 3 to require both `note check` and `family check` to pass with zero findings.

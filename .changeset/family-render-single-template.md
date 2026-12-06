---
"agent-wiki-core": minor
---

Add `--family`, `--variant` and `--title` options to `family render` so callers can print one filled family template in JSON or plain output, with `{{date}}` filled from an injected `family.clock` option on `WikiCoreOptions` (`FamilyOptions` exported from `./commands`), YAML-safe escaping for `--title`, and explicit refusals with repairs for unknown families, missing or disallowed variants, unknown variants, and `--title` on title-omitting families. Without the new options, `family render` output stays byte-equal.

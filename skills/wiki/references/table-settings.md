# Table settings and hard rules

A consumer wiki's `family-table.json` controls policy rules through table settings. Any key omitted from `family-table.json` takes the wiki core's default. Unknown keys or invalid values are refused when the table loads.

## Table settings

| Key | Accepted values | Default | Finding governed | How to turn the rule off |
| --- | --- | --- | --- | --- |
| `familyHeader` | `"required"`, `"from-folder"` | `"required"` | `family-missing` | Set `"from-folder"` so a declared family folder names the family |
| `undeclaredFolders` | `"finding"`, `"family-free"` | `"finding"` | `unknown-folder` | Set `"family-free"` to treat undeclared folders as family-free folders |
| `baseTag` | non-empty tag string, or `null` | `null` | `base-tag-missing` | Set `null` or omit the key (`family render` writes `tags: []` when `baseTag` is `null`) |
| `discoveryTags` | array of non-empty tag strings, or `null` | `null` | `unapproved-tag` | Set `null` or omit the key to allow any tag |
| `tagLimit` | integer `>= 0`, or `null` | `2` | `too-many-tags` | Set `null` to remove the limit |
| `summaryRequired` | `true`, `false` | `true` | `summary-missing` | Set `false` |
| `summaryMaxLength` | integer `>= 1`, or `null` | `200` | `summary-too-long` | Set `null` to remove the length limit |
| `createdRequired` | `true`, `false` | `true` | `created-missing` | Set `false` (still required on both notes of a `replaced_by` pair) |
| `noteNames` | `"title"`, `"dated-title"`, `"any"` | `"title"` | `name-mismatch` | Set `"any"` to skip title-based note-name matching; set `"dated-title"` to accept `<title-name>.md` and `<created>-<title-name>.md` |
| `uniqueNoteNames` | `true`, `false` | `true` | `shared-note-name` | Set `false` (still required for any `replaced_by` target) |

`noteNames` may also be set on an individual entry in `families`; a family's `noteNames` value wins over the table-level `noteNames` setting for notes in that family.

## Hard rules

Hard rules are always on in every consumer wiki and have no table setting. This table is copied from `docs/contributing.md` so the shipped wiki skill carries the hard rules for consumer wikis and their agents.

| Hard rule | Command that breaks without it |
| --- | --- |
| Notes live under `wiki/` and family templates under `templates/` | Every shared command (`note check`, `family check`, `family drift`, `family render`) locates notes and family templates by these folders; a wiki root may also hold code |
| No symbolic link, pipe, or device inside `wiki/` or `templates/` | `note check` and every shared command would act outside the wiki root, and a reader would hang on a pipe or device |
| Family, reserved, and family-free folders are flat: no note sits in a folder below their top (`note-in-subfolder`) | `note create` and `note file` place a note at its family folder plus its note name, `family check` reports any nested note (`note-in-subfolder`), and no route moves nested notes yet |
| A note with a `family` header field sits in its family folder, never directly under `wiki/` (`outside-family-folder`) | `family check` expects every note with `family` to sit in its declared family folder, and no route moves a filed note between folders yet |
| A note's `family` header field agrees with its family folder | `family check` cannot pick the family's required headings or validate the note's folder |
| A `replaced_by` target has a unique file name | `family check` (`shared-note-name`, `replaced-by-unresolved`) resolves `replaced_by` values by file name |
| `replaced_by` names an existing filed note that is not earlier, with `created` on both notes | `family check` (`replaced-by-unresolved`) cannot order the pair otherwise |
| The pinned core, lockfile, pointers, and kernel agree (consumer guard) | Consumer checks (`installFindings` / consumer guard) would run a different wiki core from the one the consumer's core pin names |
| Markdown that the pinned linter can parse | `note check` (the link check and section reader) cannot read unparseable Markdown |

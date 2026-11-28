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

Hard rules are always on in every consumer wiki and have no table setting. Each protects a command that breaks without it:

| Hard rule | Command it protects |
| --- | --- |
| Notes live under `wiki/` and family templates under `templates/` | Every shared command (`note check`, `family check`, `family drift`, `family render`) finds notes and family templates by these folders |
| No symbolic link, pipe, or device inside `wiki/` or `templates/` | `note check` and `note-name apply` would act outside the wiki root, and a reader would hang |
| Family, reserved, and family-free folders are flat: no note sits below their top (`note-in-subfolder`) | `note-name plan` and `note-name apply` compute every note's path as its family folder plus its note name |
| A note with `family` sits in its family folder, never directly under `wiki/` (`outside-family-folder`) | `note-name plan` moves any note with `family` into its family folder |
| A note's `family` agrees with its folder's | `family check` picks required headings from the family, and `note-name plan` picks the folder |
| A `replaced_by` target has a unique file name | `note-name apply` rewrites `replaced_by` values by file name |
| `replaced_by` names an existing filed note that is not earlier, with `created` on both notes | `family check` (`replaced-by-unresolved`) orders the pair by `created` |
| The pinned core, lockfile, pointers, and kernel agree (consumer guard) | Consumer guard ensures checks run the wiki core named by the consumer's core pin |
| Markdown that the pinned linter can parse | `note check` (the link check and section reader) requires parseable Markdown |

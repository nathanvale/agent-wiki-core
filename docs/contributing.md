# Contributing

## Versioning

A change to the base fields is a breaking change when a filed note that passed
at the old core pin fails at the new one, or when a base field means something
new. Examples:

- adding a new required base field
- renaming a base field
- narrowing the accepted value of a base field
- removing an understood base field

Every breaking change to the base fields needs a major changeset and a
consumer trial recorded in the pull request before the new core pin is
offered.

Adding an understood optional base field, or loosening a rule so previously
failing notes now pass, is a minor change.

## Hard rules

Every rule the wiki core enforces in every wiki is a hard rule: a consumer wiki
cannot turn it off because one of the core's commands breaks without it. Any
other rule belongs behind a table setting in `family-table.json`. Before
relaxing a hard rule, verify the command listed beside it. This table is the
source of truth; `skills/wiki/references/table-settings.md` carries a matching
copy because the wiki skill ships to consumer wikis without this guide.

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

`family drift` (comparing installed family templates against `family render`) is
not a hard rule: it is an opt-in check for wikis that keep rendered family
templates, and no other command breaks without it.

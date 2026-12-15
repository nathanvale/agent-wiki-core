# Obsidian and saved views

## Obsidian words

Use the wiki core's terms in commands, code, and docs; map Obsidian's UI labels back to them:

- **Vault** in Obsidian is the **wiki root**.
- **Properties** in Obsidian are **header fields**.
- **Bases** in Obsidian are **saved views** ("base" unqualified is avoided because the base tag is something else).

## Obsidian setup

- Copy the four settings files from `examples/obsidian/` into `.obsidian/` and commit them: `app.json`, `core-plugins.json`, `templates.json`, and `types.json`.
- Ignore Obsidian's local workspace and appearance files in `.gitignore`: `workspace.json`, `workspaces.json`, `workspace-mobile.json`, `graph.json`, `bookmarks.json`, and `appearance.json`.
- Open the wiki root as the vault.
- Exclude code folders from Obsidian through `userIgnoreFilters` in `app.json` (`node_modules/`, `src/`, `tests/`, `scripts/`, `config/`, `coverage/`, `dist/`).

## Header fields in Obsidian's Properties editor

- Header fields as Obsidian's Properties editor writes them (YAML block lists and unquoted `YYYY-MM-DD` dates) pass every check.
- Links inside header fields are not checked, so place subject links in the note body.

## Relative Markdown links

- Keep relative Markdown links on (`useMarkdownLinks: true`, `newLinkFormat: "relative"`) and wikilinks off.
- This is a tool limit, not taste: the rename tool and link check see only Markdown links, so a wiki choosing wikilinks gives up safe renames.

## Moving or renaming notes

- No route renames or moves a filed note yet; `note file` only files an unfiled note.
- Obsidian's drag-to-move leaves the moved note's own relative links stale, so run `note check` after any move in Obsidian.

## Family templates in Obsidian

- `family render --wiki <root>` is read-only: it prints each rendered family template (one per variant) in `data.familyTemplates` from `family-table.json`. The wiki writes them into `templates/`, and `family drift --wiki <root>` reports any difference.
- `templates.json` points Obsidian's Templates core plugin at `templates`, so Obsidian's template picker shows each family template once written.

## Saved views

- Copy the shipped saved views from `examples/saved-views/` into `saved-views/` at the wiki root (outside `wiki/` so the wiki folder list stays unchanged) and edit their folder filter to match the wiki's copy.
- Show a per-subject saved view inside a subject note with a fenced `base` code block rather than a wikilink embed.

## Large families

- Families that grow to about 1,000 notes (such as a year of meetings) stay flat in one family folder.
- People browse large families with saved views (Obsidian Bases): a **By month** view on the family and an **About this note** view on each subject note.
- Agents narrow large folders using dated note names with `ls` and `rg`.
- GitHub's file browser lists only the first 1,000 files of a folder, so rely on saved views, `ls`, and `rg` rather than GitHub's folder view.

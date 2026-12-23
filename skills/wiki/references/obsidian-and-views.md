# Obsidian and saved views

## Obsidian words

Use the wiki core's terms in commands, code, and docs; map Obsidian's UI labels back to them:

- **Vault** in Obsidian is the **wiki root**.
- **Properties** in Obsidian are **header fields**.
- **Bases** in Obsidian are **saved views** ("base" unqualified is avoided because the base tag is something else).

## Obsidian setup

- Use Obsidian 1.15.0 or later (1.15.0 fixes double-quoted filters saving broken, and kanban views need 1.14).
- Copy the settings files and CSS snippet from `examples/obsidian/` into `.obsidian/` and commit them: `app.json`, `appearance.json`, `core-plugins.json`, `templates.json`, `types.json`, and `snippets/hide-non-wiki-folders.css`. Because `appearance.json` is tracked in git so the snippet is enabled at first open, a theme or font change made in Obsidian now shows as a change in the wiki (commit or revert it).
- Ignore Obsidian's local workspace files in `.gitignore`: `workspace.json`, `workspaces.json`, `workspace-mobile.json`, `graph.json`, and `bookmarks.json`.
- Open the wiki root as the vault.
- Exclude code folders at the wiki root from Obsidian through `userIgnoreFilters` in `app.json`; the CSS snippet `snippets/hide-non-wiki-folders.css` mirrors that list to hide those folders from Obsidian's file list while keeping nested note folders such as `wiki/src` visible.

## Header fields in Obsidian's Properties editor

- Header fields as Obsidian's Properties editor writes them (YAML block lists and unquoted `YYYY-MM-DD` dates) pass every check.
- Links inside header fields are not checked, so place subject links in the note body.

## Relative Markdown links

- Keep relative Markdown links on (`useMarkdownLinks: true`, `newLinkFormat: "relative"`) and wikilinks off.
- This is a tool limit, not taste: the rename tool and link check see only Markdown links, so a wiki choosing wikilinks gives up safe renames.
- `note check` also reports any body wikilink or embed whose target leads to no file in the wiki root. Path targets match case-insensitively at a folder boundary anywhere in the wiki root, and `./` or `../` targets resolve against the note's own folder without leaving the wiki root.

## Moving or renaming notes

- No route renames or moves a filed note yet; `note file` only files an unfiled note.
- Obsidian's drag-to-move leaves the moved note's own relative links stale, so run `note check` after any move in Obsidian.

## Family templates in Obsidian

- `family render --wiki <root>` is read-only: it prints each rendered family template (one per variant) in `data.familyTemplates` from `family-table.json`. The wiki writes them into `templates/`, and `family drift --wiki <root>` reports any difference.
- `templates.json` points Obsidian's Templates core plugin at `templates`, so Obsidian's template picker shows each family template once written.

## Saved views

- Copy the shipped saved views from `examples/saved-views/` into `saved-views/` at the wiki root (outside `wiki/` so the wiki folder list stays unchanged) and edit their folder filter to match the wiki's copy.
- Show a per-subject saved view inside a subject note with a fenced `base` code block rather than a wikilink embed.
- Create records through family templates, not through a saved view's **New** button or a kanban column's plus button.
- On a view with no equality filter (captured on `research.base`'s **Recorded this week**, Obsidian 1.15.1), a saved view's **New** button writes `Untitled.md` in the folder from the view's folder filter rather than the new-note folder setting (`newFileFolderPath`), with one empty key per note column of that view in column order (`summary:` and `created:` on **Recorded this week**) and nothing else: no `family`, `variant`, base tag, `title`, or body, and without a `created` value. A view whose filter sets a field to one value (such as `note.variant == "holiday"`) also writes that value first (seen through Obsidian's `base:create`).
- A kanban column's plus button is not a way to create records either: it writes `Untitled.md` in the view's folder with one empty key per note field among the card fields, in order (a formula field gets none), then the grouped field set to the column's value (`summary:`, `updated:`, `status: archived` on the shipped projects board), and nothing else: no `family`, base tag, `title`, or body, and without a `created` value.
- To repair a note created from a saved view's **New** button or a kanban column's plus button, run `family check` to list the findings (`family-missing`, `base-tag-missing`, `created-missing`, `summary-missing`, `variant-missing` where the family declares variants, and `required-section-empty`). Because no route sets `family` or `variant` on a filed note or removes a note, an agent reports the note to the wiki's owner as a note it cannot repair and does not edit or remove it. The wiki's owner either fills the family's base fields and required sections by hand in Obsidian (renaming the file to its note name if they add a title) or deletes the note and records it again with `note create`.
- Dragging a card to another column in a kanban view is an allowed way to edit a record's grouped header value. A drag changes the grouped header value only (Obsidian may rewrite the header's quoting); `updated` does not change, and `family check` stays clean.
- Group a kanban view only by a header field whose change is a normal edit, and never group a kanban view by `file.folder`, so dragging a card never moves a file outside the note-name rules.
- Run `family check` and `note check` after creating or moving notes in Obsidian.

## Large families

- Families that grow to about 1,000 notes (such as a year of meetings) stay flat in one family folder.
- People browse large families with saved views (Obsidian Bases): a **By month** view on the family and an **About this note** view on each subject note.
- Agents narrow large folders using dated note names with `ls` and `rg`.
- GitHub's file browser lists only the first 1,000 files of a folder, so rely on saved views, `ls`, and `rg` rather than GitHub's folder view.

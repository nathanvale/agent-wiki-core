---
status: accepted
---

# Relative Markdown links only

Recorded from [spec #23](https://github.com/nathanvale/agent-wiki-core/issues/23).

Links between notes in a consumer wiki are relative Markdown links; wikilinks
and root-relative links are not used. This is a tool limit, not taste: the
rename tool (`note-name`) and the link check (`note check`) see only Markdown
links, and GitHub and agents cannot follow wikilinks.

Obsidian's drag-to-move leaves a moved note's own outgoing relative links stale
(an open Obsidian bug since 2020), even with `useMarkdownLinks: true`,
`newLinkFormat: "relative"`, and `alwaysUpdateLinks: true`. Moves therefore go
through `note-name plan` and `note-name apply`, or `note check` runs after any
move in Obsidian to catch stale links.

## Considered options

- **Wikilinks (`[[Note]]`).** Obsidian resolves and updates wikilinks on its
  own, including across drag-to-move. Rejected because `note-name` and
  `note check` do not parse or rewrite wikilinks, and GitHub and agents cannot
  follow them; a wiki that chooses wikilinks gives up safe renames and link
  checking.
- **Root-relative Markdown links (`/wiki/...`).** Rejected because links depend
  on the wiki sitting at a fixed mount point rather than resolving relative to
  the note's own file path on disk, in GitHub, and in Obsidian.

## Consequences

- `examples/obsidian/app.json` ships `useMarkdownLinks: true`,
  `newLinkFormat: "relative"`, and `alwaysUpdateLinks: true` so Obsidian writes
  relative Markdown links and rewrites incoming links on rename.
- `note check` checks relative Markdown links in note bodies and catches stale
  links left behind after a drag-to-move in Obsidian.
- `note check` also reports a wikilink that leads to no note.
- `skills/wiki/references/obsidian-and-views.md` documents the tool limit and
  the Obsidian move gap so agents and owners route moves through `note-name` or
  run `note check` afterward.

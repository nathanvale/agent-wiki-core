---
name: maintain-agent-wiki-core
description: Maintain the public wiki core. Use before pushing a branch or opening a pull request here (public boundary), when exposing a subpath to consumer wikis, moving the kernel Pin, changing the shipped pointer or anything under skills/, when the File size gate refuses GLOSSARY.md, or after a new Obsidian version.
---

# Maintaining the wiki core

Project-only skill: it sits in `.agents/skills/` and is linked from `.claude/skills/`, outside `skills/`, so consumer wikis never install it.

## Public boundary before every push

`tests/shipped-content.test.ts` refuses personal emails, home paths and commit author names only in shipped files, changesets and `.github/`. A public repository cannot hold a list of private names, so that search is yours.

Search the branch diff (`git diff origin/main...HEAD`), its commit messages and the pull request text for private repository names, consumer wiki names, personal names, home-directory paths, employer names and credentials.

Done when zero private matches remain outside dependency URLs.

## Package subpaths

Fallow and `tests/public-surface.test.ts` hold them: expose a file only through a `package.json` `exports` entry, and the gates refuse the rest.

## Shipped pointer and `skills/`

`scripts/check-gated-paths.ts` demands a changeset for a change under `skills/`. Consumer wikis install that folder, so its changeset names a version level, never `--empty`.

## Kernel Pin

Move `package.json`'s `agent-cli-kernel` Pin only to the Pin consumer wikis use. A different Pin installs a nested kernel in each consumer wiki, and consumer guard refuses it there, where this repository's checks cannot see it.

## Glossary over the File size gate

The File size gate holds the glossary token count. When it refuses `GLOSSARY.md`, move entries word for word into a context glossary that `GLOSSARY-MAP.md` links. Keep every definition whole.

## Obsidian version refresh

Run after each new Obsidian version to keep `examples/obsidian/` in Obsidian's written bytes:

1. Build the fixture wiki (`bun tests/support/obsidian-wiki.ts <folder>`) and open `<folder>` as a vault in Obsidian.
2. Run the local Obsidian test (`OBSIDIAN_VAULT_ID=<vault> OBSIDIAN_FIXTURE_FOLDER=<folder> bun run check:obsidian`).
3. When `git status` lists `core-plugins.json` or `appearance.json`, copy Obsidian's written bytes into `examples/obsidian/` and update its test oracle (`core-plugins.json`: `expectedCorePluginsOracle` in `tests/support/example-oracles.ts`; `appearance.json`: `expectedAppearanceSettingsOracle` in `tests/support/obsidian-snippets.ts`), with a changeset.
   - For any other file `git status` lists, report it to the owner; do not copy it.
4. Run the click-through check once per Obsidian version:
   - **Projects board** shows seed, active and archived columns.
   - Dragging a card to another column changes the grouped `status` value only (Obsidian may rewrite the header's quoting); `updated` does not change, `family check` reports 0 findings, and `projects.base` is unchanged.
   - **By variant** shows groups in `groupOrder` order and collapses without a file change.
   - Notes made by a saved view's **New** button and a column's plus button match the "Saved views" section in `skills/wiki/references/obsidian-and-views.md`.
   - Restore the fixture before the next checks (`git -C <folder> checkout -- .` and `git -C <folder> clean -n`, then delete each listed `Untitled.md` by name), or rebuild it with step 1.
   - The file list hides the root `src/` folder and shows `wiki/`.
   - Appearance settings list `hide-non-wiki-folders` as on, and turning it off and on again leaves `git status` empty (`obsidian vault=<vault> snippets:enabled` reads the state; `snippet:disable name=hide-non-wiki-folders` and `snippet:enable name=hide-non-wiki-folders` toggle it).

---
name: maintain-agent-wiki-core
description: Maintain the public wiki core. Use before pushing a branch or opening a pull request here (public boundary), when moving the kernel Pin, or when the File size gate refuses GLOSSARY.md.
---

# Maintaining the wiki core

Project-only skill: it lives in `.agents/skills/`, outside `skills/`, so consumer wikis never install it.

## Public boundary before every push

`tests/shipped-content.test.ts` refuses personal emails, home paths and commit author names in shipped files, changesets and `.github/`. A public repository cannot hold a list of private names, so that search is yours.

Search the branch diff (`git diff origin/main...HEAD`), its commit messages and the pull request text for private repository names, consumer wiki names, employer names and credentials.

Done when zero private matches remain outside dependency URLs.

## Kernel Pin

Move `package.json`'s `agent-cli-kernel` Pin only to the Pin consumer wikis use. A different Pin installs a nested kernel in each consumer wiki, and consumer guard refuses it there, where this repository's checks cannot see it.

## Glossary over the File size gate

When the File size gate refuses `GLOSSARY.md`, move entries word for word into a context glossary that `GLOSSARY-MAP.md` links. Keep every definition whole.

# Domain docs

Repository-specific rules:

- **Names in code**: [GLOSSARY-MAP.md](../../GLOSSARY-MAP.md) has a "Names in code" section for files, folders and symbols, and [GLOSSARY.md](../../GLOSSARY.md) wins where glossaries overlap.
- **Decisions**: decision records are in [docs/adr/](../adr/). Example conflict wording: _Contradicts ADR 0002 (the wiki core is mechanism, not policy), because..._
- **New words**: [AGENTS.md](../../AGENTS.md), Words, says where a new domain word lands.

<!-- BEGIN:agent-repo-template-domain-docs -->

Bootstrap wrote this block, and the Template upgrade rewrites it; a check refuses a hand edit inside it. Write this repository's own lines above or below it.

Read the repository's words and decisions before exploring the code, so your names and proposals match them.

- **Words**: start at [GLOSSARY-MAP.md](../../GLOSSARY-MAP.md). It names the glossary that owns each word. [GLOSSARY.md](../../GLOSSARY.md) owns this repository's own words. Read every glossary the map lists for your topic.
- **Decisions**: `docs/adr/`, when it exists, holds the decision records, one file each. Read each record that touches the area you will change.
- **Conflict**: when your change contradicts a decision record, name the record and your reason, for example: _Contradicts ADR 0001 (its title), because..._
- **Gap**: a concept with no glossary word is invented language or a real gap. Run `domain-modeling` to record it.

<!-- END:agent-repo-template-domain-docs -->

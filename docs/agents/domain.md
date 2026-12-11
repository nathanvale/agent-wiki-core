# Domain docs

How the engineering skills read this repository's words and decisions before they explore the code.

## Before exploring, read these

- **[GLOSSARY-MAP.md](../../GLOSSARY-MAP.md)**: names the glossary that owns each word. Read every context glossary it lists that touches your topic (for example [docs/ingestion/GLOSSARY.md](../ingestion/GLOSSARY.md) or [docs/relationship/GLOSSARY.md](../relationship/GLOSSARY.md)).
- **[GLOSSARY.md](../../GLOSSARY.md)**: the repository's own words. Where another glossary shows one of them, this file is right.
- **"Names in code" in GLOSSARY-MAP.md**: how a glossary word is spelled in a file, folder or symbol.
- **[docs/adr/](../adr/)**: read each decision record that touches the area you are about to change.

## Layout

Multi-context: one root glossary, one glossary per capability, and one decision folder.

```text
/
├── GLOSSARY.md
├── GLOSSARY-MAP.md
├── docs/adr/
├── docs/contacts/GLOSSARY.md
├── docs/ingestion/GLOSSARY.md
├── docs/item-store/GLOSSARY.md
└── docs/relationship/GLOSSARY.md   (and its archetypes, links, capture and generated-blocks glossaries)
```

## Use the glossary's words

- Name a concept in an issue title, a ticket, a test title or a symbol with its glossary word. Never use a word the glossary lists under _Avoid_.
- A GitHub issue is a tracker item, not a **Finding** (the glossary's word for what a check reports). Use "issue" only for the GitHub item.
- A concept with no glossary word means you are inventing language or have found a gap. A new domain word goes into its owning glossary in the same pull request that first uses it (run `domain-modeling`).
- `bun run check:names` enforces names in files, folders and symbols.

## Flag decision conflicts

When your output contradicts a decision record, say so instead of overriding it:

> _Contradicts ADR 0002 (the wiki core is mechanism, not policy), but worth reopening because..._

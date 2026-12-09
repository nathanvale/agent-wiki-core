---
"agent-wiki-core": minor
---

Add the read-only `evidence show` inspect command (`--wiki`, `--record`, optional `--reference`) mounted when both `ingestion` and `relationship` capabilities are enabled, supporting whole-note reads (with structured provenance, `draftLevel`, `sealMatches`, `writtenDay`, resolved claims, and `unrecorded` blocks without creating or mutating the item store), single-chapter reads (`yyyy-mm`), claim address resolution (`claim <yyyy-mm> <n>` and `brief <n>`), and single evidence entry resolution (locators with reflection-only text, chapter references, privacy-projected log rows, and `LinkGuard` `purpose: "show"` checks with byte-identical `unavailablePlaceholder`), document the chat-only evidence rule in `skills/wiki/references/relationships.md`, and update `docs/relationship/links/GLOSSARY.md`.

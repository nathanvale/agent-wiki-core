---
"agent-wiki-core": patch
---

Applied template revision 630fcce from d16f35a (prose vocabulary check, ADR glossary block, refusal docs links, strict UTF-8 decoding rules, no-swallowed-catch rules, and Fallow allowance owner), aligned wiki skill reference wording with the glossary, and hardened UTF-8 decoding and catch handling.

Applied template revision 8131983 from 630fcce (`refusalFiles` setting and earlier main test-count fallback), and moved all `src` refusal messages onto one `src/shared/refusal-line.ts` helper with their text unchanged.

Applied template revision 48ac3f0 from 8131983: the prose check skips template Markdown this repository has not edited, the names check accepts file names a template lint rule requires, and the template-owned paths and test-count checks refuse the cases they used to miss.

Tests removed: tests/fixture-process.test.ts 3: truncated path in fixtureProcessRunOf is unreachable after adopting scripts/process-runner.ts

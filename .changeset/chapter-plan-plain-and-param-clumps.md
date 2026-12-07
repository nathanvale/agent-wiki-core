---
"agent-wiki-core": patch
---

Split `chapterPlanPlainLines` out of `src/relationship/chapter-plan/rules.ts` into `src/relationship/chapter-plan/plain/rules.ts`, collapse 6-to-8 positional parameter clumps onto single readonly named options objects across `note-section`, `note-surface`, `chapter-apply`, and `family` without changing `public-surface.json`, wrap remaining unprotected SQLite test handles in `finally`, move `state report` category coverage onto the real CLI seam, and lock four shrink-only AST gates (`sqlite-finally-close`, `positional-param-clumps`, `no-proxy-plain-tests`, and `test-body-claims`).

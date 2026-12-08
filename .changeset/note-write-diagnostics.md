---
"agent-wiki-core": patch
---

Enable `capabilities: { diagnostics: true }` on `note create` and `note file` and record structured, privacy-safe diagnostic events on completed, refused, unconfirmed, and failed outcomes without logging note titles, bodies, or paths. Plain-output runs of `note create` and `note file` now print the kernel's `Diagnostics: <file>.jsonl` line and write a diagnostics file under `$XDG_STATE_HOME`.

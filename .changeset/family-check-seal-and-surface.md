---
"agent-wiki-core": minor
---

Make `family check` async, extend `Check` on `./family` with `"seal"` and `"surface"`, run the `seal` and `surface` checks across mounted note surfaces and item-store block entries (refusing with exit 3 on unusable identity files, stores or state folders), and clear stale adapter-key ownership when committing a rewritten block entry.

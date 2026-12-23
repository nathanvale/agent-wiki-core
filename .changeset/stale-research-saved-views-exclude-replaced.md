---
"agent-wiki-core": patch
---

Exclude replaced research (`!file.hasProperty("replaced_by")`) from the "Holiday research older than 30 days" and "Product research older than a year" views in `examples/saved-views/research.base`, and add replaced fixture notes plus hosted and oracle tests covering both views. A consumer wiki that copied `research.base` needs the same two lines in those two views.

Tests removed: tests/obsidian-examples.test.ts 5: moved 7 shipped Obsidian settings tests unchanged to tests/obsidian-settings.test.ts so the file fits the 500-line health limit, and added 2 tests for the replaced-research filter.

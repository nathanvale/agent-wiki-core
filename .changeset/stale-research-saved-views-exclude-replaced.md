---
"agent-wiki-core": patch
---

Exclude replaced research (`!file.hasProperty("replaced_by")`) from the "Holiday research older than 30 days" and "Product research older than a year" views in `examples/saved-views/research.base`, and add replaced fixture notes plus hosted and oracle tests covering both views. A consumer wiki that copied `research.base` needs the same two lines in those two views.

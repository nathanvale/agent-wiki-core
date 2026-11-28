---
"agent-wiki-core": patch
---

Restore parity in the moved note-name check: emit one `shared-note-name` finding per colliding group on the first sorted path naming every colliding path, turn apostrophes into hyphens in `noteNameFromTitle` instead of stripping them, and render Markdown in `firstHeading` so headings inside multi-line HTML comments and inert blocks are skipped.

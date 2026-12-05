---
"agent-wiki-core": patch
---

Route wiki note writes, moves, removals, and consumer guard reads through a single rooted durable writer that fsyncs temporary files before rename and parent folders after rename, refusing symbolic links with cause and repair.

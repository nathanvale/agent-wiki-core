---
"agent-wiki-core": patch
---

A section publish without a written time reads `ingestion.clock`, and a throwing or invalid clock is refused before any write with a `SurfaceFault` naming `ingestion.clock`.

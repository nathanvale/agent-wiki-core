---
"agent-wiki-core": patch
---

Read the section publish written_at timestamp from ingestion.clock through readClock when writtenAt is omitted, keep an explicit writtenAt ahead of the clock, and refuse an invalid or throwing ingestion.clock with a SurfaceFault naming ingestion.clock before writing.

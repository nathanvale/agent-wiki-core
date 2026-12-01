---
"agent-wiki-core": minor
---

Resolve records through the mounted note surface's `list` in `ingestion-batch push`, move the filed-note rule into the Obsidian adapter, pass enabled families to `SurfaceMount.families` when `ingestion` is on (and every family otherwise), skip section reads when `ingestion` is off, and mount `obsidianNoteSurface` as the default surface in `wikiCoreFor` and `sectionAccessFor`.

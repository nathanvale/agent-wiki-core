---
"agent-wiki-core": patch
---

The Obsidian note surface and the item store no longer carry hooks that only tests call (#421). `createObsidianNoteSurface(mount, seam)` now takes an `ObsidianSurfaceSeam`: `fileSeam` is the volatile file seam (temp file sync, rename, folder sync) and `readRecords` is the wiki walk, both defaulting to the production operations. Removed: the `shouldFailAt`, `beforeRename` and `onWikiWalk` hooks, the `ObsidianSurfaceHooks` type, the `obsidianWriteFaultPoints` list and `ObsidianWriteStage` type, and `upgradeItemStore`, which had no caller in `src/`. `StoreUpgradeStep` is no longer exported. None of these were in the package's `exports` map. Store upgrades still run inside the commit of every write that opens an older store.

---
"agent-wiki-core": minor
---

Add `note edit plan` and `note edit apply` CLI commands mounted under `noteWriteCommandsFor` for both `state`-only and `ingestion` mounts, generalize the bounded UTF-8 file reader in `src/shared/bounded-file.ts` for `--edit-file` (`noteEditFileLimitBytes`), add `DOMAIN_NOTE_EDIT_*` causes, `noteEditFileSeam` on `WikiCoreOptions`, crash-recovery support, and `.note.edit.apply` guidance in `state report` (#450, #461).

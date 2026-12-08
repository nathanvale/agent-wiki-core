---
"agent-wiki-core": minor
---

Export `noteNameByteLimit` (214 UTF-8 bytes, POSIX 255-byte `NAME_MAX` minus 41 bytes of atomic staging overhead), `checkNoteNameBytes`, and `NoteNameBytesOutcome` on `./note-name`, and enforce the safe note file name byte limit pre-transaction in `note create` and `note file` so oversized titles refuse cleanly with `DOMAIN_PRECONDITION_UNMET`, a `Repair:` message, zero temporary files, and zero unfinished cases in `state report`.

---
status: accepted
---

# Erasure raises the store epoch and keeps no mark of whom it erased

Recorded from [spec G](https://github.com/nathanvale/agent-wiki-core/issues/107) of the ingestion and relationship series.

The item store keeps everything, and erasure is the one exception. An erasure
removes every trace of one record ID from this machine's item store, including
party-keyed items the people list resolves to it, and raises the store epoch by
one. Every batch states the store epoch it was made under (omitting `storeEpoch`
states epoch 0), and a batch from any other epoch is refused. The store keeps no
record ID, hash or other mark of whom it erased: its own record of the erasure holds only random request and
operation IDs, the store format version, the epoch and a phase. An epoch floor
kept beside the store recognises a copy restored from before an erasure, and
every command refuses it.

## Considered options

- **A per-record mark that refuses later pushes for the erased record.** The
  first accepted answer. Rejected because the mark itself records whom the
  owner chose to forget, and a hash of a record ID is easy to guess.
- **No mark and no epoch.** Rejected because the next push from a connector
  whose people list still links the record brings every item back, silently.
- **Encrypt each record's items under its own key and destroy the key.**
  Rejected because party-keyed items are not stored by record, and a key per
  record is more to keep safe than the store it protects.
- **Keep everything.** Rejected because the owner must be able to forget.

## Consequences

- After any erasure, every batch made before it is refused, for every record,
  not only the erased one. Connectors re-export from their sources after the
  owner updates the people list.
- A connector that never states a store epoch works until the first erasure.
- The promise covers the store file and its journal on this machine. It does
  not reach backups, other machines, the people list, a connector's kept
  batches or forensic recovery, and the reply says so.
- Erasure never edits a note. Approved chapters stay in the note as
  written, but their block entries, with every evidence list and the kept
  text, are removed with the record. The note's blocks then read as kept by
  hand, and the owner removes the relationship section by hand if wanted.

---
status: accepted
---

# The push receipt alone records that a push took effect

Recorded from [spec B](https://github.com/nathanvale/agent-wiki-core/issues/102) of the ingestion and relationship series.

Each push writes exactly one push receipt in the item store, in the same
SQLite transaction as the push's item revisions and coverage claims, keyed by the
kernel's operation ID. The item store shares no transaction with the kernel's
journal. A push took effect exactly when its receipt exists: the effect's
read-back reads only the receipt, and the reply is built inside the same
transaction.

## Considered options

- **The kernel's journal as the record.** It already tracks every changing
  command. Rejected because the journal and the item store are separate files
  with no shared transaction, so a stop between the two commits leaves them
  disagreeing about whether the push happened.
- **Infer the push from the rows it added.** Rejected because an identical
  re-send adds no item revision and no coverage claim, so a confirmed push would
  look like no push.

## Consequences

- An interrupted push leaves either no rows and no receipt, or both. The next
  push closes the kernel's unfinished case without reading the store, then runs
  as an ordinary push.
- An identical re-send still writes a receipt and ends completed, with every
  item unchanged.
- An erasure clears each receipt's batch fingerprint and counts but keeps the
  receipt, so every confirmed push keeps its record. A cleared receipt can no
  longer reproduce its reply.

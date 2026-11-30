---
status: accepted
---

# Identity is resolved when read, through party keys and the people list

Recorded from [spec H](https://github.com/nathanvale/agent-wiki-core/issues/108) of the ingestion and relationship series.

A handle never reaches a batch or the item store. Each ingested item names one
item subject: either a record ID, when the connector knows whose item it is, or
a party key, a keyed hash of the handle. A batch item that names both is
refused. The core resolves a party key to a record only when it reads, through
the consumer's people list, whose dated links tie each party key to at most one
record at a time. The consumer reads the secret for the keyed hash and passes
it in; the core never stores it.

## Considered options

- **Resolve when pushed.** The connector turns each handle into a record ID
  and the store keeps record IDs. Simpler to read. Rejected because a wrong
  match or a recycled phone number is then written into stored items, and
  fixing it means rewriting or re-pushing evidence.
- **Store both the record and the party.** Rejected because the stored match
  is exactly what resolving when read removes; after a people list fix the two
  would disagree.
- **Store plain handles.** Rejected because a copied store file would then
  reveal phone numbers and email addresses.
- **Match by name, content or likeness.** Rejected: resolution is exact party
  key equality only.

## Consequences

- Fixing a wrong match is one people list change and no store write. The next
  chapter plan prints a different evidence basis.
- A recycled number maps to different records over time through dated links.
  A party-keyed item with no link waits in the store.
- Every connector and every machine must use the same secret, or party keys
  stop matching. Changing the secret changes every party key.
- The keyed hash protects a copied store file. It does not separate one
  program of the same user from another.

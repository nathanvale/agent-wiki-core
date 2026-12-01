---
status: accepted
---

# The batch contract is closed, and a field joins with its storage

Recorded from [spec A](https://github.com/nathanvale/agent-wiki-core/issues/101) of the ingestion and relationship series.

The batch contract is a closed content model. Every object in a batch refuses a
field the contract does not name (`unknown-key`), and a refused batch stores
nothing. A field joins the contract only in the pull request of the spec that
stores it, and each one raises the contract addition by one as a minor change;
a new contract version is a major change. The core moves first: a consumer
moves its core pin before its connector sends a new field. Contract version 1
freezes at the first core pin a real connector relies on.

## Considered options

- **An open contract that ignores unknown fields.** Common in ingestion
  protocols, and kinder to a connector that runs ahead of its core. Rejected
  because a field the push accepts and ignores is lost without a word. A
  retraction sent to a core that ignored it would leave the item eligible, and
  the owner would never learn why.
- **Optional fields declared ahead of their storage.** Lets the schema settle
  early. Rejected for the same reason: until the storing spec lands, the push
  would accept the field and keep nothing.

## Consequences

- An older core answers a newer field with `unknown-key`. A connector never
  retries by removing the field the core refused.
- Addition 0 is the first version 1 contract. The item store keeps every one
  of its fields from its first push, the refers-to span included.
- Each later field (the unfiled list, parties and an item's party, retractions,
  the store epoch) lands with the spec that stores it and raises the contract
  addition.
- From the freeze, the recorded fixture list binds: no change may make a batch
  that was valid invalid.

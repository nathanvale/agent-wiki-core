# Ingestion batch examples

Copy these files into a connector and own your copies. Every name and value
here is fictional.

- `batch-v1.schema.json` is the JSON Schema (draft 2020-12) of a contract
  version 1 batch. `bun run regenerate` writes it from the core's batch
  contract; never edit it by hand. Its `$id` names the contract version and
  the contract addition. It holds no wiki's declared names, so one file fits
  every wiki, and any draft 2020-12 validator can use it.
- `declarations.json` is an example set of ingestion declarations: the
  sources, their channels, the item kinds and the enabled families that the
  fixtures use.
- `valid/` holds batches that pass the JSON Schema and `checkBatch` under the
  example declarations.
- `invalid/` holds batches that both refuse for a structural reason.

The JSON Schema checks structure only. Its description lists the rules that
only `checkBatch` checks, such as declared names, the covered window and the
contact rule. A connector written in TypeScript imports `checkBatch` from
`agent-wiki-core/ingestion` instead:

```ts
import { checkBatch } from "agent-wiki-core/ingestion";

const checked = checkBatch(JSON.parse(batchText), declarations);
if (!checked.ok) {
  for (const finding of checked.findings) {
    console.error(`${finding.position}: ${finding.kind}`);
  }
}
```

A finding names a position and a kind, never a value from the batch. A refused
batch also carries `accepts`, the contract version and addition this core
reads, so a connector can tell an older core from a wrong batch.

Write an opaque number of 8 to 15 digits, such as a row number or a Unix time,
with a leading letter (`r1700000000`). A bare run of that many digits in an
item ID, a locator or a record ID is read as a phone number and refused.

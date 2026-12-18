# Ingestion batch examples

Copy these files into a connector and own your copies. Every name and value
here is fictional.

- `batch-v1.schema.json` is the JSON Schema (draft 2020-12) of a contract
  version 1 batch. `bun run regenerate` writes it from the core's batch
  contract; never edit it by hand. Its `$id` names the contract version and
  the contract addition. It holds no wiki's declared names, so one file fits
  every wiki, and any draft 2020-12 checker can use it.
- `declarations.json` is an example set of ingestion declarations: the
  sources, their channels, the item kinds and the enabled families that the
  fixtures use.
- `item-store-id.json` is an example store identity file. Place your own copy
  beside `family-table.json` with a freshly generated lower-case UUID version 4
  in `storeId`. Never overwrite an existing `item-store-id.json`: keeping the
  same ID lets a moved or re-cloned wiki find its item store again, while a new
  ID starts a separate store.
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

Never build a source locator from a row number, offset, position or file path.
Declare a `locator` scheme on the source, encode each lasting identity with
`opaqueCode` from `agent-wiki-core/ingestion` so digit-only identities never
look like phone numbers, and follow the copy-and-own reference `chat` connector
(`chat-connector.ts` and `chat-fixture.json`) tested through
`connectorConformance` from `agent-wiki-core/connector-kit`. A bare run of 8 to
15 digits in an item ID, a locator or a record ID is read as a phone number and
refused by the strict contact check.

## Enabling ingestion in a consumer CLI

Enable the ingestion capability by passing `ingestion` to `wikiCoreFor` and
selecting `"state"` in `installedAddons`:

```ts
import { commonCauses, contractFor } from "agent-cli-kernel";
import { stateAddon } from "agent-cli-kernel/addons/state";
import {
  stateReportIdentity,
  wikiCoreCauses,
  wikiCoreFor,
  wikiStateFolders,
} from "agent-wiki-core/commands";
import declarations from "./declarations.json";

const cli = "example-wiki";
const folders = wikiStateFolders(cli, process.env);
const state = stateAddon({
  root: folders.state,
  report: stateReportIdentity(cli),
});

const contract = contractFor({
  cli,
  commands: [
    ...wikiCoreFor(cli, {
      repoRoot,
      environment: process.env,
      ingestion: { ...declarations, state },
    }),
  ],
  causes: { ...commonCauses, ...wikiCoreCauses },
  state: state.descriptor,
  installedAddons: ["programs", "diagnostics", "state"],
});
```

The item store advances its store format version automatically inside the first
push after a core pin move. Moving to a newer store format version is one-way: an
older core pin refuses a store with a newer store format version.

## Connector rules

Follow these rules in every connector that pushes batches:

- Fix `window.through` when reading starts, before querying the source.
- Take the resume point from the store's latest push reply (`coveredTo`), never
  from the connector's own record of what it sent.
- Start each push a few days before `coveredTo` and rely on the item store to
  drop unchanged repeats.
- Keep a batch until its own push exits 0; re-send it after a crash or an
  unknown outcome, and discard it once the push exits 0.
- Never drop an unsent batch because a later reply's `coveredTo` is past its
  `through`.
- Refill from the source any coverage gap a reply lists; this is also how a
  push lost to power failure comes back.

## Party key secret

Use the same secret on every machine and in every connector that pushes to one
wiki, or party keys from different runs will stop matching. Store the secret as
64 lower-case hexadecimal characters representing 32 bytes, with at most one
trailing newline; both readers in `party-key-secret.ts` (`Bun.secrets` for a
keychain and an owner-only file for a headless container) decode that form
through one shared function and refuse any other form without echoing it.
Changing the secret changes every party key, so existing links in
`people-list.json` and stored party keys will no longer match. Use
`party-key-prompt.ts` to type a handle at a prompt and print only its party key
without writing the handle to a file.

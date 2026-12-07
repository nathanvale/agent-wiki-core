import { expect } from "bun:test";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { partyKey } from "agent-wiki-core/ingestion";
import type { PartyKey } from "agent-wiki-core/ingestion";
import type { ItemStoreSelection } from "../../src/shared/item-store/identity.ts";
import { readPushReceipt } from "../../src/shared/item-store/receipts.ts";
import { readItemStoreSummary } from "../../src/shared/item-store/summary.ts";
import { fixtureWiki } from "../fixtures/consumer.ts";
import {
  firstStoreId,
  pushArguments,
  readSqlReceipts,
  runFixtureInProcess,
  storeFolderIn,
  writeBatchFile,
} from "./ingestion-wiki.ts";
import { defaultCombinedRelationshipSettings } from "./relationship.ts";
import { testFolder } from "./test-folder.ts";

export const firstErasureRequestId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const secondErasureRequestId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const unknownErasureRequestId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

function writeErasureRequestFile(
  request: unknown,
  name = "erasure-request.json",
): string {
  const folder = testFolder("ingestion-erasure-");
  const filePath = join(folder, name);
  writeFileSync(
    filePath,
    typeof request === "string" ? request : JSON.stringify(request),
  );
  return filePath;
}

export function eraseArguments(
  wiki: string,
  request: unknown,
): readonly string[] {
  return [
    "ingestion-batch",
    "push",
    "--wiki",
    wiki,
    "--erase",
    writeErasureRequestFile(request),
  ];
}

export function erasePathArguments(
  wiki: string,
  filePath: string,
): readonly string[] {
  return ["ingestion-batch", "push", "--wiki", wiki, "--erase", filePath];
}

export async function pushBatchOk(
  stateHome: string,
  wiki: string,
  batch: unknown,
): Promise<void> {
  const outcome = await runFixtureInProcess(
    stateHome,
    pushArguments(wiki, batch),
  );
  expect(outcome.kind === "envelope" && outcome.exitCode === 0).toBe(true);
}

export async function eraseRecordOk(
  stateHome: string,
  wiki: string,
  requestId: string,
  record: string,
): Promise<void> {
  const outcome = await runFixtureInProcess(
    stateHome,
    eraseArguments(wiki, { version: 1, requestId, record }),
  );
  expect(outcome.kind === "envelope" && outcome.exitCode === 0).toBe(true);
}

export function resumeEraseArguments(
  wiki: string,
  requestId: string,
): readonly string[] {
  return [
    "ingestion-batch",
    "push",
    "--wiki",
    wiki,
    "--resume-erase",
    requestId,
  ];
}

export function epochFloorPathIn(
  stateHome: string,
  storeId = firstStoreId,
): string {
  return join(storeFolderIn(stateHome), `${storeId}.epoch-floor`);
}

export function makePartyKey(handle: string): PartyKey {
  const outcome = partyKey({
    kind: "name",
    handle,
    secret: new Uint8Array(32).fill(7),
  });
  if (!outcome.ok) {
    throw new Error(`Failed to make test party key: ${outcome.unusable}`);
  }
  return outcome.key;
}

export function collectFilesUnder(folder: string): readonly string[] {
  const results: string[] = [];
  const entries = readdirSync(folder, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(folder, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFilesUnder(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

export function countNeedleOccurrencesInFiles(
  paths: readonly string[],
  needle: string,
): number {
  const needleBytes = Buffer.from(needle, "utf8");
  let total = 0;
  for (const filePath of paths) {
    const stats = statSync(filePath, { throwIfNoEntry: false });
    if (stats === undefined || !stats.isFile()) continue;
    const bytes = readFileSync(filePath);
    let offset = 0;
    while (offset <= bytes.length - needleBytes.length) {
      const found = bytes.indexOf(needleBytes, offset);
      if (found === -1) break;
      total += 1;
      offset = found + 1;
    }
  }
  return total;
}

export function runCombinedInProcess(
  stateHome: string,
  argv: readonly string[],
  clock: () => Date = () => new Date("2026-04-20T12:00:00Z"),
) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    calendar: { clock },
    relationship: defaultCombinedRelationshipSettings,
  }).inProcess(argv);
}

export function pushCombinedBatch(
  stateHome: string,
  wiki: string,
  batch: unknown,
) {
  return runCombinedInProcess(stateHome, [
    "ingestion-batch",
    "push",
    "--wiki",
    wiki,
    "--batch",
    typeof batch === "string" ? batch : writeBatchFile(batch),
  ]);
}

export function expectZeroRecordLeak(value: unknown, recordId: string): void {
  expect(JSON.stringify(value)).not.toContain(recordId);
}

export async function expectClearedReceiptsAndSummary(input: {
  readonly selection: ItemStoreSelection;
  readonly receiptsBefore: ReturnType<typeof readSqlReceipts>;
  readonly stateHome: string;
  readonly wiki: string;
}): Promise<void> {
  const { selection, receiptsBefore, stateHome, wiki } = input;
  for (const receiptRow of receiptsBefore) {
    const receiptAfter = readPushReceipt(selection, receiptRow.operation_id);
    expect(receiptAfter.kind).toBe("ok");
    if (receiptAfter.kind !== "ok" || receiptAfter.value === null) {
      throw new Error("Expected cleared push receipt after erasure.");
    }
    expect(receiptAfter.value.kind).toBe("cleared");
    expect(receiptAfter.value.operationId).toBe(receiptRow.operation_id);
    expect(receiptAfter.value.sequence).toBe(receiptRow.sequence);
  }
  const summaryAfter = readItemStoreSummary(selection);
  expect(summaryAfter.kind).toBe("summary");
  if (summaryAfter.kind !== "summary") return;
  expect(Number(summaryAfter.summary.storeEpoch)).toBe(1);
  expect(summaryAfter.summary.latestPush?.kind).toBe("cleared");
  const summaryCommand = await runFixtureInProcess(stateHome, [
    "item-store",
    "summary",
    "--wiki",
    wiki,
  ]);
  expect(
    summaryCommand.kind === "envelope" && summaryCommand.exitCode === 0,
  ).toBe(true);
}

export function writePeopleListFile(
  wiki: string,
  rows: readonly {
    readonly party: PartyKey;
    readonly record: string;
    readonly from?: string;
    readonly through?: string;
  }[],
): void {
  writeFileSync(
    join(wiki, "people-list.json"),
    JSON.stringify({ version: 1, rows }),
  );
}

export function erasureChatBatch(input: {
  readonly from?: string;
  readonly through?: string;
  readonly records?: readonly string[];
  readonly parties?: readonly PartyKey[];
  readonly items?: readonly {
    readonly id: string;
    readonly party: PartyKey;
    readonly locator: string;
    readonly occurred: string;
  }[];
  readonly retractions?: readonly (
    | { readonly id: string; readonly record: string }
    | { readonly id: string; readonly party: PartyKey }
  )[];
}) {
  return {
    version: 1,
    source: "chat",
    window: {
      from: input.from ?? "2026-04-01T00:00:00Z",
      through: input.through ?? "2026-04-10T00:00:00Z",
    },
    records: input.records ?? [],
    ...(input.parties === undefined ? {} : { parties: input.parties }),
    items: (input.items ?? []).map((item) => ({
      ...item,
      kind: "interaction",
      channel: "direct",
    })),
    ...(input.retractions === undefined
      ? {}
      : { retractions: input.retractions }),
  };
}

export function erasureOwnWordsBatch(
  records: readonly string[],
  items: readonly {
    readonly id: string;
    readonly record: string;
    readonly locator: string;
    readonly occurred: string;
    readonly text: string;
  }[],
  options: {
    readonly storeEpoch?: number;
    readonly from?: string;
    readonly through?: string;
    readonly retractions?: readonly {
      readonly id: string;
      readonly record: string;
    }[];
  } = {},
) {
  return {
    version: 1,
    source: "reflection",
    ...(options.storeEpoch === undefined
      ? {}
      : { storeEpoch: options.storeEpoch }),
    window: {
      from: options.from ?? "2026-04-01T00:00:00Z",
      through: options.through ?? "2026-04-10T00:00:00Z",
    },
    records,
    items: items.map((item) => ({ ...item, kind: "own-words" })),
    ...(options.retractions === undefined
      ? {}
      : { retractions: options.retractions }),
  };
}

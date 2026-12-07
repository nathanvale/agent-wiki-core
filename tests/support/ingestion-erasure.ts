import { expect } from "bun:test";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { partyKey } from "agent-wiki-core/ingestion";
import type { PartyKey } from "agent-wiki-core/ingestion";
import { fixtureWiki } from "../fixtures/consumer.ts";
import {
  firstStoreId,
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
    typeof request === "string" ? request : writeErasureRequestFile(request),
  ];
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
    calendar: {
      timeZone: defaultCombinedRelationshipSettings.timeZone,
      clock,
    },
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

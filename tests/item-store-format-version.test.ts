import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createObsidianNoteSurface } from "../src/note-surface/obsidian.ts";
import {
  commandKey,
  inProcessDriver,
  settleWiki,
} from "./support/block-marker-settle.ts";
import type { SettleWiki } from "./support/block-marker-settle.ts";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import { expectedStoreFormatVersion } from "./support/ingestion-store-faults.ts";
import { dropStoreTable } from "./support/ingestion-store-faults.ts";
import {
  firstStoreId,
  pushArguments,
  readPragmaUserVersion,
  runFixtureInProcess,
  storeFolderIn,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { root, testTimeoutForCommands } from "./support/wiki.ts";

const lastStepTable = "revisions_v7";

const olderStores = [
  { formatVersion: 1, folder: "format-1-store" },
  { formatVersion: 2, folder: "format-2-store" },
  { formatVersion: 3, folder: "format-3-store" },
] as const;

type CommandReply = { readonly exitCode: number; readonly message: string };

const commitPaths: readonly {
  readonly name: string;
  readonly run: (wiki: SettleWiki) => Promise<CommandReply>;
}[] = [
  {
    name: "ingestion-batch push",
    run: async (wiki) => {
      const outcome = await runFixtureInProcess(
        wiki.stateHome,
        pushArguments(wiki.wiki, chatBatch([chatItem("after-upgrade")])),
      );
      if (outcome.kind !== "envelope") throw new Error("push gave no envelope");
      return {
        exitCode: outcome.exitCode,
        message: outcome.envelope.message,
      };
    },
  },
  {
    name: "fixture-block put",
    run: async (wiki) => {
      const reply = await inProcessDriver(createObsidianNoteSurface).put(
        wiki,
        commandKey,
      );
      return { exitCode: reply.exitCode, message: String(reply.message) };
    },
  },
];

function olderStoreIn(wiki: SettleWiki, folder: string): string {
  mkdirSync(storeFolderIn(wiki.stateHome), { recursive: true });
  const storePath = storePathIn(wiki.stateHome);
  copyFileSync(
    join(root, "tests/fixtures/ingestion", folder, `${firstStoreId}.sqlite`),
    storePath,
  );
  return storePath;
}

function plantLastStepTable(storePath: string): void {
  const database = new Database(storePath, { create: false, readwrite: true });
  try {
    database.run(`CREATE TABLE ${lastStepTable} (planted INTEGER)`);
  } finally {
    database.close();
  }
}

describe("store upgrade runs inside the commit of every write that opens an older store", () => {
  for (const commitPath of commitPaths) {
    for (const older of olderStores) {
      test(
        `${commitPath.name} over a format ${String(older.formatVersion)} store whose last upgrade step fails leaves every byte of the store as it was, and writes and upgrades once the fault is gone`,
        async () => {
          const wiki = settleWiki();
          const storePath = olderStoreIn(wiki, older.folder);
          plantLastStepTable(storePath);
          const before = readFileSync(storePath);

          const failed = await commitPath.run(wiki);
          expect(failed.exitCode, failed.message).toBe(3);
          expect(failed.message).toContain("(SQLITE_ERROR)");
          expect(readPragmaUserVersion(storePath)).toBe(older.formatVersion);
          expect(readFileSync(storePath).equals(before)).toBe(true);

          dropStoreTable(storePath, lastStepTable);
          const written = await commitPath.run(wiki);
          expect(written.exitCode, written.message).toBe(0);
          expect(readPragmaUserVersion(storePath)).toBe(
            expectedStoreFormatVersion,
          );
        },
        testTimeoutForCommands(2),
      );
    }
  }
});

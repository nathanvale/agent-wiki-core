import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readStoredItems } from "agent-wiki-core/ingestion";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  createChapterApplyWiki,
  draftAuditClock,
} from "./support/chapter-apply.ts";
import { handEditBrief } from "./support/brief-refresh.ts";
import { testTimeoutForCommands } from "./support/fixture-process.ts";
import { chatBatch } from "./support/ingestion.ts";
import {
  eraseArguments,
  firstErasureRequestId,
} from "./support/ingestion-erasure.ts";
import {
  firstStoreId,
  ingestionWiki,
  parseProcessEnvelope,
  pushArguments,
  readSqlReceipts,
  runFixtureProcess,
} from "./support/ingestion-wiki.ts";
import { readObject, readRecordArray, readString } from "./support/json.ts";
import {
  readStoredRevisions,
  reflectionAddArgs,
  writeTextFile,
} from "./support/reflection-add.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { testFolder } from "./support/test-folder.ts";

const suiteName = "nathanvale.com";
const createdFolders: string[] = [];

function createTempFolder(prefix: string): string {
  const folder = testFolder(prefix);
  createdFolders.push(folder);
  return folder;
}

function suiteStorePath(xdgHome: string, storeId = firstStoreId): string {
  return join(
    xdgHome,
    suiteName,
    "fixture-wiki",
    "item-store",
    `${storeId}.sqlite`,
  );
}

function suiteStateRoot(xdgHome: string): string {
  return join(xdgHome, suiteName, "fixture-wiki", "state");
}

function flatCliRoot(xdgHome: string): string {
  return join(xdgHome, "fixture-wiki");
}

function readEnvelopeData(envelope: Record<string, unknown>) {
  const result = readObject(envelope["result"], "envelope.result", (r) => r);
  return readObject(result["data"], "envelope.result.data", (r) => r);
}

function readConditionStoreIds(envelope: Record<string, unknown>): string[] {
  const data = readEnvelopeData(envelope);
  return readRecordArray(
    data["storeConditions"],
    "envelope.result.data.storeConditions",
    (row, rowPath) => readString(row["storeId"], `${rowPath}.storeId`),
  );
}

afterEach(() => {
  while (createdFolders.length > 0) {
    const folder = createdFolders.pop();
    if (folder !== undefined) {
      rmSync(folder, { recursive: true, force: true });
    }
  }
});

describe("wikiCoreFor with suite across all six state-folder callers", () => {
  test("ingestion-batch push, item-store summary, readStoredItems, and erasure use <XDG_STATE_HOME>/<suite>/<cli> and leave <XDG_STATE_HOME>/<cli> absent", async () => {
    const xdgHome = createTempFolder("wcore-505-ingest-");
    const wiki = ingestionWiki();
    const environment = { XDG_STATE_HOME: xdgHome };
    const cli = fixtureWiki({
      environment,
      suite: suiteName,
      ingestion: true,
    });

    const pushed = await cli.inProcess(pushArguments(wiki, chatBatch()));
    expect(pushed).toMatchObject({ kind: "envelope", exitCode: 0 });
    expect(existsSync(suiteStorePath(xdgHome))).toBe(true);
    expect(existsSync(suiteStateRoot(xdgHome))).toBe(true);
    expect(existsSync(flatCliRoot(xdgHome))).toBe(false);
    expect(readSqlReceipts(suiteStorePath(xdgHome)).length).toBe(1);

    const summary = await cli.inProcess([
      "item-store",
      "summary",
      "--wiki",
      wiki,
    ]);
    expect(summary).toMatchObject({ kind: "envelope", exitCode: 0 });
    if (summary.kind === "envelope") {
      const data = readEnvelopeData(
        readObject(summary.envelope, "summary envelope", (r) => r),
      );
      expect(data["storeExists"]).toBe(true);
      expect(data["storeId"]).toBe(firstStoreId);
    }
    expect(existsSync(flatCliRoot(xdgHome))).toBe(false);

    const readBack = readStoredItems({
      cli: "fixture-wiki",
      wikiRoot: wiki,
      environment,
      suite: suiteName,
    });
    expect(readBack.kind).toBe("items");
    if (readBack.kind === "items") {
      expect(readBack.items.length).toBe(1);
    }

    const erased = await cli.inProcess(
      eraseArguments(wiki, {
        version: 1,
        requestId: firstErasureRequestId,
        record: "person_ada_example",
      }),
    );
    expect(erased).toMatchObject({ kind: "envelope", exitCode: 0 });
    expect(existsSync(suiteStorePath(xdgHome))).toBe(true);
    expect(existsSync(flatCliRoot(xdgHome))).toBe(false);

    const afterErase = readStoredItems({
      cli: "fixture-wiki",
      wikiRoot: wiki,
      environment,
      suite: suiteName,
    });
    expect(afterErase.kind).toBe("items");
    if (afterErase.kind === "items") {
      expect(afterErase.items.length).toBe(0);
    }
  });

  test("state report scans <XDG_STATE_HOME>/<suite>/<cli>/item-store and ignores <XDG_STATE_HOME>/<cli>/item-store", async () => {
    const xdgHome = createTempFolder("wcore-505-report-");
    const suiteItemStore = join(
      xdgHome,
      suiteName,
      "fixture-wiki",
      "item-store",
    );
    const flatItemStore = join(xdgHome, "fixture-wiki", "item-store");
    mkdirSync(suiteItemStore, { recursive: true });
    mkdirSync(flatItemStore, { recursive: true });
    writeFileSync(join(suiteItemStore, "suite-only.sqlite"), "not-sqlite\n");
    writeFileSync(join(flatItemStore, "flat-only.sqlite"), "not-sqlite\n");

    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: xdgHome },
      suite: suiteName,
      ingestion: true,
    });
    const report = await cli.inProcess(["state", "report"]);
    expect(report).toMatchObject({ kind: "envelope", exitCode: 0 });
    if (report.kind === "envelope") {
      expect(
        readConditionStoreIds(
          readObject(report.envelope, "state report envelope", (r) => r),
        ),
      ).toEqual(["suite-only"]);
    }
  });

  test("reflection add and brief refresh read and write under <XDG_STATE_HOME>/<suite>/<cli> and leave <XDG_STATE_HOME>/<cli> absent", async () => {
    const xdgHome = createTempFolder("wcore-505-rel-");
    const wiki = createChapterApplyWiki();
    const textDir = createTempFolder("wcore-505-text-");
    const textPath = writeTextFile(
      textDir,
      "reflection.txt",
      "Shared tea at the harbour.",
    );
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: xdgHome },
      suite: suiteName,
      ingestion: true,
      calendar: {
        clock: () => new Date("2026-11-15T02:00:00.000Z"),
      },
      relationship: defaultCombinedRelationshipSettings,
    });

    const captured = await cli.inProcess(
      reflectionAddArgs(wiki, textPath, { record: "person_ada" }),
    );
    expect(captured).toMatchObject({ kind: "envelope", exitCode: 0 });
    expect(existsSync(suiteStorePath(xdgHome))).toBe(true);
    expect(existsSync(suiteStateRoot(xdgHome))).toBe(true);
    expect(existsSync(flatCliRoot(xdgHome))).toBe(false);
    expect(readStoredRevisions(suiteStorePath(xdgHome)).length).toBe(1);

    const refreshed = await cli.inProcess([
      "brief",
      "refresh",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
    ]);
    expect(refreshed).toMatchObject({ kind: "envelope", exitCode: 0 });
    expect(existsSync(suiteStorePath(xdgHome))).toBe(true);
    expect(existsSync(flatCliRoot(xdgHome))).toBe(false);
  });

  test("brief refresh --rescue writes and reads back its push receipt under <XDG_STATE_HOME>/<suite>/<cli> and leaves <XDG_STATE_HOME>/<cli> absent", async () => {
    const xdgHome = createTempFolder("wcore-505-rescue-");
    const wiki = createChapterApplyWiki();
    const notePath = join(wiki, "wiki/people/ada-mercer.md");
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: xdgHome },
      suite: suiteName,
      ingestion: true,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        chapterLength: "monthly",
        clock: () => new Date(draftAuditClock),
      },
    });

    const initial = await cli.inProcess([
      "brief",
      "refresh",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
    ]);
    expect(initial).toMatchObject({ kind: "envelope", exitCode: 0 });
    expect(existsSync(flatCliRoot(xdgHome))).toBe(false);
    expect(
      existsSync(suiteStorePath(xdgHome))
        ? readSqlReceipts(suiteStorePath(xdgHome))
        : [],
    ).toHaveLength(0);

    handEditBrief(notePath);

    const rescued = await cli.inProcess([
      "brief",
      "refresh",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--rescue",
    ]);
    expect(rescued).toMatchObject({ kind: "envelope", exitCode: 0 });
    expect(existsSync(suiteStorePath(xdgHome))).toBe(true);
    expect(existsSync(flatCliRoot(xdgHome))).toBe(false);
    const rescueReceipts = readSqlReceipts(suiteStorePath(xdgHome)).filter(
      (receipt) => receipt.operation_id.includes(":rescue:"),
    );
    expect(rescueReceipts).toHaveLength(1);
    expect(readStoredRevisions(suiteStorePath(xdgHome))).toHaveLength(1);
  });

  test("<CLI>_STATE_DIR wins over suite through wikiCoreFor", async () => {
    const xdgHome = createTempFolder("wcore-505-xdg-");
    const overrideFolder = createTempFolder("wcore-505-override-");
    const wiki = ingestionWiki();
    const cli = fixtureWiki({
      environment: {
        XDG_STATE_HOME: xdgHome,
        FIXTURE_WIKI_STATE_DIR: overrideFolder,
      },
      suite: suiteName,
      ingestion: true,
    });

    const pushed = await cli.inProcess(pushArguments(wiki, chatBatch()));
    expect(pushed).toMatchObject({ kind: "envelope", exitCode: 0 });
    expect(
      existsSync(join(overrideFolder, "item-store", `${firstStoreId}.sqlite`)),
    ).toBe(true);
    expect(existsSync(join(xdgHome, suiteName))).toBe(false);
    expect(existsSync(flatCliRoot(xdgHome))).toBe(false);
  });

  test(
    "real-process consumer CLI with suite writes and reports under <XDG_STATE_HOME>/<suite>/<cli>",
    () => {
      const xdgHome = createTempFolder("wcore-505-proc-");
      const wiki = ingestionWiki();
      const pushRun = runFixtureProcess(
        xdgHome,
        [...pushArguments(wiki, chatBatch()), "--json"],
        { extraEnv: { FIXTURE_WIKI_SUITE: suiteName } },
      );
      expect(pushRun.exitCode, pushRun.stderr).toBe(0);
      expect(existsSync(suiteStorePath(xdgHome))).toBe(true);
      expect(existsSync(suiteStateRoot(xdgHome))).toBe(true);
      expect(existsSync(flatCliRoot(xdgHome))).toBe(false);

      const reportRun = runFixtureProcess(
        xdgHome,
        ["state", "report", "--json"],
        { extraEnv: { FIXTURE_WIKI_SUITE: suiteName } },
      );
      expect(reportRun.exitCode, reportRun.stderr).toBe(0);
      const envelope = parseProcessEnvelope(reportRun);
      expect(readConditionStoreIds(envelope)).toEqual([]);
      expect(existsSync(flatCliRoot(xdgHome))).toBe(false);
    },
    testTimeoutForCommands(2),
  );
});

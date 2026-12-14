import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { IngestionDeclarations } from "agent-wiki-core/ingestion";
import { resolveItemsAndHeldLocators } from "../src/relationship/plan-store.ts";
import { parseStoreArrival } from "../src/shared/generated-blocks/rules.ts";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { readStoredItemSnapshots } from "../src/shared/item-store/read-items.ts";
import { readStoreItemsThrough } from "../src/shared/item-store/read-through.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { runBriefRefreshInProcess } from "./support/brief-refresh.ts";
import {
  pushBatchInProcess,
  readRecordsArray,
  runChapterPlanInProcess,
} from "./support/chapter-plan.ts";
import { exampleDeclarationsOracle } from "./support/ingestion.ts";
import {
  firstStoreId,
  newStateHome,
  storePathIn,
  storeSelectionIn,
  storedIn,
} from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import {
  approvedChapterPlainWith,
  chapterFields,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import {
  rhythmCli,
  rhythmPersonPath,
  rhythmStatusEnvelope,
  rhythmWiki,
  sourcesWithCalendar,
} from "./support/rhythm-status.ts";

const undatedDeclarations: IngestionDeclarations = {
  ...exampleDeclarationsOracle,
  sources: {
    ...sourcesWithCalendar,
    reminders: { channels: [] },
  },
  kinds: {
    ...exampleDeclarationsOracle.kinds,
    followup: { text: false, undated: true },
  },
};

describe("S3: ItemEventTime isolates relationship readers while preserving locator states", () => {
  test("paired positive + negative control on the same person: dated appears in today and generated blocks, undated never appears and zero 1970-01-01 appears", async () => {
    const stateHome = newStateHome();
    const wiki = rhythmWiki([{ recordId: "person_ada", name: "Ada Mercer" }]);
    const todayClock = "2026-05-15T06:00:00Z";
    const cli = rhythmCli(stateHome, {
      clock: todayClock,
    });
    const pushCli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      ingestionSources: undatedDeclarations.sources,
      ingestionKinds: undatedDeclarations.kinds,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        clock: () => new Date(todayClock),
      },
    });

    await pushBatchInProcess(pushCli, wiki, {
      version: 1,
      source: "calendar",
      window: {
        from: "2026-05-15T00:00:00Z",
        through: "2026-05-20T00:00:00Z",
      },
      records: ["person_ada"],
      items: [
        {
          id: "cal-today-1",
          kind: "interaction",
          record: "person_ada",
          locator: "calendar:cal-today-1",
          occurred: "2026-05-15T14:00:00Z",
        },
        {
          id: "cal-future-1",
          kind: "interaction",
          record: "person_ada",
          locator: "calendar:cal-future-1",
          occurred: "2026-05-18T11:00:00Z",
        },
      ],
    });
    await pushBatchInProcess(pushCli, wiki, {
      version: 1,
      source: "reminders",
      window: {
        from: "2026-05-15T00:00:00Z",
        through: "2026-05-20T00:00:00Z",
      },
      records: ["person_ada"],
      items: [
        {
          id: "rem-undated-1",
          kind: "followup",
          record: "person_ada",
          locator: "reminders:rem-undated-1",
          due: { kind: "day", day: "2026-05-15" },
          completion: { kind: "open" },
        },
      ],
    });

    const refreshed = await runBriefRefreshInProcess(cli, wiki, [
      "--record",
      "person_ada",
    ]);
    expect(refreshed.exitCode, refreshed.envelope.message).toBe(0);
    const noteText = readFileSync(rhythmPersonPath(wiki, "Ada Mercer"), "utf8");
    expect(noteText).toContain("2026-05-18");
    expect(noteText).not.toContain("1970-01-01");
    expect(noteText).not.toContain("reminders:rem-undated-1");

    const status = await rhythmStatusEnvelope(cli, wiki);
    const statusJson = JSON.stringify(status.result.data);
    expect(statusJson).toContain("2026-05-15T14:00:00Z");
    expect(statusJson).not.toContain("1970-01-01");
    expect(statusJson).not.toContain("rem-undated-1");
    const statusData = readObject(status.result.data, "status", (r) => r);
    expect(statusData["today"]).toEqual([
      {
        record: "person_ada",
        title: "Ada Mercer",
        at: "2026-05-15T14:00:00Z",
      },
    ]);
  });

  test("paired positive + negative control on evidence show and recordLocatorStatesOf: dated item appears, undated never shows 1970-01-01, undated locator stays held", async () => {
    const datedLocator = "chat:dated-feb-1";
    const undatedLocator = "reminders:undated-feb-1";
    const { wiki, stateHome } = await writeRecordedBlocks([
      {
        key: "2026-02 February",
        plain: approvedChapterPlainWith(
          "2026-02 February · Harbour catch-up",
          "1 Feb to 28 Feb 2026 · 1 text · no gaps · approved by Ada",
        ),
        appearance: "approved",
        fields: chapterFields({
          window: "2026-02-01 to 2026-02-28 Europe/Lisbon",
          counted: "1 text",
          writtenEpisodes: "1",
          otherEpisodes: "0",
          reflections: "0",
          claimEvidence: `1: ${datedLocator}, ${undatedLocator}`,
          readThrough: "2",
          approved: "2026-03-02 by Ada",
        }),
      },
    ]);

    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      ingestionSources: undatedDeclarations.sources,
      ingestionKinds: undatedDeclarations.kinds,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        chapterLength: "monthly",
        clock: () => new Date("2026-04-05T10:00:00Z"),
      },
    });

    await pushBatchInProcess(cli, wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-02-01T00:00:00Z",
        through: "2026-04-01T00:00:00Z",
      },
      records: ["person_ada"],
      items: [
        {
          id: "dated-feb-1",
          kind: "interaction",
          record: "person_ada",
          locator: datedLocator,
          occurred: "2026-02-10T10:00:00Z",
          channel: "direct",
        },
        {
          id: "dated-mar-1",
          kind: "interaction",
          record: "person_ada",
          locator: "chat:dated-mar-1",
          occurred: "2026-03-10T10:00:00Z",
          channel: "direct",
        },
      ],
    });
    await pushBatchInProcess(cli, wiki, {
      version: 1,
      source: "reminders",
      window: {
        from: "2026-02-01T00:00:00Z",
        through: "2026-04-01T00:00:00Z",
      },
      records: ["person_ada"],
      items: [
        {
          id: "undated-feb-1",
          kind: "followup",
          record: "person_ada",
          locator: undatedLocator,
          due: { kind: "day", day: "2026-02-12" },
          completion: { kind: "open" },
        },
      ],
    });

    const shown = await cli.inProcess([
      "evidence",
      "show",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--reference",
      "claim 2026-02 1",
    ]);
    expect(shown.kind).toBe("envelope");
    if (shown.kind !== "envelope") return;
    expect(shown.exitCode, shown.envelope.message).toBe(0);
    const shownJson = JSON.stringify(shown.envelope.result.data);
    expect(shownJson).toContain(datedLocator);
    expect(shownJson).toContain("2026-02-10");
    expect(shownJson).not.toContain("1970-01-01");
    const claim = readObject(
      readObject(shown.envelope.result.data, "data", (r) => r)["claim"],
      "claim",
      (r) => r,
    );
    const entries = readRecordsArray(claim["entries"], "claim.entries");
    expect(entries.map((entry) => entry["kind"])).toEqual([
      "locator",
      "not-held",
    ]);

    const stored = storedIn(stateHome);
    const resolved = resolveItemsAndHeldLocators(
      stored.items,
      [],
      "person_ada",
    );
    expect(resolved.eligibleItems.map((i) => i.locator)).toEqual([
      datedLocator,
      "chat:dated-mar-1",
    ]);
    expect(resolved.heldSourceLocators.has(datedLocator)).toBe(true);
    expect(resolved.heldSourceLocators.has(undatedLocator)).toBe(true);

    const planned = readObject(
      await runChapterPlanInProcess(cli, wiki),
      "planned",
      (r) => r,
    );
    expect(planned["danglingLocators"]).toEqual([]);
    const plannedLocators = readRecordsArray(
      planned["items"],
      "planned.items",
    ).map((item) => item["locator"]);
    expect(plannedLocators).toContain("chat:dated-mar-1");
    expect(plannedLocators).not.toContain(undatedLocator);
  });

  test("corrupt SQLite rows with mismatched occurred/occurred_ms are refused at readItemStore, readStoreItemsThrough, and readStoredItemSnapshots", async () => {
    const stateHome = newStateHome();
    const wiki = rhythmWiki([{ recordId: "person_ada", name: "Ada Mercer" }]);
    const pushCli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      ingestionSources: undatedDeclarations.sources,
      ingestionKinds: undatedDeclarations.kinds,
    });
    await pushBatchInProcess(pushCli, wiki, {
      version: 1,
      source: "reminders",
      window: {
        from: "2026-05-15T00:00:00Z",
        through: "2026-05-20T00:00:00Z",
      },
      records: ["person_ada"],
      items: [
        {
          id: "corrupt-target",
          kind: "followup",
          record: "person_ada",
          locator: "reminders:corrupt-target",
        },
      ],
    });

    const storePath = storePathIn(stateHome, firstStoreId);
    const db = new Database(storePath, { create: false, readwrite: true });
    try {
      db.run("PRAGMA ignore_check_constraints = ON");
      db.run(
        "UPDATE revisions SET occurred = '2026-05-16T09:00:00Z', occurred_ms = NULL WHERE id = 'corrupt-target'",
      );
      db.run("PRAGMA ignore_check_constraints = OFF");
    } finally {
      db.close();
    }

    const selection = storeSelectionIn(stateHome, firstStoreId);
    expect(readItemStore(selection, { readOnly: true })).toMatchObject({
      kind: "refused",
      reason: "corrupt",
    });
    expect(readStoredItemSnapshots(selection)).toMatchObject({
      kind: "refused",
      reason: "corrupt",
    });
    const arrival = parseStoreArrival(1);
    if (arrival === null) throw new Error("Expected StoreArrival.");
    expect(
      readStoreItemsThrough({
        selection,
        wikiRoot: wiki,
        maxArrival: arrival,
        peopleListRows: [],
      }),
    ).toMatchObject({
      kind: "refused",
      reason: "corrupt",
    });
  });

  test("corrupt SQLite row with malformed created_at instant text is refused at readItemStore and readStoredItemSnapshots", async () => {
    const stateHome = newStateHome();
    const wiki = rhythmWiki([{ recordId: "person_ada", name: "Ada Mercer" }]);
    const pushCli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      ingestionSources: undatedDeclarations.sources,
      ingestionKinds: undatedDeclarations.kinds,
    });
    await pushBatchInProcess(pushCli, wiki, {
      version: 1,
      source: "reminders",
      window: {
        from: "2026-05-15T00:00:00Z",
        through: "2026-05-20T00:00:00Z",
      },
      records: ["person_ada"],
      items: [
        {
          id: "bad-instant-target",
          kind: "followup",
          record: "person_ada",
          locator: "reminders:bad-instant-target",
        },
      ],
    });

    const selection = storeSelectionIn(stateHome, firstStoreId);
    expect(readItemStore(selection, { readOnly: true }).kind).toBe("ok");

    const db = new Database(storePathIn(stateHome, firstStoreId), {
      create: false,
      readwrite: true,
    });
    try {
      db.run(
        "UPDATE revisions SET created_at = 'not-an-instant', created_at_ms = 0 WHERE id = 'bad-instant-target'",
      );
    } finally {
      db.close();
    }

    expect(readItemStore(selection, { readOnly: true })).toMatchObject({
      kind: "refused",
      reason: "corrupt",
    });
    expect(readStoredItemSnapshots(selection)).toMatchObject({
      kind: "refused",
      reason: "corrupt",
    });
  });

  test("corrupt SQLite row with valid created_at text and mismatched created_at_ms is refused at readItemStore and readStoredItemSnapshots", async () => {
    const stateHome = newStateHome();
    const wiki = rhythmWiki([{ recordId: "person_ada", name: "Ada Mercer" }]);
    const pushCli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      ingestionSources: undatedDeclarations.sources,
      ingestionKinds: undatedDeclarations.kinds,
    });
    await pushBatchInProcess(pushCli, wiki, {
      version: 1,
      source: "reminders",
      window: {
        from: "2026-05-15T00:00:00Z",
        through: "2026-05-20T00:00:00Z",
      },
      records: ["person_ada"],
      items: [
        {
          id: "mismatch-ms-target",
          kind: "followup",
          record: "person_ada",
          locator: "reminders:mismatch-ms-target",
        },
      ],
    });

    const selection = storeSelectionIn(stateHome, firstStoreId);
    expect(readItemStore(selection, { readOnly: true }).kind).toBe("ok");

    const db = new Database(storePathIn(stateHome, firstStoreId), {
      create: false,
      readwrite: true,
    });
    try {
      db.run(
        "UPDATE revisions SET created_at = '2026-11-03T10:00:00Z', created_at_ms = 0 WHERE id = 'mismatch-ms-target'",
      );
    } finally {
      db.close();
    }

    expect(readItemStore(selection, { readOnly: true })).toMatchObject({
      kind: "refused",
      reason: "corrupt",
    });
    expect(readStoredItemSnapshots(selection)).toMatchObject({
      kind: "refused",
      reason: "corrupt",
    });
  });
});

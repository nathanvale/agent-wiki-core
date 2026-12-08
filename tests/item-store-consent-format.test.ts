import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { parseLocalDay } from "../src/shared/local-day/rules.ts";
import type { LocalDay } from "../src/shared/local-day/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  pushBatchInProcess,
  readRecordsArray,
  runChapterPlanInProcess,
} from "./support/chapter-plan.ts";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import {
  collectFilesUnder,
  countNeedleOccurrencesInFiles,
  eraseRecordOk,
  firstErasureRequestId,
  pushBatchOk,
} from "./support/ingestion-erasure.ts";
import { expectedStoreFormatVersion } from "./support/ingestion-store-faults.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  personNote,
  pushArguments,
  readPragmaUserVersion,
  runFixtureInProcess,
  storeFolderIn,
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
import { root } from "./support/wiki.ts";

const formatSixFixtureFile = join(
  root,
  "tests",
  "fixtures",
  "ingestion",
  "format-6-store",
  `${firstStoreId}.sqlite`,
);

function mustLocalDay(value: string): LocalDay {
  const parsed = parseLocalDay(value);
  if (parsed === null) throw new Error(`Invalid test local day: ${value}`);
  return parsed;
}

describe("item consent format 7 storage, upgrade, retraction, and erasure", () => {
  test("ingestion-batch push stores consent with and without reference and readItemStore parses StoredItemConsent", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();

    const pushed = await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch([
          chatItem("consent-with-ref", {
            consent: {
              from: "all-participants",
              recorded: "2026-11-02",
              reference: "consent-file/v1.bref01",
            },
          }),
          chatItem("consent-no-ref", {
            consent: {
              from: "all-participants",
              recorded: "2026-11-03",
            },
          }),
          chatItem("no-consent"),
        ]),
      ),
    );
    expect(pushed.kind === "envelope" && pushed.exitCode === 0).toBe(true);

    const stored = storedIn(stateHome);
    expect(stored.formatVersion).toBe(expectedStoreFormatVersion);
    const byId = new Map(stored.items.map((item) => [item.id, item.consent]));
    expect(byId.get("consent-with-ref")).toEqual({
      kind: "recorded",
      value: {
        from: "all-participants",
        recorded: mustLocalDay("2026-11-02"),
        reference: "consent-file/v1.bref01",
      },
    });
    expect(byId.get("consent-no-ref")).toEqual({
      kind: "recorded",
      value: {
        from: "all-participants",
        recorded: mustLocalDay("2026-11-03"),
      },
    });
    expect(byId.get("no-consent")).toEqual({ kind: "none" });
  });

  test("committed format-6 fixture reads read-only with bytes unchanged and upgrades to format 7 on push keeping every row", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const storeFolder = storeFolderIn(stateHome);
    mkdirSync(storeFolder, { recursive: true });
    const storePath = storePathIn(stateHome, firstStoreId);
    copyFileSync(formatSixFixtureFile, storePath);

    const bytesBefore = readFileSync(storePath);
    const selection = storeSelectionIn(stateHome, firstStoreId);
    const before = readItemStore(selection);
    expect(before.kind).toBe("ok");
    if (before.kind !== "ok") return;
    expect(before.value.formatVersion).toBe(6);
    expect(before.value.items.map((item) => item.id)).toEqual([
      "format-6-msg-1",
    ]);
    expect(before.value.items[0]?.consent).toEqual({ kind: "none" });
    expect(before.value.retractions.map((row) => row.id)).toEqual([
      "format-6-retracted-1",
    ]);
    expect(readFileSync(storePath)).toEqual(bytesBefore);

    const pushed = await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch([
          chatItem("format-7-consented-1", {
            consent: {
              from: "all-participants",
              recorded: "2026-11-04",
              reference: "consent-upgrade-ref",
            },
          }),
        ]),
      ),
    );
    expect(pushed.kind === "envelope" && pushed.exitCode === 0).toBe(true);
    expect(readPragmaUserVersion(storePath)).toBe(expectedStoreFormatVersion);

    const after = storedIn(stateHome);
    const seedOperationId = before.value.receipts[0]?.operationId;
    expect({
      formatVersion: after.formatVersion,
      storeEpoch: after.storeEpoch,
      readThrough: after.readThrough,
      migratedRevisions: after.revisions.filter(
        (row) => row.id !== "format-7-consented-1",
      ),
      migratedCoverage: after.coverage.filter(
        (claim) => claim.operationId === seedOperationId,
      ),
      migratedReceipts: after.receipts.slice(0, before.value.receipts.length),
      itemIds: after.items.map((item) => item.id).toSorted(),
      retractions: after.retractions,
    }).toEqual({
      formatVersion: expectedStoreFormatVersion,
      storeEpoch: before.value.storeEpoch,
      readThrough: before.value.readThrough + 1,
      migratedRevisions: [...before.value.revisions],
      migratedCoverage: [...before.value.coverage],
      migratedReceipts: [...before.value.receipts],
      itemIds: ["format-6-msg-1", "format-7-consented-1"],
      retractions: [...before.value.retractions],
    });
    const upgradedOld = after.items.find(
      (item) => item.id === "format-6-msg-1",
    );
    const addedNew = after.items.find(
      (item) => item.id === "format-7-consented-1",
    );
    expect({
      upgradedOldConsent: upgradedOld?.consent,
      addedNewConsent: addedNew?.consent,
    }).toEqual({
      upgradedOldConsent: { kind: "none" },
      addedNewConsent: {
        kind: "recorded",
        value: {
          from: "all-participants",
          recorded: mustLocalDay("2026-11-04"),
          reference: "consent-upgrade-ref",
        },
      },
    });

    const repushed = await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch(
          [chatItem("format-6-msg-1", { occurred: "2026-11-02T09:00:00Z" })],
          {
            window: {
              from: "2026-11-01T00:00:00Z",
              through: "2026-11-08T00:00:00Z",
            },
          },
        ),
      ),
    );
    expect(repushed.kind === "envelope" && repushed.exitCode === 0).toBe(true);
    if (repushed.kind !== "envelope") return;
    const repushData = readObject(
      repushed.envelope.result.data,
      "repushData",
      (row) => row,
    );
    expect({
      unchanged: repushData["unchanged"],
      added: repushData["added"],
      revised: repushData["revised"],
    }).toEqual({ unchanged: 1, added: 0, revised: 0 });
  });

  test("format-7 SQLite CHECK constraint rejects partial or invalid consent columns", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    await pushBatchOk(stateHome, wiki, chatBatch([chatItem("check-seed-1")]));
    const storePath = storePathIn(stateHome, firstStoreId);

    const invalidCases: readonly (readonly [
      string,
      string | null,
      string | null,
      string | null,
    ])[] = [
      ["from without recorded", "all-participants", null, null],
      ["recorded without from", null, "2026-11-02", null],
      ["reference without consent", null, null, "orphan-ref"],
      ["empty from string", "", "2026-11-02", null],
      ["empty recorded string", "all-participants", "", null],
      ["invalid from value", "someone", "2026-11-02", null],
      ["invalid recorded format", "all-participants", "x", null],
      ["invalid from and recorded", "someone", "x", null],
    ];

    const db = new Database(storePath, { create: false, readwrite: true });
    try {
      const insert = db.query(
        "INSERT INTO revisions (arrival, source, id, fingerprint, kind, record, party, locator, occurred, occurred_ms, channel, text, refers_to_from, refers_to_through, consent_from, consent_recorded, consent_reference, arrived_at, operation_id) VALUES (?, 'chat', ?, 'fp', 'interaction', 'person_ada_example', NULL, 'chat:bad', '2026-11-02T09:00:00Z', 1793610000000, 'direct', NULL, NULL, NULL, ?, ?, ?, '2026-11-08T10:00:00Z', 'op-bad')",
      );
      for (const [
        index,
        [, from, recorded, reference],
      ] of invalidCases.entries()) {
        expect(() => {
          insert.run(
            100 + index,
            `bad-consent-${String(index)}`,
            from,
            recorded,
            reference,
          );
        }).toThrow(/CHECK constraint failed/i);
      }
    } finally {
      db.close();
    }
  });

  test("retracting a consented item makes it ineligible, omits it from chapter plan, and lists citing chapter as dangling locator", async () => {
    const consentedLocator = "chat:consented-feb-1";
    const { wiki, stateHome } = await writeRecordedBlocks([
      {
        key: "2026-02 February",
        plain: approvedChapterPlainWith(
          "2026-02 February · Harbour catch-up",
          "1 Feb to 28 Feb 2026 · 1 text · no gaps · approved by Ada",
        ),
        appearance: "approved" as const,
        fields: chapterFields({
          window: "2026-02-01 to 2026-02-28 Europe/Lisbon",
          counted: "1 text",
          writtenEpisodes: "1",
          otherEpisodes: "0",
          reflections: "0",
          claimEvidence: `1: ${consentedLocator}`,
          readThrough: "1",
          approved: "2026-03-02 by Ada",
        }),
      },
    ]);

    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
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
          id: "consented-feb-1",
          kind: "interaction",
          record: "person_ada",
          locator: consentedLocator,
          occurred: "2026-02-10T10:00:00Z",
          channel: "direct",
          consent: {
            from: "all-participants",
            recorded: "2026-02-10",
            reference: "consent-feb-ref",
          },
        },
        {
          id: "consented-mar-1",
          kind: "interaction",
          record: "person_ada",
          locator: "chat:consented-mar-1",
          occurred: "2026-03-10T10:00:00Z",
          channel: "direct",
          consent: {
            from: "all-participants",
            recorded: "2026-03-10",
            reference: "consent-mar-ref",
          },
        },
      ],
    });

    const plannedBefore = readObject(
      await runChapterPlanInProcess(cli, wiki),
      "plannedBefore",
      (row) => row,
    );
    expect(plannedBefore["danglingLocators"]).toEqual([]);
    const plannedBeforeLocators = readRecordsArray(
      plannedBefore["items"],
      "plannedBefore.items",
    ).map((item) => item["locator"]);
    expect(plannedBeforeLocators).toContain("chat:consented-mar-1");

    await pushBatchInProcess(cli, wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-02-01T00:00:00Z",
        through: "2026-04-01T00:00:00Z",
      },
      records: ["person_ada"],
      items: [],
      retractions: [
        { id: "consented-feb-1", record: "person_ada" },
        { id: "consented-mar-1", record: "person_ada" },
      ],
    });

    const stored = storedIn(stateHome);
    expect(
      stored.items.find((item) => item.id === "consented-feb-1")?.eligibility,
    ).toBe("retracted");
    expect(
      stored.items.find((item) => item.id === "consented-mar-1")?.eligibility,
    ).toBe("retracted");

    const planned = readObject(
      await runChapterPlanInProcess(cli, wiki),
      "planned",
      (row) => row,
    );
    expect(planned["danglingLocators"]).toEqual([
      {
        chapterKey: "2026-02",
        count: 1,
      },
    ]);
    const plannedLocators = readRecordsArray(
      planned["items"],
      "planned.items",
    ).map((item) => item["locator"]);
    expect(plannedLocators).not.toContain("chat:consented-mar-1");
  });

  test("ingestion-batch push --erase removes all consent.reference sentinel and all-participants bytes from SQLite", async () => {
    const stateHome = newStateHome();
    const targetRecord = "person_consent_erase_target";
    const keeperRecord = "person_consent_erase_keeper";
    const sentinelConsentRef = "SENTINEL_CONSENT_REF_7A8B9C";
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/consent-erase-target.md": personNote(
          targetRecord,
          "Consent Erase Target",
        ),
        "wiki/people/consent-erase-keeper.md": personNote(
          keeperRecord,
          "Consent Erase Keeper",
        ),
      },
    });

    await pushBatchOk(
      stateHome,
      wiki,
      chatBatch(
        [
          chatItem("erase-consented-1", {
            record: targetRecord,
            consent: {
              from: "all-participants",
              recorded: "2026-11-02",
              reference: sentinelConsentRef,
            },
          }),
          chatItem("keeper-plain-1", {
            record: keeperRecord,
          }),
        ],
        { records: [targetRecord, keeperRecord] },
      ),
    );

    const storePath = storePathIn(stateHome, firstStoreId);
    const filesBefore = [storePath, ...collectFilesUnder(stateHome)];
    expect(
      countNeedleOccurrencesInFiles(filesBefore, sentinelConsentRef),
    ).toBeGreaterThan(0);
    expect(
      countNeedleOccurrencesInFiles([storePath], "all-participants"),
    ).toBeGreaterThan(1);

    await eraseRecordOk(stateHome, wiki, firstErasureRequestId, targetRecord);

    const filesAfter = [
      storePath,
      `${storePath}-journal`,
      ...collectFilesUnder(stateHome),
    ];
    expect(countNeedleOccurrencesInFiles(filesAfter, sentinelConsentRef)).toBe(
      0,
    );
    expect(countNeedleOccurrencesInFiles([storePath], "all-participants")).toBe(
      1,
    );
    expect(storedIn(stateHome).items.map((item) => item.id)).toEqual([
      "keeper-plain-1",
    ]);
  });
});

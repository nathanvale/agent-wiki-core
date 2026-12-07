import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import type { IngestionDeclarations } from "agent-wiki-core/ingestion";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  oracleBasis,
  oracleItemFingerprint,
  pushBatchInProcess,
  readRecordsArray,
  recordedChapter,
  runChapterPlanInProcess,
} from "./support/chapter-plan.ts";
import { firstStoreId, newStateHome } from "./support/ingestion-wiki.ts";
import { exampleDeclarationsOracle } from "./support/ingestion.ts";
import { readObject } from "./support/json.ts";
import {
  recordedRelationshipWiki,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import {
  defaultCombinedRelationshipSettings,
  relationshipPersonNote,
} from "./support/relationship.ts";

function singleItemBatch(options: {
  readonly source: string;
  readonly from: string;
  readonly through: string;
  readonly record: string;
  readonly id: string;
  readonly locator: string;
  readonly occurred: string;
  readonly channel?: string;
  readonly kind?: string;
  readonly text?: string;
  readonly refersTo?: { readonly from: string; readonly through: string };
}) {
  return {
    version: 1,
    source: options.source,
    window: { from: options.from, through: options.through },
    records: [options.record],
    items: [
      {
        id: options.id,
        kind: options.kind ?? "interaction",
        record: options.record,
        locator: options.locator,
        occurred: options.occurred,
        ...(options.channel === undefined ? {} : { channel: options.channel }),
        ...(options.text === undefined ? {} : { text: options.text }),
        ...(options.refersTo === undefined
          ? {}
          : { refersTo: options.refersTo }),
      },
    ],
  };
}

function marchBaseline(readThrough?: string) {
  return recordedChapter({
    key: "2026-03 March",
    heading: "2026-03 March · Spring beds cleared",
    summaryLine: "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada",
    window: "2026-03-01 to 2026-03-31 UTC",
    approved: "2026-04-02 by Ada",
    appearance: "approved",
    ...(readThrough === undefined ? {} : { readThrough }),
  });
}

describe("spec D check 8: readThrough, evidenceBasis, push-order invariance and new/late marks", () => {
  test("prints recorded expected evidenceBasis for a fixed store and for a missing database, and stays unchanged later the same day", async () => {
    const missingDbWiki = recordedRelationshipWiki();
    const missingCli = fixtureWiki({
      environment: { XDG_STATE_HOME: newStateHome() },
      ingestion: true,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        timeZone: "UTC",
        chapterLength: "monthly",
        clock: () => new Date("2026-05-15T12:00:00Z"),
      },
    });
    const missingPlan = readObject(
      await runChapterPlanInProcess(missingCli, missingDbWiki),
      "missingPlan",
      (record) => record,
    );
    const novStartMs = String(Date.parse("2025-11-01T00:00:00.000Z"));
    const novEndMs = String(Date.parse("2025-12-01T00:00:00.000Z"));
    const expectedMissingBasis = oracleBasis([
      "chapter-evidence/v2",
      firstStoreId,
      "0",
      "person_ada",
      "UTC",
      "2025-11-01",
      "2025-11-30",
      "0",
      [["chat", "mail", "reflection"], "reflection", ["chat", "mail"]],
      [],
      [
        ["chat", novStartMs, novEndMs],
        ["mail", novStartMs, novEndMs],
      ],
    ]);
    const recordedMissingBasis =
      "v2:sha256:95f35842fe5bec1774d8a94d2ccfc1150a2f189a6ece530df6c72f5497d1a7fb";
    expect(expectedMissingBasis).toBe(recordedMissingBasis);
    expect(missingPlan["readThrough"]).toBe(0);
    expect(missingPlan["evidenceBasis"]).toBe(recordedMissingBasis);

    const base = await writeRecordedBlocks([marchBaseline("1")]);

    let clockIso = "2026-05-15T09:00:00Z";
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: base.stateHome },
      ingestion: true,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        timeZone: "UTC",
        chapterLength: "monthly",
        clock: () => new Date(clockIso),
      },
    });

    await pushBatchInProcess(
      cli,
      base.wiki,
      singleItemBatch({
        source: "chat",
        from: "2026-04-01T00:00:00Z",
        through: "2026-05-01T00:00:00Z",
        record: "person_ada",
        id: "chat-1",
        locator: "chat:fixed-1",
        occurred: "2026-04-10T10:00:00Z",
        channel: "direct",
      }),
    );
    await pushBatchInProcess(
      cli,
      base.wiki,
      singleItemBatch({
        source: "mail",
        from: "2026-04-01T00:00:00Z",
        through: "2026-05-01T00:00:00Z",
        record: "person_ada",
        id: "mail-1",
        locator: "mail:fixed-1",
        occurred: "2026-04-12T15:00:00Z",
        channel: "inbox",
      }),
    );

    const chatFingerprint = oracleItemFingerprint({
      kind: "interaction",
      record: "person_ada",
      locator: "chat:fixed-1",
      occurred: "2026-04-10T10:00:00.000Z",
      channel: "direct",
    });
    const mailFingerprint = oracleItemFingerprint({
      kind: "interaction",
      record: "person_ada",
      locator: "mail:fixed-1",
      occurred: "2026-04-12T15:00:00.000Z",
      channel: "inbox",
    });
    const expectedFixedBasis = oracleBasis([
      "chapter-evidence/v2",
      firstStoreId,
      "0",
      "person_ada",
      "UTC",
      "2026-04-01",
      "2026-04-30",
      "2",
      [["chat", "mail", "reflection"], "reflection", ["chat", "mail"]],
      [
        ["chat", "chat-1", chatFingerprint, false],
        ["mail", "mail-1", mailFingerprint, false],
      ],
      [],
    ]);
    const recordedFixedBasis =
      "v2:sha256:edd2875b50720f2bd45a3d93983a123a495938e4fcd9858e1ce1c9cf8e885108";
    expect(expectedFixedBasis).toBe(recordedFixedBasis);
    const morningPlan = readObject(
      await runChapterPlanInProcess(cli, base.wiki),
      "morningPlan",
      (record) => record,
    );
    expect(morningPlan["readThrough"]).toBe(2);
    expect(morningPlan["evidenceBasis"]).toBe(recordedFixedBasis);
    expect(readRecordsArray(morningPlan["items"], "morningPlan.items")).toEqual(
      [
        {
          localDay: "2026-04-10",
          source: "chat",
          channel: "direct",
          kind: "interaction",
          locator: "chat:fixed-1",
          isNew: false,
          late: false,
          rememberedLater: false,
        },
        {
          localDay: "2026-04-12",
          source: "mail",
          channel: "inbox",
          kind: "interaction",
          locator: "mail:fixed-1",
          isNew: true,
          late: false,
          rememberedLater: false,
        },
      ],
    );
    clockIso = "2026-05-15T22:30:00Z";
    const eveningPlan = readObject(
      await runChapterPlanInProcess(cli, base.wiki),
      "eveningPlan",
      (record) => record,
    );
    expect(eveningPlan["readThrough"]).toBe(2);
    expect(eveningPlan["evidenceBasis"]).toBe(expectedFixedBasis);
  });

  test("changes evidenceBasis or readThrough for every required mutation", async () => {
    const base = await writeRecordedBlocks([marchBaseline("0")]);
    writeFileSync(
      join(base.wiki, "wiki/people/ben-harper.md"),
      relationshipPersonNote({ recordId: "person_ben" }),
    );

    const makeCli = (
      sources: IngestionDeclarations["sources"] = exampleDeclarationsOracle.sources,
      writtenSources: readonly string[] = ["chat", "mail"],
    ) =>
      fixtureWiki({
        environment: { XDG_STATE_HOME: base.stateHome },
        ingestion: true,
        ingestionSources: sources,
        relationship: {
          ...defaultCombinedRelationshipSettings,
          writtenSources,
          timeZone: "UTC",
          chapterLength: "monthly",
          clock: () => new Date("2026-05-15T12:00:00Z"),
        },
      });

    const cli = makeCli();
    const readBasis = async (runner = cli) => {
      const plan = readObject(
        await runChapterPlanInProcess(runner, base.wiki),
        "plan",
        (record) => record,
      );
      return {
        readThrough: Number(plan["readThrough"]),
        evidenceBasis: String(plan["evidenceBasis"]),
        items: readRecordsArray(plan["items"], "plan.items"),
      };
    };

    const initial = await readBasis();

    await pushBatchInProcess(
      cli,
      base.wiki,
      singleItemBatch({
        source: "chat",
        from: "2026-04-01T00:00:00Z",
        through: "2026-04-15T00:00:00Z",
        record: "person_ada",
        id: "chat-1",
        locator: "chat:1",
        occurred: "2026-04-05T10:00:00Z",
        channel: "direct",
      }),
    );
    const afterNewItem = await readBasis();
    expect(afterNewItem.readThrough).toBe(1);
    expect(afterNewItem.evidenceBasis).not.toBe(initial.evidenceBasis);

    await pushBatchInProcess(
      cli,
      base.wiki,
      singleItemBatch({
        source: "chat",
        from: "2026-04-01T00:00:00Z",
        through: "2026-04-15T00:00:00Z",
        record: "person_ada",
        id: "chat-late",
        locator: "chat:late",
        occurred: "2026-04-06T10:00:00Z",
        channel: "direct",
      }),
    );
    const afterLateArrival = await readBasis();
    expect(afterLateArrival.readThrough).toBe(2);
    expect(afterLateArrival.evidenceBasis).not.toBe(afterNewItem.evidenceBasis);
    expect(
      afterLateArrival.items.find((item) => item["locator"] === "chat:late")?.[
        "late"
      ],
    ).toBe(true);

    await pushBatchInProcess(
      cli,
      base.wiki,
      singleItemBatch({
        source: "chat",
        from: "2026-04-01T00:00:00Z",
        through: "2026-04-15T00:00:00Z",
        record: "person_ada",
        id: "chat-1",
        locator: "chat:1-revised",
        occurred: "2026-04-05T10:00:00Z",
        channel: "direct",
      }),
    );
    const afterRevision = await readBasis();
    expect(afterRevision.readThrough).toBe(3);
    expect(afterRevision.evidenceBasis).not.toBe(
      afterLateArrival.evidenceBasis,
    );

    await pushBatchInProcess(
      cli,
      base.wiki,
      singleItemBatch({
        source: "reflection",
        from: "2026-04-10T00:00:00Z",
        through: "2026-04-11T00:00:00Z",
        record: "person_ada",
        id: "refl-1",
        kind: "own-words",
        locator: "reflection:1",
        occurred: "2026-04-10T12:00:00Z",
        text: "Warm dinner together.",
        refersTo: { from: "2026-04-08", through: "2026-04-09" },
      }),
    );
    const afterReflection = await readBasis();

    await pushBatchInProcess(
      cli,
      base.wiki,
      singleItemBatch({
        source: "reflection",
        from: "2026-04-10T00:00:00Z",
        through: "2026-04-11T00:00:00Z",
        record: "person_ada",
        id: "refl-1",
        kind: "own-words",
        locator: "reflection:1",
        occurred: "2026-04-10T12:00:00Z",
        text: "Warm dinner together.",
        refersTo: { from: "2026-04-07", through: "2026-04-09" },
      }),
    );
    const afterChangedRefersTo = await readBasis();
    expect(afterChangedRefersTo.readThrough).toBe(5);
    expect(afterChangedRefersTo.evidenceBasis).not.toBe(
      afterReflection.evidenceBasis,
    );

    await pushBatchInProcess(cli, base.wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-04-15T00:00:00Z",
        through: "2026-05-01T00:00:00Z",
      },
      records: ["person_ada"],
      items: [],
    });
    const afterCoverageClose = await readBasis();
    expect(afterCoverageClose.readThrough).toBe(5);
    expect(afterCoverageClose.evidenceBasis).not.toBe(
      afterChangedRefersTo.evidenceBasis,
    );

    const afterSettingsChange = await readBasis(
      makeCli(exampleDeclarationsOracle.sources, ["chat"]),
    );
    expect(afterSettingsChange.readThrough).toBe(5);
    expect(afterSettingsChange.evidenceBasis).not.toBe(
      afterCoverageClose.evidenceBasis,
    );

    await pushBatchInProcess(
      cli,
      base.wiki,
      singleItemBatch({
        source: "chat",
        from: "2026-04-01T00:00:00Z",
        through: "2026-04-05T00:00:00Z",
        record: "person_ben",
        id: "ben-1",
        locator: "chat:ben-1",
        occurred: "2026-04-02T10:00:00Z",
        channel: "direct",
      }),
    );
    const afterOtherRecord = await readBasis();
    expect(afterOtherRecord.readThrough).toBe(6);
    expect(afterOtherRecord.evidenceBasis).not.toBe(
      afterCoverageClose.evidenceBasis,
    );
  });

  test("generated permutation test pins identical evidenceBasis across all push orders of non-overlapping batches", async () => {
    const batches = [
      singleItemBatch({
        source: "chat",
        from: "2026-04-01T00:00:00Z",
        through: "2026-04-10T00:00:00Z",
        record: "person_ada",
        id: "a-1",
        locator: "chat:a-1",
        occurred: "2026-04-02T10:00:00Z",
        channel: "direct",
      }),
      singleItemBatch({
        source: "chat",
        from: "2026-04-10T00:00:00Z",
        through: "2026-04-20T00:00:00Z",
        record: "person_ada",
        id: "b-1",
        locator: "chat:b-1",
        occurred: "2026-04-12T10:00:00Z",
        channel: "direct",
      }),
      singleItemBatch({
        source: "mail",
        from: "2026-04-01T00:00:00Z",
        through: "2026-05-01T00:00:00Z",
        record: "person_ada",
        id: "m-1",
        locator: "mail:m-1",
        occurred: "2026-04-15T10:00:00Z",
        channel: "inbox",
      }),
    ] as const;

    const permutations = [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ] as const;

    const bases: string[] = [];
    for (const order of permutations) {
      const base = await writeRecordedBlocks([marchBaseline()]);
      const cli = fixtureWiki({
        environment: { XDG_STATE_HOME: base.stateHome },
        ingestion: true,
        relationship: {
          ...defaultCombinedRelationshipSettings,
          timeZone: "UTC",
          chapterLength: "monthly",
          clock: () => new Date("2026-05-15T12:00:00Z"),
        },
      });
      for (const index of order) {
        const batch = batches[index];
        if (batch !== undefined) {
          await pushBatchInProcess(cli, base.wiki, batch);
        }
      }
      const plan = readObject(
        await runChapterPlanInProcess(cli, base.wiki),
        "plan",
        (record) => record,
      );
      expect(plan["readThrough"]).toBe(3);
      bases.push(String(plan["evidenceBasis"]));
    }

    expect(new Set(bases).size).toBe(1);
  });
});

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { IngestionDeclarations } from "agent-wiki-core/ingestion";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  pushBatchInProcess,
  recordedChapter,
  runChapterPlanInProcess,
} from "./support/chapter-plan.ts";
import { runConsumerCli } from "./support/family-wiki.ts";
import { firstStoreId } from "./support/ingestion-wiki.ts";
import { exampleDeclarationsOracle } from "./support/ingestion.ts";
import { readObject } from "./support/json.ts";
import {
  approvedChapterPlainWith,
  checkRecordedBlocks,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { root, spawnCliPlain, testTimeoutForCommands } from "./support/wiki.ts";

const realProcessTimeout = testTimeoutForCommands(5);

const expectedThreeQuestions = [
  "Was there time together that was not logged?",
  "What was one warm moment from this chapter window?",
  "Is anything unresolved between you?",
] as const;

function snapshotFolderBytes(folder: string): ReadonlyMap<string, Buffer> {
  const entries = new Map<string, Buffer>();
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const fullPath = join(current, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile()) {
        entries.set(relative(folder, fullPath), readFileSync(fullPath));
      }
    }
  };
  walk(folder);
  return entries;
}

function assertFolderBytesUnchanged(
  before: ReadonlyMap<string, Buffer>,
  after: ReadonlyMap<string, Buffer>,
): void {
  expect([...after.keys()].toSorted()).toEqual([...before.keys()].toSorted());
  for (const [file, beforeBytes] of before) {
    const afterBytes = after.get(file);
    expect(afterBytes).toBeDefined();
    if (afterBytes !== undefined) {
      expect(Buffer.compare(beforeBytes, afterBytes)).toBe(0);
    }
  }
}

describe("spec D check 4: three questions, closing-moment reflection, and no reflection text in state home", () => {
  test(
    "lists the three questions for written contact without reflection, clears them on a closing-moment refersTo reflection, ignores closing reflections without refersTo, and writes no reflection text under the state home",
    async () => {
      const base = await writeRecordedBlocks([
        recordedChapter({
          key: "2026-03 March",
          heading: "2026-03 March · Spring beds cleared",
          summaryLine:
            "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada",
          window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
          approved: "2026-04-02 by Ada",
          appearance: "approved",
          readThrough: "0",
        }),
      ]);

      const fixedClock = "2026-05-15T12:00:00Z";
      const cli = fixtureWiki({
        environment: { XDG_STATE_HOME: base.stateHome },
        ingestion: true,
        relationship: {
          ...defaultCombinedRelationshipSettings,
          chapterLength: "monthly",
          clock: () => new Date(fixedClock),
        },
      });

      const emptyPlan = readObject(
        await runChapterPlanInProcess(cli, base.wiki),
        "emptyPlan",
        (record) => record,
      );
      expect(emptyPlan["questions"]).toEqual([]);
      expect(emptyPlan["reflections"]).toBe(0);
      expect(emptyPlan["rememberedLater"]).toBe(0);
      expect(emptyPlan["forEarlierChapters"]).toEqual([]);

      await pushBatchInProcess(cli, base.wiki, {
        version: 1,
        source: "chat",
        window: {
          from: "2026-04-01T00:00:00+01:00",
          through: "2026-05-01T00:00:00+01:00",
        },
        records: ["person_ada"],
        items: [
          {
            id: "chat-apr-1",
            kind: "interaction",
            record: "person_ada",
            locator: "chat:apr-1",
            occurred: "2026-04-12T10:00:00+01:00",
            channel: "direct",
          },
        ],
      });

      const writtenOnlyPlan = readObject(
        await runChapterPlanInProcess(cli, base.wiki),
        "writtenOnlyPlan",
        (record) => record,
      );
      expect(writtenOnlyPlan["questions"]).toEqual([...expectedThreeQuestions]);
      expect(writtenOnlyPlan["reflections"]).toBe(0);
      expect(writtenOnlyPlan["rememberedLater"]).toBe(0);

      const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
      const plainWithQuestions = spawnCliPlain(
        consumerCliPath,
        ["chapter", "plan", "--wiki", base.wiki, "--record", "person_ada"],
        {
          timeoutMilliseconds: realProcessTimeout,
          extraEnv: {
            XDG_STATE_HOME: base.stateHome,
            FIXTURE_WIKI_INGESTION: "on",
            FIXTURE_WIKI_RELATIONSHIP: "on",
            FIXTURE_WIKI_CLOCK: fixedClock,
            FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
          },
        },
      );
      expect(plainWithQuestions.exitCode, plainWithQuestions.stderr).toBe(0);
      for (const question of expectedThreeQuestions) {
        expect(plainWithQuestions.stdout).toContain(question);
      }

      const plainClosingText =
        "UNIQUE_CLOSING_NO_REFERS_TO_REFLECTION_TEXT_991";
      await pushBatchInProcess(cli, base.wiki, {
        version: 1,
        source: "reflection",
        window: {
          from: "2026-05-15T11:59:00Z",
          through: "2026-05-15T12:00:01Z",
        },
        records: ["person_ada"],
        items: [
          {
            id: "refl-closing-plain",
            kind: "own-words",
            record: "person_ada",
            locator: "reflection:closing-plain",
            occurred: fixedClock,
            text: plainClosingText,
          },
        ],
      });

      const afterNoRefersToPlan = readObject(
        await runChapterPlanInProcess(cli, base.wiki),
        "afterNoRefersToPlan",
        (record) => record,
      );
      expect(afterNoRefersToPlan["questions"]).toEqual([
        ...expectedThreeQuestions,
      ]);
      expect(afterNoRefersToPlan["reflections"]).toBe(0);
      expect(afterNoRefersToPlan["rememberedLater"]).toBe(0);

      const closingReflectionText =
        "UNIQUE_CLOSING_REMEMBERED_LATER_REFLECTION_TEXT_774";
      await pushBatchInProcess(cli, base.wiki, {
        version: 1,
        source: "reflection",
        window: {
          from: "2026-05-15T11:59:00Z",
          through: "2026-05-15T12:00:01Z",
        },
        records: ["person_ada"],
        items: [
          {
            id: "refl-closing-april",
            kind: "own-words",
            record: "person_ada",
            locator: "reflection:closing-april",
            occurred: fixedClock,
            refersTo: { from: "2026-04-14", through: "2026-04-18" },
            text: closingReflectionText,
          },
        ],
      });

      const stateBeforePlan = snapshotFolderBytes(base.stateHome);
      const afterClosingPlan = readObject(
        await runChapterPlanInProcess(cli, base.wiki),
        "afterClosingPlan",
        (record) => record,
      );
      expect(afterClosingPlan["questions"]).toEqual([]);
      expect(afterClosingPlan["reflections"]).toBe(1);
      expect(afterClosingPlan["rememberedLater"]).toBe(1);
      expect(afterClosingPlan["provenanceStem"]).toContain(
        "reflections 1; remembered later 1; coverage gaps",
      );
      expect(afterClosingPlan["items"]).toContainEqual({
        localDay: "2026-04-18",
        source: "reflection",
        channel: null,
        kind: "own-words",
        locator: "reflection:closing-april",
        isNew: true,
        late: false,
        rememberedLater: true,
        text: closingReflectionText,
      });

      const realAfterClosing = runConsumerCli(
        ["chapter", "plan", "--wiki", base.wiki, "--record", "person_ada"],
        realProcessTimeout,
        {
          XDG_STATE_HOME: base.stateHome,
          FIXTURE_WIKI_INGESTION: "on",
          FIXTURE_WIKI_RELATIONSHIP: "on",
          FIXTURE_WIKI_CLOCK: fixedClock,
          FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
        },
      );
      expect(realAfterClosing.exitCode, realAfterClosing.envelope.message).toBe(
        0,
      );

      const stateAfterPlan = snapshotFolderBytes(base.stateHome);
      assertFolderBytesUnchanged(stateBeforePlan, stateAfterPlan);

      const markerBytes = Buffer.from(closingReflectionText, "utf8");
      const sqliteRelative = join(
        "fixture-wiki",
        "item-store",
        `${firstStoreId}.sqlite`,
      );
      for (const [relativePath, bytes] of stateAfterPlan) {
        if (relativePath === sqliteRelative) continue;
        expect(bytes.includes(markerBytes)).toBe(false);
      }
    },
    realProcessTimeout,
  );

  test("omits the three questions when a window holds only other contact and no written contact", async () => {
    const customSources: IngestionDeclarations["sources"] = {
      ...exampleDeclarationsOracle.sources,
      call: { channels: ["direct"] },
    };
    const base = await writeRecordedBlocks([
      recordedChapter({
        key: "2026-03 March",
        heading: "2026-03 March · Spring beds cleared",
        summaryLine:
          "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada",
        window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
        approved: "2026-04-02 by Ada",
        appearance: "approved",
        readThrough: "0",
      }),
    ]);
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: base.stateHome },
      ingestion: true,
      ingestionSources: customSources,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        chapterLength: "monthly",
        clock: () => new Date("2026-05-15T12:00:00Z"),
      },
    });

    await pushBatchInProcess(cli, base.wiki, {
      version: 1,
      source: "call",
      window: {
        from: "2026-04-10T00:00:00+01:00",
        through: "2026-04-11T00:00:00+01:00",
      },
      records: ["person_ada"],
      items: [
        {
          id: "call-apr-1",
          kind: "interaction",
          record: "person_ada",
          locator: "call:apr-1",
          occurred: "2026-04-10T11:00:00+01:00",
          channel: "direct",
        },
      ],
    });

    const otherOnlyPlan = readObject(
      await runChapterPlanInProcess(cli, base.wiki),
      "otherOnlyPlan",
      (record) => record,
    );
    expect(otherOnlyPlan["questions"]).toEqual([]);
  });
});

describe("spec D check 5: remembered later, provenance order, and forEarlierChapters", () => {
  test("counts remembered later in provenanceStem, validates field order in family check, lists earlier-window reflections without touching the earlier chapter, and places plain reflections by event time", async () => {
    const base = await writeRecordedBlocks([
      recordedChapter({
        key: "2026-03 March",
        heading: "2026-03 March · Spring beds cleared",
        summaryLine:
          "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada",
        window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
        approved: "2026-04-02 by Ada",
        appearance: "approved",
        readThrough: "0",
      }),
    ]);

    const notePath = join(base.wiki, "wiki/people/ada-mercer.md");
    const noteBytesBefore = readFileSync(notePath);

    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: base.stateHome },
      ingestion: true,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        chapterLength: "monthly",
        clock: () => new Date("2026-05-15T12:00:00Z"),
      },
    });

    await pushBatchInProcess(cli, base.wiki, {
      version: 1,
      source: "reflection",
      window: {
        from: "2026-04-15T00:00:00Z",
        through: "2026-04-16T00:00:00Z",
      },
      records: ["person_ada"],
      items: [
        {
          id: "refl-in-window-plain",
          kind: "own-words",
          record: "person_ada",
          locator: "reflection:in-window-plain",
          occurred: "2026-04-15T09:00:00Z",
          text: "Coffee by the greenhouses.",
        },
      ],
    });

    await pushBatchInProcess(cli, base.wiki, {
      version: 1,
      source: "reflection",
      window: {
        from: "2026-05-15T00:00:00Z",
        through: "2026-05-16T00:00:00Z",
      },
      records: ["person_ada"],
      items: [
        {
          id: "refl-remembered-april",
          kind: "own-words",
          record: "person_ada",
          locator: "reflection:remembered-april",
          occurred: "2026-05-15T10:00:00Z",
          refersTo: { from: "2026-04-20", through: "2026-04-22" },
          text: "Remembered the afternoon we fixed the shed roof.",
        },
        {
          id: "refl-earlier-march",
          kind: "own-words",
          record: "person_ada",
          locator: "reflection:earlier-march",
          occurred: "2026-05-15T11:00:00Z",
          refersTo: { from: "2026-03-10", through: "2026-03-14" },
          text: "Remembered the early March frost.",
        },
      ],
    });

    const plan = readObject(
      await runChapterPlanInProcess(cli, base.wiki),
      "plan",
      (record) => record,
    );
    expect(plan["reflections"]).toBe(2);
    expect(plan["rememberedLater"]).toBe(1);
    expect(plan["forEarlierChapters"]).toEqual([
      {
        chapterKey: "2026-03",
        localDay: "2026-03-14",
        source: "reflection",
        channel: null,
        kind: "own-words",
        locator: "reflection:earlier-march",
        isNew: true,
        late: false,
        rememberedLater: true,
        text: "Remembered the early March frost.",
      },
    ]);
    expect(plan["items"]).toEqual([
      {
        localDay: "2026-04-15",
        source: "reflection",
        channel: null,
        kind: "own-words",
        locator: "reflection:in-window-plain",
        isNew: true,
        late: false,
        rememberedLater: false,
        text: "Coffee by the greenhouses.",
      },
      {
        localDay: "2026-04-22",
        source: "reflection",
        channel: null,
        kind: "own-words",
        locator: "reflection:remembered-april",
        isNew: true,
        late: false,
        rememberedLater: true,
        text: "Remembered the afternoon we fixed the shed roof.",
      },
    ]);

    const provenanceStem = String(plan["provenanceStem"]);
    const summaryStem = String(plan["summaryStem"]);
    expect(provenanceStem).toContain(
      "reflections 2; remembered later 1; coverage gaps",
    );

    const noteBytesAfter = readFileSync(notePath);
    expect(Buffer.compare(noteBytesBefore, noteBytesAfter)).toBe(0);

    const validFindings = await checkRecordedBlocks([
      {
        key: "2026-04 April",
        plain: approvedChapterPlainWith(
          "2026-04 April · Shed roof mended",
          `${summaryStem} · approved by Ada`,
        ),
        appearance: "approved",
        fields: `${provenanceStem}; claim evidence 1: reflection:remembered-april; approved 2026-05-15 by Ada`,
      },
    ]);
    expect(validFindings).toEqual([]);

    const outOfOrderFields = provenanceStem.replace(
      "reflections 2; remembered later 1",
      "remembered later 1; reflections 2",
    );
    const outOfOrderFindings = await checkRecordedBlocks([
      {
        key: "2026-04 April",
        plain: approvedChapterPlainWith(
          "2026-04 April · Shed roof mended",
          `${summaryStem} · approved by Ada`,
        ),
        appearance: "approved",
        fields: `${outOfOrderFields}; claim evidence 1: reflection:remembered-april; approved 2026-05-15 by Ada`,
      },
    ]);
    expect(outOfOrderFindings.map((finding) => finding.kind)).toContain(
      "shape-provenance-order",
    );

    const malformedFields = provenanceStem.replace(
      "remembered later 1",
      "remembered later one",
    );
    const malformedFindings = await checkRecordedBlocks([
      {
        key: "2026-04 April",
        plain: approvedChapterPlainWith(
          "2026-04 April · Shed roof mended",
          `${summaryStem} · approved by Ada`,
        ),
        appearance: "approved",
        fields: `${malformedFields}; claim evidence 1: reflection:remembered-april; approved 2026-05-15 by Ada`,
      },
    ]);
    expect(malformedFindings.map((finding) => finding.kind)).toContain(
      "shape-provenance-malformed",
    );
  });
});

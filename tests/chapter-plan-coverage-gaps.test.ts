import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import type { IngestionDeclarations } from "agent-wiki-core/ingestion";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  pushBatchInProcess,
  readRecordsArray,
  recordedChapter,
  runChapterPlanInProcess,
} from "./support/chapter-plan.ts";
import { readObject } from "./support/json.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import {
  defaultCombinedRelationshipSettings,
  relationshipPersonNote,
} from "./support/relationship.ts";

describe("spec D check 6: coverage gaps per declared source in local dates", () => {
  test("reports gaps for missing spans and mid-window starts, ignores other records, partial current day, empty covered spans and reflection source", async () => {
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
    writeFileSync(
      join(base.wiki, "wiki/people/ben-harper.md"),
      relationshipPersonNote({ recordId: "person_ben" }),
    );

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
      source: "chat",
      window: {
        from: "2026-04-10T00:00:00+01:00",
        through: "2026-04-20T00:00:00+01:00",
      },
      records: ["person_ada"],
      items: [],
    });

    await pushBatchInProcess(cli, base.wiki, {
      version: 1,
      source: "mail",
      window: {
        from: "2026-04-01T00:00:00+01:00",
        through: "2026-05-01T00:00:00+01:00",
      },
      records: ["person_ben"],
      items: [],
    });

    const duePlan = readObject(
      await runChapterPlanInProcess(cli, base.wiki),
      "plan",
      (record) => record,
    );
    expect(duePlan["coverageGaps"]).toEqual([
      {
        source: "chat",
        firstLocalDate: "2026-04-01",
        lastLocalDate: "2026-04-09",
      },
      {
        source: "chat",
        firstLocalDate: "2026-04-20",
        lastLocalDate: "2026-04-30",
      },
      {
        source: "mail",
        firstLocalDate: "2026-04-01",
        lastLocalDate: "2026-04-30",
      },
    ]);

    await pushBatchInProcess(cli, base.wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-04-01T00:00:00+01:00",
        through: "2026-04-10T00:00:00+01:00",
      },
      records: ["person_ada"],
      items: [],
    });
    await pushBatchInProcess(cli, base.wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-04-20T00:00:00+01:00",
        through: "2026-05-01T00:00:00+01:00",
      },
      records: ["person_ada"],
      items: [],
    });
    await pushBatchInProcess(cli, base.wiki, {
      version: 1,
      source: "mail",
      window: {
        from: "2026-04-01T00:00:00+01:00",
        through: "2026-05-01T00:00:00+01:00",
      },
      records: ["person_ada"],
      items: [],
    });

    const fullyCovered = readObject(
      await runChapterPlanInProcess(cli, base.wiki),
      "plan",
      (record) => record,
    );
    expect(fullyCovered["coverageGaps"]).toEqual([]);
  });

  test("never reports a partial current day as a gap, including on the first day of a window", async () => {
    const afterApril = await writeRecordedBlocks([
      recordedChapter({
        key: "2026-04 April",
        heading: "2026-04 April · Seedlings planted",
        summaryLine:
          "1 Apr to 30 Apr 2026 · 12 texts · no gaps · approved by Ada",
        window: "2026-04-01 to 2026-04-30 Europe/Lisbon",
        approved: "2026-05-02 by Ada",
        appearance: "approved",
        readThrough: "0",
      }),
    ]);

    const midMonthCli = fixtureWiki({
      environment: { XDG_STATE_HOME: afterApril.stateHome },
      ingestion: true,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        chapterLength: "monthly",
        clock: () => new Date("2026-05-15T12:00:00Z"),
      },
    });

    await pushBatchInProcess(midMonthCli, afterApril.wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-05-01T00:00:00+01:00",
        through: "2026-05-15T00:00:00+01:00",
      },
      records: ["person_ada"],
      items: [],
    });

    const midMonthPlan = readObject(
      await runChapterPlanInProcess(midMonthCli, afterApril.wiki),
      "plan",
      (record) => record,
    );
    expect(midMonthPlan["due"]).toBe(false);
    expect(midMonthPlan["coverageGaps"]).toEqual([
      {
        source: "mail",
        firstLocalDate: "2026-05-01",
        lastLocalDate: "2026-05-14",
      },
    ]);

    const firstDayCli = fixtureWiki({
      environment: { XDG_STATE_HOME: afterApril.stateHome },
      ingestion: true,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        chapterLength: "monthly",
        clock: () => new Date("2026-05-01T08:00:00Z"),
      },
    });

    const firstDayPlan = readObject(
      await runChapterPlanInProcess(firstDayCli, afterApril.wiki),
      "plan",
      (record) => record,
    );
    expect(firstDayPlan["due"]).toBe(false);
    expect(firstDayPlan["coverageGaps"]).toEqual([]);
  });

  test("generated matrix pins coverage gap local-date and non-reflection invariants across time zones", async () => {
    const sources: IngestionDeclarations["sources"] = {
      chat: { channels: ["direct"], countName: { one: "text", many: "texts" } },
      mail: { channels: ["inbox"] },
      calendar: { channels: [] },
      reflection: { channels: [] },
    };
    const cases = [
      {
        timeZone: "UTC",
        coveredFrom: "2026-04-05T00:00:00Z",
        coveredThrough: "2026-04-20T00:00:00Z",
        expectedChatGaps: [
          {
            source: "chat",
            firstLocalDate: "2026-04-01",
            lastLocalDate: "2026-04-04",
          },
          {
            source: "chat",
            firstLocalDate: "2026-04-20",
            lastLocalDate: "2026-04-30",
          },
        ],
      },
      {
        timeZone: "Europe/Lisbon",
        coveredFrom: "2026-04-05T00:00:00+01:00",
        coveredThrough: "2026-04-20T00:00:00+01:00",
        expectedChatGaps: [
          {
            source: "chat",
            firstLocalDate: "2026-04-01",
            lastLocalDate: "2026-04-04",
          },
          {
            source: "chat",
            firstLocalDate: "2026-04-20",
            lastLocalDate: "2026-04-30",
          },
        ],
      },
      {
        timeZone: "Australia/Sydney",
        coveredFrom: "2026-04-05T00:00:00+11:00",
        coveredThrough: "2026-04-20T00:00:00+10:00",
        expectedChatGaps: [
          {
            source: "chat",
            firstLocalDate: "2026-04-01",
            lastLocalDate: "2026-04-04",
          },
          {
            source: "chat",
            firstLocalDate: "2026-04-20",
            lastLocalDate: "2026-04-30",
          },
        ],
      },
    ] as const;

    for (const entry of cases) {
      const base = await writeRecordedBlocks([
        recordedChapter({
          key: "2026-03 March",
          heading: "2026-03 March · Baseline",
          summaryLine:
            "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada",
          window: `2026-03-01 to 2026-03-31 ${entry.timeZone}`,
          approved: "2026-04-02 by Ada",
          appearance: "approved",
        }),
      ]);
      const cli = fixtureWiki({
        environment: { XDG_STATE_HOME: base.stateHome },
        ingestion: true,
        ingestionSources: sources,
        relationship: {
          ...defaultCombinedRelationshipSettings,
          writtenSources: ["chat", "mail"],
          timeZone: entry.timeZone,
          chapterLength: "monthly",
          clock: () => new Date("2026-05-15T12:00:00Z"),
        },
      });
      await pushBatchInProcess(cli, base.wiki, {
        version: 1,
        source: "chat",
        window: { from: entry.coveredFrom, through: entry.coveredThrough },
        records: ["person_ada"],
        items: [],
      });

      const plan = readObject(
        await runChapterPlanInProcess(cli, base.wiki),
        "plan",
        (record) => record,
      );
      const gaps = readRecordsArray(plan["coverageGaps"], "plan.coverageGaps");
      expect(gaps.some((gap) => gap["source"] === "reflection")).toBe(false);
      expect(gaps).toEqual([
        {
          source: "calendar",
          firstLocalDate: "2026-04-01",
          lastLocalDate: "2026-04-30",
        },
        ...entry.expectedChatGaps,
        {
          source: "mail",
          firstLocalDate: "2026-04-01",
          lastLocalDate: "2026-04-30",
        },
      ]);
    }
  });
});

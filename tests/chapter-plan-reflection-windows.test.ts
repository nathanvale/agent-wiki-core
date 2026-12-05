import { describe, expect, test } from "bun:test";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  pushBatchInProcess,
  recordedChapter,
  runChapterPlanInProcess,
} from "./support/chapter-plan.ts";
import { readObject } from "./support/json.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";

describe("spec D check 5: irregular chapter windows and reflection placement class", () => {
  test("places reflections inside an irregular planned window and assigns earlier irregular chapter keys under forEarlierChapters", async () => {
    const base = await writeRecordedBlocks([
      recordedChapter({
        key: "2026-01 Jan to Feb",
        heading: "2026-01 Jan to Feb · Winter repairs",
        summaryLine:
          "16 Jan to 15 Mar 2026 · 12 texts · no gaps · approved by Ada",
        window: "2026-01-16 to 2026-03-15 Europe/Lisbon",
        approved: "2026-03-16 by Ada",
        appearance: "approved",
        readThrough: "0",
      }),
    ]);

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
        from: "2026-05-15T00:00:00Z",
        through: "2026-05-16T00:00:00Z",
      },
      records: ["person_ada"],
      items: [
        {
          id: "refl-irregular-current",
          kind: "own-words",
          record: "person_ada",
          locator: "reflection:irregular-current",
          occurred: "2026-05-15T09:00:00Z",
          refersTo: { from: "2026-03-16", through: "2026-03-20" },
          text: "First week after the mid-March closing.",
        },
        {
          id: "refl-irregular-earlier",
          kind: "own-words",
          record: "person_ada",
          locator: "reflection:irregular-earlier",
          occurred: "2026-05-15T10:00:00Z",
          refersTo: { from: "2026-02-01", through: "2026-02-14" },
          text: "Mid-February note belonging to the January-start chapter.",
        },
      ],
    });

    const plan = readObject(
      await runChapterPlanInProcess(cli, base.wiki),
      "irregularPlan",
      (record) => record,
    );
    expect(plan["window"]).toEqual({
      firstLocalDate: "2026-03-16",
      lastLocalDate: "2026-04-30",
      timeZone: "Europe/Lisbon",
    });
    expect(plan["reflections"]).toBe(1);
    expect(plan["rememberedLater"]).toBe(1);
    expect(plan["items"]).toEqual([
      {
        localDay: "2026-03-20",
        source: "reflection",
        channel: null,
        kind: "own-words",
        locator: "reflection:irregular-current",
        isNew: true,
        late: false,
        rememberedLater: true,
        text: "First week after the mid-March closing.",
      },
    ]);
    expect(plan["forEarlierChapters"]).toEqual([
      {
        chapterKey: "2026-01",
        localDay: "2026-02-14",
        source: "reflection",
        channel: null,
        kind: "own-words",
        locator: "reflection:irregular-earlier",
        isNew: true,
        late: false,
        rememberedLater: true,
        text: "Mid-February note belonging to the January-start chapter.",
      },
    ]);
  });

  test("classifies every placement partition across regular and irregular windows consistently with an independent oracle", async () => {
    const cases: readonly {
      readonly id: string;
      readonly occurred: string;
      readonly refersTo?: { readonly from: string; readonly through: string };
      readonly expectedBucket: "selected" | "earlier" | "ignored";
      readonly expectedRememberedLater: boolean;
      readonly expectedLocalDay: string;
      readonly expectedEarlierKey?: string;
    }[] = [
      {
        id: "before-window-remembered",
        occurred: "2026-05-15T10:00:00Z",
        refersTo: { from: "2026-03-01", through: "2026-03-31" },
        expectedBucket: "earlier",
        expectedRememberedLater: true,
        expectedLocalDay: "2026-03-31",
        expectedEarlierKey: "2026-03",
      },
      {
        id: "window-first-day-remembered",
        occurred: "2026-05-15T10:01:00Z",
        refersTo: { from: "2026-03-28", through: "2026-04-01" },
        expectedBucket: "selected",
        expectedRememberedLater: true,
        expectedLocalDay: "2026-04-01",
      },
      {
        id: "window-last-day-remembered",
        occurred: "2026-05-15T10:02:00Z",
        refersTo: { from: "2026-04-29", through: "2026-04-30" },
        expectedBucket: "selected",
        expectedRememberedLater: true,
        expectedLocalDay: "2026-04-30",
      },
      {
        id: "window-same-day-refers-to",
        occurred: "2026-04-12T10:00:00Z",
        refersTo: { from: "2026-04-10", through: "2026-04-12" },
        expectedBucket: "selected",
        expectedRememberedLater: false,
        expectedLocalDay: "2026-04-12",
      },
      {
        id: "window-plain-no-refers-to",
        occurred: "2026-04-18T10:00:00Z",
        expectedBucket: "selected",
        expectedRememberedLater: false,
        expectedLocalDay: "2026-04-18",
      },
      {
        id: "after-window-no-refers-to",
        occurred: "2026-05-01T10:00:00Z",
        expectedBucket: "ignored",
        expectedRememberedLater: false,
        expectedLocalDay: "2026-05-01",
      },
      {
        id: "after-window-refers-to",
        occurred: "2026-05-15T10:03:00Z",
        refersTo: { from: "2026-04-30", through: "2026-05-01" },
        expectedBucket: "ignored",
        expectedRememberedLater: true,
        expectedLocalDay: "2026-05-01",
      },
      {
        id: "at-cutoff-remembered",
        occurred: "2026-05-15T12:00:00Z",
        refersTo: { from: "2026-04-15", through: "2026-04-15" },
        expectedBucket: "selected",
        expectedRememberedLater: true,
        expectedLocalDay: "2026-04-15",
      },
      {
        id: "after-cutoff-remembered",
        occurred: "2026-05-15T12:00:01Z",
        refersTo: { from: "2026-04-16", through: "2026-04-16" },
        expectedBucket: "ignored",
        expectedRememberedLater: true,
        expectedLocalDay: "2026-04-16",
      },
      {
        id: "before-window-plain-not-remembered",
        occurred: "2026-03-20T10:00:00Z",
        expectedBucket: "ignored",
        expectedRememberedLater: false,
        expectedLocalDay: "2026-03-20",
      },
    ];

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
      relationship: {
        ...defaultCombinedRelationshipSettings,
        timeZone: "UTC",
        chapterLength: "monthly",
        clock: () => new Date("2026-05-15T12:00:00Z"),
      },
    });

    await pushBatchInProcess(cli, base.wiki, {
      version: 1,
      source: "reflection",
      window: {
        from: "2026-03-01T00:00:00Z",
        through: "2026-05-16T00:00:00Z",
      },
      records: ["person_ada"],
      items: cases.map((entry) => ({
        id: entry.id,
        kind: "own-words",
        record: "person_ada",
        locator: `reflection:${entry.id}`,
        occurred: entry.occurred,
        ...(entry.refersTo === undefined ? {} : { refersTo: entry.refersTo }),
        text: `Text for ${entry.id}.`,
      })),
    });

    const plan = readObject(
      await runChapterPlanInProcess(cli, base.wiki),
      "classPlan",
      (record) => record,
    );
    const expectedSelected = cases.filter(
      (entry) => entry.expectedBucket === "selected",
    );
    const expectedEarlier = cases.filter(
      (entry) => entry.expectedBucket === "earlier",
    );
    const expectedRememberedCount = expectedSelected.filter(
      (entry) => entry.expectedRememberedLater,
    ).length;

    expect(plan["reflections"]).toBe(expectedSelected.length);
    expect(plan["rememberedLater"]).toBe(expectedRememberedCount);
    expect(plan["provenanceStem"]).toContain(
      `reflections ${String(expectedSelected.length)}; remembered later ${String(expectedRememberedCount)}; coverage gaps`,
    );
    expect(plan["items"]).toEqual(
      expectedSelected
        .map((entry) => ({
          localDay: entry.expectedLocalDay,
          source: "reflection",
          channel: null,
          kind: "own-words",
          locator: `reflection:${entry.id}`,
          isNew: true,
          late: false,
          rememberedLater: entry.expectedRememberedLater,
          text: `Text for ${entry.id}.`,
        }))
        .toSorted((left, right) =>
          left.localDay < right.localDay
            ? -1
            : left.localDay > right.localDay
              ? 1
              : left.locator < right.locator
                ? -1
                : 1,
        ),
    );
    expect(plan["forEarlierChapters"]).toEqual(
      expectedEarlier.map((entry) => ({
        chapterKey: entry.expectedEarlierKey,
        localDay: entry.expectedLocalDay,
        source: "reflection",
        channel: null,
        kind: "own-words",
        locator: `reflection:${entry.id}`,
        isNew: true,
        late: false,
        rememberedLater: true,
        text: `Text for ${entry.id}.`,
      })),
    );
  });
});

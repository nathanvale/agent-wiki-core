import { describe, expect, test } from "bun:test";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  oracleBasis,
  oracleEmptyPlanFields,
  oracleItemFingerprint,
  planInProcess,
  pushBatchInProcess,
  recordedChapter,
  runChapterPlanInProcess,
} from "./support/chapter-plan.ts";
import { firstStoreId, newStateHome } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import {
  recordedRelationshipWiki,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";

function addDaysUtc(isoDay: string, delta: number): string {
  const [year, month, day] = isoDay.split("-").map(Number);
  const shifted = new Date(
    Date.UTC(year ?? 0, (month ?? 1) - 1, (day ?? 1) + delta),
  );
  return shifted.toISOString().slice(0, 10);
}

function oraclePeriodEndAfter(
  previousLastLocalDate: string,
  chapterLength: "monthly" | "quarterly",
): string {
  const dayAfter = addDaysUtc(previousLastLocalDate, 1);
  const year = Number.parseInt(dayAfter.slice(0, 4), 10);
  const month = Number.parseInt(dayAfter.slice(5, 7), 10);
  const day = Number.parseInt(dayAfter.slice(8, 10), 10);
  if (chapterLength === "monthly") {
    const endYear = day === 1 ? year : month === 12 ? year + 1 : year;
    const endMonth = day === 1 ? month : (month % 12) + 1;
    const lastDay = new Date(Date.UTC(endYear, endMonth, 0)).getUTCDate();
    return `${String(endYear).padStart(4, "0")}-${String(endMonth).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  }
  const quarterStart = Math.floor((month - 1) / 3) * 3 + 1;
  const isQuarterStart = day === 1 && month === quarterStart;
  const targetStartMonth = isQuarterStart
    ? quarterStart
    : quarterStart + 3 > 12
      ? 1
      : quarterStart + 3;
  const targetYear = !isQuarterStart && quarterStart + 3 > 12 ? year + 1 : year;
  const endMonth = targetStartMonth + 2;
  const lastDay = new Date(Date.UTC(targetYear, endMonth, 0)).getUTCDate();
  return `${String(targetYear).padStart(4, "0")}-${String(endMonth).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
}

function chatInteraction(
  id: string,
  occurred: string,
): {
  readonly id: string;
  readonly kind: "interaction";
  readonly record: "person_ada";
  readonly channel: "direct";
  readonly locator: string;
  readonly occurred: string;
} {
  return {
    id,
    kind: "interaction",
    record: "person_ada",
    channel: "direct",
    locator: `chat:${id}`,
    occurred,
  };
}

function planChatItem(localDay: string, id: string) {
  return {
    localDay,
    source: "chat",
    channel: "direct",
    kind: "interaction",
    locator: `chat:${id}`,
    isNew: false,
    late: false,
    rememberedLater: false,
  };
}

const reflectionQuestions = [
  "What time together or in-person moments happened in this window that no connector logged?",
  "What was one warm or connecting moment between you?",
  "Is anything unresolved or waiting on either of you?",
] as const;

describe("spec D check 2: irregular chapter windows read skipped days", () => {
  test("case 1: approved January 2026 switched to quarterly on 15 May reads Feb and Mar through today with due false", async () => {
    const afterJanuary = await writeRecordedBlocks([
      recordedChapter({
        key: "2026-01 January",
        heading: "2026-01 January · Winter seed list",
        summaryLine:
          "1 Jan to 31 Jan 2026 · 12 texts · no gaps · approved by Ada",
        window: "2026-01-01 to 2026-01-31 Europe/Lisbon",
        approved: "2026-02-02 by Ada",
        appearance: "approved",
      }),
    ]);

    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: afterJanuary.stateHome },
      ingestion: true,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        chapterLength: "quarterly",
        clock: () => new Date("2026-05-15T12:00:00Z"),
      },
    });
    await pushBatchInProcess(cli, afterJanuary.wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-02-01T00:00:00Z",
        through: "2026-05-15T00:00:00+01:00",
      },
      records: ["person_ada"],
      items: [
        chatInteraction("feb-1", "2026-02-10T10:00:00Z"),
        chatInteraction("mar-1", "2026-03-18T11:00:00Z"),
      ],
    });

    const febFp = oracleItemFingerprint(
      chatInteraction("feb-1", "2026-02-10T10:00:00Z"),
    );
    const marFp = oracleItemFingerprint(
      chatInteraction("mar-1", "2026-03-18T11:00:00Z"),
    );
    const mailGapFromMs = String(Date.parse("2026-02-01T00:00:00Z"));
    const mailGapThroughMs = String(Date.parse("2026-05-15T00:00:00+01:00"));
    const evidenceBasis = oracleBasis([
      "chapter-evidence/v1",
      firstStoreId,
      "person_ada",
      "Europe/Lisbon",
      "2026-02-01",
      "2026-05-15",
      "2",
      [["chat", "mail", "reflection"], "reflection", ["chat", "mail"]],
      [
        ["chat", "feb-1", febFp, false],
        ["chat", "mar-1", marFp, false],
      ],
      [["mail", mailGapFromMs, mailGapThroughMs]],
    ]);

    expect(await runChapterPlanInProcess(cli, afterJanuary.wiki)).toEqual({
      window: {
        firstLocalDate: "2026-02-01",
        lastLocalDate: "2026-05-15",
        timeZone: "Europe/Lisbon",
      },
      chapterKey: "2026-02",
      due: false,
      dueOn: "2026-07-01",
      chapterLength: "quarterly",
      skippedSpan: null,
      summaryNow: "Ada coordinates community garden plots.",
      cutoff: "2026-05-15T13:00:00+01:00",
      counted: [{ count: 2, name: "texts" }],
      contactEpisodes: {
        written: 2,
        other: 0,
        byChannel: [{ channel: "direct", class: "written", count: 2 }],
      },
      coverageGaps: [
        {
          source: "mail",
          firstLocalDate: "2026-02-01",
          lastLocalDate: "2026-05-14",
        },
      ],
      items: [
        planChatItem("2026-02-10", "feb-1"),
        planChatItem("2026-03-18", "mar-1"),
      ],
      questions: [...reflectionQuestions],
      readThrough: 2,
      evidenceBasis,
      summaryStem: "1 Feb to 15 May 2026 so far · 2 texts · 1 gap",
      provenanceStem: `window 2026-02-01 to 2026-05-15 Europe/Lisbon; counted 2 texts; written episodes 2; other episodes 0; reflections 0; coverage gaps mail 2026-02-01 to 2026-05-14; read-through 2; evidence basis ${evidenceBasis}`,
    });
  });

  test("case 2: monthly hand-kept 2026-04-03 to 2026-04-20 on 15 June reads 2026-04-21 to 2026-05-31 and counts late April items", async () => {
    const handKeptWiki = recordedRelationshipWiki({
      relationship: [
        "### 2026-04 April · Hand-kept April note",
        "",
        "3 Apr to 20 Apr 2026 · approved by Ada",
        "",
        "- Observed: We pruned the apple tree together.",
      ].join("\n"),
    });
    const stateHome = newStateHome();
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        chapterLength: "monthly",
        clock: () => new Date("2026-06-15T12:00:00Z"),
      },
    });
    await pushBatchInProcess(cli, handKeptWiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-04-21T00:00:00+01:00",
        through: "2026-06-01T00:00:00+01:00",
      },
      records: ["person_ada"],
      items: [
        chatInteraction("apr-24", "2026-04-24T09:00:00+01:00"),
        chatInteraction("may-10", "2026-05-10T15:00:00+01:00"),
      ],
    });

    const aprFp = oracleItemFingerprint(
      chatInteraction("apr-24", "2026-04-24T09:00:00+01:00"),
    );
    const mayFp = oracleItemFingerprint(
      chatInteraction("may-10", "2026-05-10T15:00:00+01:00"),
    );
    const mailGapFromMs = String(Date.parse("2026-04-21T00:00:00+01:00"));
    const mailGapThroughMs = String(Date.parse("2026-06-01T00:00:00+01:00"));
    const evidenceBasis = oracleBasis([
      "chapter-evidence/v1",
      firstStoreId,
      "person_ada",
      "Europe/Lisbon",
      "2026-04-21",
      "2026-05-31",
      "2",
      [["chat", "mail", "reflection"], "reflection", ["chat", "mail"]],
      [
        ["chat", "apr-24", aprFp, false],
        ["chat", "may-10", mayFp, false],
      ],
      [["mail", mailGapFromMs, mailGapThroughMs]],
    ]);

    expect(await runChapterPlanInProcess(cli, handKeptWiki)).toEqual({
      window: {
        firstLocalDate: "2026-04-21",
        lastLocalDate: "2026-05-31",
        timeZone: "Europe/Lisbon",
      },
      chapterKey: "2026-04",
      due: true,
      dueOn: "2026-06-01",
      chapterLength: "monthly",
      skippedSpan: null,
      summaryNow: "Ada coordinates community garden plots.",
      cutoff: "2026-06-15T13:00:00+01:00",
      counted: [{ count: 2, name: "texts" }],
      contactEpisodes: {
        written: 2,
        other: 0,
        byChannel: [{ channel: "direct", class: "written", count: 2 }],
      },
      coverageGaps: [
        {
          source: "mail",
          firstLocalDate: "2026-04-21",
          lastLocalDate: "2026-05-31",
        },
      ],
      items: [
        planChatItem("2026-04-24", "apr-24"),
        planChatItem("2026-05-10", "may-10"),
      ],
      questions: [...reflectionQuestions],
      readThrough: 2,
      evidenceBasis,
      summaryStem: "21 Apr to 31 May 2026 · 2 texts · 1 gap",
      provenanceStem: `window 2026-04-21 to 2026-05-31 Europe/Lisbon; counted 2 texts; written episodes 2; other episodes 0; reflections 0; coverage gaps mail 2026-04-21 to 2026-05-31; read-through 2; evidence basis ${evidenceBasis}`,
    });
  });

  test("case 3: chapter applied before due on 14 March gives 2026-03-15 to 2026-04-30 on 2 May, and case 4 preserves calendar alignment and 183-day catch-up", async () => {
    const earlyMarch = await writeRecordedBlocks([
      recordedChapter({
        key: "2026-03 March",
        heading: "2026-03 March · Early March closing",
        summaryLine:
          "1 Mar to 14 Mar 2026 · 12 texts · no gaps · approved by Ada",
        window: "2026-03-01 to 2026-03-14 Europe/Lisbon",
        approved: "2026-03-14 by Ada",
        appearance: "approved",
      }),
    ]);

    expect(
      await planInProcess({
        ...earlyMarch,
        clock: "2026-05-02T12:00:00Z",
        chapterLength: "monthly",
      }),
    ).toEqual({
      window: {
        firstLocalDate: "2026-03-15",
        lastLocalDate: "2026-04-30",
        timeZone: "Europe/Lisbon",
      },
      chapterKey: "2026-03",
      due: true,
      dueOn: "2026-05-01",
      chapterLength: "monthly",
      skippedSpan: null,
      summaryNow: "Ada coordinates community garden plots.",
      cutoff: "2026-05-02T13:00:00+01:00",
      ...oracleEmptyPlanFields({
        firstLocalDate: "2026-03-15",
        lastLocalDate: "2026-04-30",
        timeZone: "Europe/Lisbon",
        gapFirstLocalDate: "2026-03-15",
        gapLastLocalDate: "2026-04-30",
        gapFromIso: "2026-03-15T00:00:00Z",
        gapThroughIso: "2026-05-01T00:00:00+01:00",
        summaryDates: "15 Mar to 30 Apr 2026",
      }),
    });

    const calendarAligned = await writeRecordedBlocks([
      recordedChapter({
        key: "2026-03 March",
        heading: "2026-03 March · Full March",
        summaryLine:
          "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada",
        window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
        approved: "2026-04-02 by Ada",
        appearance: "approved",
      }),
    ]);
    expect(
      await planInProcess({
        ...calendarAligned,
        clock: "2026-05-15T12:00:00Z",
        chapterLength: "monthly",
      }),
    ).toEqual({
      window: {
        firstLocalDate: "2026-04-01",
        lastLocalDate: "2026-04-30",
        timeZone: "Europe/Lisbon",
      },
      chapterKey: "2026-04",
      due: true,
      dueOn: "2026-05-01",
      chapterLength: "monthly",
      skippedSpan: null,
      summaryNow: "Ada coordinates community garden plots.",
      cutoff: "2026-05-15T13:00:00+01:00",
      ...oracleEmptyPlanFields({
        firstLocalDate: "2026-04-01",
        lastLocalDate: "2026-04-30",
        timeZone: "Europe/Lisbon",
        gapFirstLocalDate: "2026-04-01",
        gapLastLocalDate: "2026-04-30",
        gapFromIso: "2026-04-01T00:00:00+01:00",
        gapThroughIso: "2026-05-01T00:00:00+01:00",
        summaryDates: "1 Apr to 30 Apr 2026",
      }),
    });

    const beyondLookback = recordedRelationshipWiki({
      relationship: [
        "### 2025-09 September · Mid-September hand-kept",
        "",
        "1 Sep to 15 Sep 2025 · approved by Ada",
        "",
        "- Observed: We gathered late beans.",
      ].join("\n"),
    });
    expect(
      await planInProcess({
        wiki: beyondLookback,
        stateHome: newStateHome(),
        clock: "2026-05-15T12:00:00Z",
        chapterLength: "monthly",
      }),
    ).toEqual({
      window: {
        firstLocalDate: "2025-11-01",
        lastLocalDate: "2025-11-30",
        timeZone: "Europe/Lisbon",
      },
      chapterKey: "2025-11",
      due: true,
      dueOn: "2025-12-01",
      chapterLength: "monthly",
      skippedSpan: {
        firstLocalDate: "2025-09-16",
        lastLocalDate: "2025-10-31",
      },
      summaryNow: "Ada coordinates community garden plots.",
      cutoff: "2026-05-15T13:00:00+01:00",
      ...oracleEmptyPlanFields({
        firstLocalDate: "2025-11-01",
        lastLocalDate: "2025-11-30",
        timeZone: "Europe/Lisbon",
        gapFirstLocalDate: "2025-11-01",
        gapLastLocalDate: "2025-11-30",
        gapFromIso: "2025-11-01T00:00:00Z",
        gapThroughIso: "2025-12-01T00:00:00Z",
        summaryDates: "1 Nov to 30 Nov 2025",
        skipped: "2025-09-16 to 2025-10-31",
      }),
    });
  });

  test("generated matrix: every previous window end across months, leap years, year boundaries and lengths leaves zero unread days", async () => {
    const previousEnds = [
      {
        prevEnd: "2024-01-20",
        heading: "2024-01 January",
        friendly: "1 Jan to 20 Jan 2024",
      },
      {
        prevEnd: "2024-01-31",
        heading: "2024-01 January",
        friendly: "1 Jan to 31 Jan 2024",
      },
      {
        prevEnd: "2025-11-30",
        heading: "2025-11 November",
        friendly: "1 Nov to 30 Nov 2025",
      },
      {
        prevEnd: "2025-12-15",
        heading: "2025-12 December",
        friendly: "1 Dec to 15 Dec 2025",
      },
      {
        prevEnd: "2026-01-20",
        heading: "2026-01 January",
        friendly: "1 Jan to 20 Jan 2026",
      },
      {
        prevEnd: "2026-03-31",
        heading: "2026-03 March",
        friendly: "1 Mar to 31 Mar 2026",
      },
      {
        prevEnd: "2026-04-20",
        heading: "2026-04 April",
        friendly: "3 Apr to 20 Apr 2026",
      },
      {
        prevEnd: "2026-06-30",
        heading: "2026-06 June",
        friendly: "1 Jun to 30 Jun 2026",
      },
    ] as const;
    const lengths = ["monthly", "quarterly"] as const;
    const stateHome = newStateHome();

    for (const entry of previousEnds) {
      const wiki = recordedRelationshipWiki({
        relationship: [
          `### ${entry.heading} · Baseline chapter`,
          "",
          `${entry.friendly} · approved by Ada`,
          "",
          "- Observed: We checked in.",
        ].join("\n"),
      });
      for (const chapterLength of lengths) {
        const expectedFirst = addDaysUtc(entry.prevEnd, 1);
        const expectedLast = oraclePeriodEndAfter(entry.prevEnd, chapterLength);
        const clockDay = addDaysUtc(expectedLast, 5);
        const data = readObject(
          await planInProcess({
            wiki,
            stateHome,
            clock: `${clockDay}T12:00:00Z`,
            chapterLength,
            timeZone: "UTC",
          }),
          `plan ${entry.prevEnd} ${chapterLength}`,
          (record) => record,
        );
        const window = readObject(
          data["window"],
          "plan.window",
          (record) => record,
        );
        expect(window["firstLocalDate"]).toBe(expectedFirst);
        expect(window["lastLocalDate"]).toBe(expectedLast);
        expect(data["chapterKey"]).toBe(expectedFirst.slice(0, 7));
        expect(data["due"]).toBe(true);
        expect(data["dueOn"]).toBe(addDaysUtc(expectedLast, 1));
        expect(data["skippedSpan"]).toBeNull();
      }
    }
  });
});

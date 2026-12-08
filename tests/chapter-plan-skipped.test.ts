import { describe, expect, test } from "bun:test";
import {
  oracleEmptyPlanFields,
  planInProcess,
  recordedChapter,
} from "./support/chapter-plan.ts";
import { runConsumerCli } from "./support/family-wiki.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import {
  approvedChapterPlainWith,
  chapterFields,
  checkRecordedBlocks,
  recordedRelationshipWiki,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const realProcessTimeout = testTimeoutForCommands(5);

function addDaysUtc(isoDay: string, delta: number): string {
  const [year, month, day] = isoDay.split("-").map(Number);
  const date = new Date(
    Date.UTC(year ?? 0, (month ?? 1) - 1, (day ?? 1) + delta),
  );
  return date.toISOString().slice(0, 10);
}

function daysBetweenUtc(earlier: string, later: string): number {
  const start = Date.parse(`${earlier}T00:00:00.000Z`);
  const end = Date.parse(`${later}T00:00:00.000Z`);
  return Math.round((end - start) / 86_400_000);
}

describe("spec D check 2: skipped spans, provenance parser and lookback invariants", () => {
  test(
    "skips beyond 183 days for September 2025, validates skipped in family check, and runs as a real process with fixed clock",
    async () => {
      const afterSeptember = await writeRecordedBlocks([
        recordedChapter({
          key: "2025-09 September",
          heading: "2025-09 September · Harvest finished",
          summaryLine:
            "1 Sep to 30 Sep 2025 · 12 texts · no gaps · approved by Ada",
          window: "2025-09-01 to 2025-09-30 Europe/Lisbon",
          approved: "2025-10-02 by Ada",
          appearance: "approved",
        }),
      ]);
      const expectedSkippedPlan = {
        window: {
          firstLocalDate: "2025-11-01",
          lastLocalDate: "2025-11-30",
          timeZone: "Europe/Lisbon",
        },
        chapterKey: "2025-11",
        windowLabel: "2025-11 November",
        due: true,
        dueOn: "2025-12-01",
        chapterLength: "monthly",
        skippedSpan: {
          firstLocalDate: "2025-10-01",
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
          skipped: "2025-10-01 to 2025-10-31",
          danglingLocators: [{ chapterKey: "2025-09", count: 1 }],
        }),
        foldDue: ["2025-09"],
        volumeStems: [
          {
            volumeKey: "2025",
            foldedChapters: ["2025-09"],
            titlePrefix: "2025 · volume, 1 chapter",
            summaryStem:
              "1 Jan to 31 Dec 2025 · 1 approved chapter folded on 15 May 2026.",
            provenancePrefix: "foldedChapters 2025-09",
          },
        ],
      };

      expect(
        await planInProcess({
          ...afterSeptember,
          clock: "2026-05-15T12:00:00Z",
          chapterLength: "monthly",
        }),
      ).toEqual(expectedSkippedPlan);

      const realRun = runConsumerCli(
        [
          "chapter",
          "plan",
          "--wiki",
          afterSeptember.wiki,
          "--record",
          "person_ada",
        ],
        realProcessTimeout,
        {
          XDG_STATE_HOME: afterSeptember.stateHome,
          FIXTURE_WIKI_INGESTION: "on",
          FIXTURE_WIKI_RELATIONSHIP: "on",
          FIXTURE_WIKI_CLOCK: "2026-05-15T12:00:00Z",
          FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
        },
      );
      expect(realRun.exitCode, realRun.envelope.message).toBe(0);
      expect(realRun.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
      expect(realRun.envelope.result.data).toEqual(expectedSkippedPlan);

      const validSkippedFindings = await checkRecordedBlocks([
        recordedChapter({
          key: "2025-11 November",
          heading: "2025-11 November · Back after October",
          summaryLine:
            "1 Nov to 30 Nov 2025 · 12 texts · no gaps · approved by Ada",
          window: "2025-11-01 to 2025-11-30 Europe/Lisbon",
          skipped: "2025-10-01 to 2025-10-31",
          approved: "2025-12-02 by Ada",
          appearance: "approved",
        }),
      ]);
      expect(validSkippedFindings).toEqual([]);

      const malformedSkippedFindings = await checkRecordedBlocks([
        recordedChapter({
          key: "2025-11 November",
          heading: "2025-11 November · Reversed skipped span",
          summaryLine:
            "1 Nov to 30 Nov 2025 · 12 texts · no gaps · approved by Ada",
          window: "2025-11-01 to 2025-11-30 Europe/Lisbon",
          skipped: "2025-10-31 to 2025-10-01",
          approved: "2025-12-02 by Ada",
          appearance: "approved",
        }),
      ]);
      expect(malformedSkippedFindings.map((finding) => finding.kind)).toEqual([
        "shape-provenance-malformed",
      ]);

      const outOfOrderFields = chapterFields({
        window: "2025-11-01 to 2025-11-30 Europe/Lisbon",
        counted: "12 texts",
        writtenEpisodes: "2",
        otherEpisodes: "0",
        reflections: "0",
        approved: "2025-12-02 by Ada",
      }).replace(
        "counted 12 texts; ",
        "counted 12 texts; skipped 2025-10-01 to 2025-10-31; ",
      );
      const outOfOrderFindings = await checkRecordedBlocks([
        {
          key: "2025-11 November",
          plain: approvedChapterPlainWith(
            "2025-11 November · Skipped out of order",
            "1 Nov to 30 Nov 2025 · 12 texts · no gaps · approved by Ada",
          ),
          appearance: "approved",
          fields: outOfOrderFields,
        },
      ]);
      expect(outOfOrderFindings.map((finding) => finding.kind)).toEqual([
        "shape-provenance-order",
      ]);
    },
    realProcessTimeout,
  );

  test("generated matrix pins 183/184-day lookback, leap-year and due-boundary invariants across lengths and zones", async () => {
    const wiki = recordedRelationshipWiki();
    const stateHome = newStateHome();

    const octoberWiki = recordedRelationshipWiki({
      relationship: [
        "### 2025-09 September · September baseline",
        "",
        "1 Sep to 30 Sep 2025 · approved by Ada",
        "",
        "- Observed: We planted winter garlic.",
      ].join("\n"),
    });
    expect(daysBetweenUtc("2025-10-31", "2026-05-02")).toBe(183);
    expect(daysBetweenUtc("2025-10-31", "2026-05-03")).toBe(184);

    const at183 = await planInProcess({
      wiki: octoberWiki,
      stateHome,
      clock: "2026-05-02T12:00:00Z",
      chapterLength: "monthly",
      timeZone: "UTC",
    });
    expect(at183).toEqual({
      window: {
        firstLocalDate: "2025-10-01",
        lastLocalDate: "2025-10-31",
        timeZone: "UTC",
      },
      chapterKey: "2025-10",
      windowLabel: "2025-10 October",
      due: true,
      dueOn: "2025-11-01",
      chapterLength: "monthly",
      skippedSpan: null,
      summaryNow: "Ada coordinates community garden plots.",
      cutoff: "2026-05-02T12:00:00Z",
      ...oracleEmptyPlanFields({
        firstLocalDate: "2025-10-01",
        lastLocalDate: "2025-10-31",
        timeZone: "UTC",
        gapFirstLocalDate: "2025-10-01",
        gapLastLocalDate: "2025-10-31",
        gapFromIso: "2025-10-01T00:00:00Z",
        gapThroughIso: "2025-11-01T00:00:00Z",
        summaryDates: "1 Oct to 31 Oct 2025",
      }),
    });

    const at184 = await planInProcess({
      wiki: octoberWiki,
      stateHome,
      clock: "2026-05-03T12:00:00Z",
      chapterLength: "monthly",
      timeZone: "UTC",
    });
    expect(at184).toEqual({
      window: {
        firstLocalDate: "2025-11-01",
        lastLocalDate: "2025-11-30",
        timeZone: "UTC",
      },
      chapterKey: "2025-11",
      windowLabel: "2025-11 November",
      due: true,
      dueOn: "2025-12-01",
      chapterLength: "monthly",
      skippedSpan: {
        firstLocalDate: "2025-10-01",
        lastLocalDate: "2025-10-31",
      },
      summaryNow: "Ada coordinates community garden plots.",
      cutoff: "2026-05-03T12:00:00Z",
      ...oracleEmptyPlanFields({
        firstLocalDate: "2025-11-01",
        lastLocalDate: "2025-11-30",
        timeZone: "UTC",
        gapFirstLocalDate: "2025-11-01",
        gapLastLocalDate: "2025-11-30",
        gapFromIso: "2025-11-01T00:00:00Z",
        gapThroughIso: "2025-12-01T00:00:00Z",
        summaryDates: "1 Nov to 30 Nov 2025",
        skipped: "2025-10-01 to 2025-10-31",
      }),
    });

    const leapFebWiki = recordedRelationshipWiki({
      relationship: [
        "### 2024-01 January · Leap year start",
        "",
        "1 Jan to 31 Jan 2024 · approved by Ada",
        "",
        "- Observed: We planned the spring beds.",
      ].join("\n"),
    });
    const onLeapEndDay = await planInProcess({
      wiki: leapFebWiki,
      stateHome,
      clock: "2024-02-29T23:30:00Z",
      chapterLength: "monthly",
      timeZone: "UTC",
    });
    expect(onLeapEndDay).toEqual({
      window: {
        firstLocalDate: "2024-02-01",
        lastLocalDate: "2024-02-29",
        timeZone: "UTC",
      },
      chapterKey: "2024-02",
      windowLabel: "2024-02 February",
      due: false,
      dueOn: "2024-03-01",
      chapterLength: "monthly",
      skippedSpan: null,
      summaryNow: "Ada coordinates community garden plots.",
      cutoff: "2024-02-29T23:30:00Z",
      ...oracleEmptyPlanFields({
        firstLocalDate: "2024-02-01",
        lastLocalDate: "2024-02-29",
        timeZone: "UTC",
        gapFirstLocalDate: "2024-02-01",
        gapLastLocalDate: "2024-02-28",
        gapFromIso: "2024-02-01T00:00:00Z",
        gapThroughIso: "2024-02-29T00:00:00Z",
        summaryDates: "1 Feb to 29 Feb 2024 so far",
      }),
    });

    const onDayAfterLeapEnd = await planInProcess({
      wiki: leapFebWiki,
      stateHome,
      clock: "2024-03-01T00:00:00Z",
      chapterLength: "monthly",
      timeZone: "UTC",
    });
    expect(onDayAfterLeapEnd).toEqual({
      window: {
        firstLocalDate: "2024-02-01",
        lastLocalDate: "2024-02-29",
        timeZone: "UTC",
      },
      chapterKey: "2024-02",
      windowLabel: "2024-02 February",
      due: true,
      dueOn: "2024-03-01",
      chapterLength: "monthly",
      skippedSpan: null,
      summaryNow: "Ada coordinates community garden plots.",
      cutoff: "2024-03-01T00:00:00Z",
      ...oracleEmptyPlanFields({
        firstLocalDate: "2024-02-01",
        lastLocalDate: "2024-02-29",
        timeZone: "UTC",
        gapFirstLocalDate: "2024-02-01",
        gapLastLocalDate: "2024-02-29",
        gapFromIso: "2024-02-01T00:00:00Z",
        gapThroughIso: "2024-03-01T00:00:00Z",
        summaryDates: "1 Feb to 29 Feb 2024",
      }),
    });

    const sampleClocks = [
      "2024-03-01T12:00:00Z",
      "2025-01-01T12:00:00Z",
      "2026-05-15T12:00:00Z",
      "2026-12-31T23:30:00Z",
    ] as const;
    const zones = ["UTC", "Europe/Lisbon", "Australia/Sydney"] as const;
    const lengths = ["monthly", "quarterly"] as const;

    for (const clock of sampleClocks) {
      for (const timeZone of zones) {
        for (const chapterLength of lengths) {
          const data = readObject(
            await planInProcess({
              wiki,
              stateHome,
              clock,
              timeZone,
              chapterLength,
            }),
            "plan",
            (record) => record,
          );
          const window = readObject(
            data["window"],
            "plan.window",
            (record) => record,
          );
          const first = String(window["firstLocalDate"]);
          const last = String(window["lastLocalDate"]);
          const dueOn = String(data["dueOn"]);
          const cutoff = String(data["cutoff"]);
          const today = cutoff.slice(0, 10);

          expect(data["skippedSpan"]).toBeNull();
          expect(data["due"]).toBe(true);
          expect(data["chapterKey"]).toBe(first.slice(0, 7));
          expect(dueOn).toBe(addDaysUtc(last, 1));
          expect(daysBetweenUtc(last, today)).toBeGreaterThanOrEqual(1);
          expect(daysBetweenUtc(last, today)).toBeLessThanOrEqual(183);
          const previousEnd = addDaysUtc(first, -1);
          expect(daysBetweenUtc(previousEnd, today)).toBeGreaterThan(183);
          expect(Date.parse(cutoff)).toBe(Date.parse(clock));
        }
      }
    }
  });
});

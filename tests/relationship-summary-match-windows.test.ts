import { describe, expect, test } from "bun:test";
import {
  chapterFields,
  checkRecordedBlocks,
} from "./support/relationship-recorded.ts";

function approvedChapter(heading: string, summaryLine: string): string {
  return [
    `### ${heading}`,
    "",
    summaryLine,
    "",
    "- Observed: We met twice for coffee after the August mix-up.",
  ].join("\n");
}

function draftChapter(heading: string, summaryLine: string): string {
  return [
    `### ${heading}`,
    "",
    summaryLine,
    "Suggested moment: Planning the winter seed swap",
    "Recalled ideas from Hold Me Tight: Name the cycle / Stay reachable / Repair early",
    "",
    "- Observed: We checked in twice about the winter roster.",
  ].join("\n");
}

describe("spec C check 4: summary match generated matrix", () => {
  test("generated matrix over calendar months, leap-year February, quarters, drafts and counted folding holds", async () => {
    const calendarCases = [
      {
        key: "2024-02 February",
        firstIso: "2024-02-01",
        lastIso: "2024-02-29",
        shortLastIso: "2024-02-28",
        friendly: "1 Feb to 29 Feb 2024",
        shortFriendly: "1 Feb to 28 Feb 2024",
        draftFirstFriendly: "1 Feb to 1 Feb 2024 so far",
        draftClose: "1 Mar",
      },
      {
        key: "2026-02 February",
        firstIso: "2026-02-01",
        lastIso: "2026-02-28",
        shortLastIso: "2026-02-27",
        friendly: "1 Feb to 28 Feb 2026",
        shortFriendly: "1 Feb to 27 Feb 2026",
        draftFirstFriendly: "1 Feb to 1 Feb 2026 so far",
        draftClose: "1 Mar",
      },
      {
        key: "2026-01 Q1 Jan to Mar",
        firstIso: "2026-01-01",
        lastIso: "2026-03-31",
        shortLastIso: "2026-03-30",
        friendly: "1 Jan to 31 Mar 2026",
        shortFriendly: "1 Jan to 30 Mar 2026",
        draftFirstFriendly: "1 Jan to 1 Jan 2026 so far",
        draftClose: "1 Apr",
      },
      {
        key: "2026-04 Q2 Apr to Jun",
        firstIso: "2026-04-01",
        lastIso: "2026-06-30",
        shortLastIso: "2026-06-29",
        friendly: "1 Apr to 30 Jun 2026",
        shortFriendly: "1 Apr to 29 Jun 2026",
        draftFirstFriendly: "1 Apr to 1 Apr 2026 so far",
        draftClose: "1 Jul",
      },
      {
        key: "2026-07 Q3 Jul to Sep",
        firstIso: "2026-07-01",
        lastIso: "2026-09-30",
        shortLastIso: "2026-09-29",
        friendly: "1 Jul to 30 Sep 2026",
        shortFriendly: "1 Jul to 29 Sep 2026",
        draftFirstFriendly: "1 Jul to 1 Jul 2026 so far",
        draftClose: "1 Oct",
      },
      {
        key: "2026-10 Q4 Oct to Dec",
        firstIso: "2026-10-01",
        lastIso: "2026-12-31",
        shortLastIso: "2026-12-30",
        friendly: "1 Oct to 31 Dec 2026",
        shortFriendly: "1 Oct to 30 Dec 2026",
        draftFirstFriendly: "1 Oct to 1 Oct 2026 so far",
        draftClose: "1 Jan",
      },
    ] as const;

    for (const entry of calendarCases) {
      const exactApproved = await checkRecordedBlocks([
        {
          key: entry.key,
          plain: approvedChapter(
            `${entry.key} · Calendar check`,
            `${entry.friendly} · 5 texts · no gaps · approved by Ada`,
          ),
          appearance: "approved",
          fields: chapterFields({
            window: `${entry.firstIso} to ${entry.lastIso} Europe/Lisbon`,
            counted: "5 texts",
          }),
        },
      ]);
      expect(exactApproved, `exact approved: ${entry.key}`).toEqual([]);

      const shortApproved = await checkRecordedBlocks([
        {
          key: entry.key,
          plain: approvedChapter(
            `${entry.key} · Calendar check`,
            `${entry.shortFriendly} · 5 texts · no gaps · approved by Ada`,
          ),
          appearance: "approved",
          fields: chapterFields({
            window: `${entry.firstIso} to ${entry.shortLastIso} Europe/Lisbon`,
            counted: "5 texts",
          }),
        },
      ]);
      expect(
        shortApproved.map((finding) => finding.kind),
        `short approved: ${entry.key}`,
      ).toEqual(["summary-mismatch"]);

      const firstDayDraft = await checkRecordedBlocks([
        {
          key: entry.key,
          plain: draftChapter(
            `${entry.key} · draft, closes ${entry.draftClose}`,
            `${entry.draftFirstFriendly} · 5 texts · no gaps · not yet approved`,
          ),
          appearance: "draft",
          fields: chapterFields({
            window: `${entry.firstIso} to ${entry.firstIso} Europe/Lisbon`,
            counted: "5 texts",
            approved: null,
          }),
        },
      ]);
      expect(firstDayDraft, `first-day draft: ${entry.key}`).toEqual([]);

      const lastDayDraft = await checkRecordedBlocks([
        {
          key: entry.key,
          plain: draftChapter(
            `${entry.key} · draft, closes ${entry.draftClose}`,
            `${entry.friendly} so far · 5 texts · no gaps · not yet approved`,
          ),
          appearance: "draft",
          fields: chapterFields({
            window: `${entry.firstIso} to ${entry.lastIso} Europe/Lisbon`,
            counted: "5 texts",
            approved: null,
          }),
        },
      ]);
      expect(lastDayDraft, `last-day draft: ${entry.key}`).toEqual([]);
    }

    const kindPool = [
      { count: 60, name: "texts" },
      { count: 50, name: "emails" },
      { count: 40, name: "voice notes" },
      { count: 30, name: "calls" },
      { count: 20, name: "letters" },
      { count: 10, name: "cards" },
    ] as const;

    for (let kindCount = 1; kindCount <= kindPool.length; kindCount += 1) {
      const slice = kindPool.slice(0, kindCount);
      const provenanceCounted = slice
        .map((item) => `${String(item.count)} ${item.name}`)
        .join(", ");
      const head = slice
        .slice(0, 3)
        .map((item) => `${String(item.count)} ${item.name}`)
        .join(", ");
      const tailSum = slice
        .slice(3)
        .reduce((total, item) => total + item.count, 0);
      const summaryCounted =
        tailSum > 0 ? `${head} and ${String(tailSum)} other` : head;

      const matching = await checkRecordedBlocks([
        {
          key: "2026-07 Q3 Jul to Sep",
          plain: approvedChapter(
            "2026-07 Q3 Jul to Sep · Counted matrix",
            `1 Jul to 30 Sep 2026 · ${summaryCounted} · no gaps · approved by Ada`,
          ),
          appearance: "approved",
          fields: chapterFields({ counted: provenanceCounted }),
        },
      ]);
      expect(matching, `matching ${String(kindCount)} kinds`).toEqual([]);

      const wrongSummaryCounted =
        tailSum > 0
          ? `${head} and ${String(tailSum + 1)} other`
          : slice
              .map((item, index) =>
                index === 0
                  ? `${String(item.count + 1)} ${item.name}`
                  : `${String(item.count)} ${item.name}`,
              )
              .join(", ");
      const mismatched = await checkRecordedBlocks([
        {
          key: "2026-07 Q3 Jul to Sep",
          plain: approvedChapter(
            "2026-07 Q3 Jul to Sep · Counted matrix",
            `1 Jul to 30 Sep 2026 · ${wrongSummaryCounted} · no gaps · approved by Ada`,
          ),
          appearance: "approved",
          fields: chapterFields({ counted: provenanceCounted }),
        },
      ]);
      expect(
        mismatched.map((finding) => finding.kind),
        `mismatched ${String(kindCount)} kinds`,
      ).toEqual(["summary-mismatch"]);
    }
  });
});

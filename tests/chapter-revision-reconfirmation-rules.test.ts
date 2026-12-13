import { describe, expect, test } from "bun:test";
import type { SectionRead } from "../src/note-surface/rules.ts";
import { detectorSpansFor } from "../src/relationship/pattern/decisions/rules.ts";
import { reconfirmationItemsFor } from "../src/relationship/revisions/reconfirmation/rules.ts";
import { parseRelationshipSection } from "../src/relationship/section/rules.ts";
import {
  type WeeklyLogRow,
  parseLogRowId,
  parseLogRowSummaryText,
  parseWeeklyLogRelativePath,
} from "../src/relationship/weekly-log/rules.ts";
import {
  parseLocalDay,
  parseLogWeek,
  parseWeeklyLogFileKey,
} from "../src/shared/local-day/rules.ts";
import { sectionForChapter } from "./support/chapter-revision.ts";

const revisionDay = "2026-06-10";
const revisionReason = "Late reflection clarified the winter visit.";
const baseStem =
  "counted 1 text; written episodes 1; other episodes 0; reflections 0; coverage gaps none; read-through 1";

function mustBrand<T>(value: T | null, label: string): T {
  if (value === null) throw new Error(`Expected valid ${label}`);
  return value;
}

function combineSections(sections: readonly SectionRead[]): SectionRead {
  const first = sections[0];
  if (first === undefined) {
    throw new Error("Expected at least one section");
  }
  return {
    ...first,
    note: {
      ...first.note,
      blocks: sections.flatMap((section) => [...section.note.blocks]),
    },
    entries: new Map(
      sections.flatMap((section) => [...section.entries.entries()]),
    ),
  };
}

function buildCareRows(
  rows: readonly (
    | {
        readonly id: string;
        readonly date: string;
        readonly week: string;
        readonly kind: "care";
        readonly what: string;
        readonly line: number;
      }
    | {
        readonly id: string;
        readonly date: string;
        readonly week: string;
        readonly kind: "pattern-confirmed";
        readonly what: string;
        readonly refs: readonly [string, ...string[]];
        readonly chapterEvidence?: string;
        readonly line: number;
      }
  )[],
): readonly WeeklyLogRow[] {
  const file = mustBrand(
    parseWeeklyLogRelativePath("weekly-log/2026.tsv"),
    "f",
  );
  const fileKey = mustBrand(parseWeeklyLogFileKey("2026"), "fk");
  return rows.map((row): WeeklyLogRow => {
    const base = {
      id: mustBrand(parseLogRowId(row.id), row.id),
      date: mustBrand(parseLocalDay(row.date), row.date),
      week: mustBrand(parseLogWeek(row.week), row.week),
      record: "person_ada" as const,
      what: mustBrand(parseLogRowSummaryText(row.what), row.what),
      eventDate: { kind: "none" as const },
      archetype: { kind: "core" as const },
      level: "normal" as const,
      seal: { kind: "unsealed" as const },
      file,
      fileKey,
      line: row.line,
    };
    if (row.kind === "care") {
      return {
        ...base,
        kind: { kind: "core", name: "care" },
        evidence: [
          { kind: "locator", source: "chat", reference: "1", raw: "chat:1" },
        ],
        refs: [],
      };
    }
    const [firstRef, ...restRefs] = row.refs;
    return {
      ...base,
      kind: { kind: "core", name: "pattern-confirmed" },
      evidence:
        row.chapterEvidence === undefined
          ? [{ kind: "locator", source: "chat", reference: "1", raw: "chat:1" }]
          : [
              {
                kind: "chapter",
                key: row.chapterEvidence,
                raw: `chapter ${row.chapterEvidence}`,
              },
            ],
      refs: [
        mustBrand(parseLogRowId(firstRef), firstRef),
        ...restRefs.map((id) => mustBrand(parseLogRowId(id), id)),
      ],
    };
  });
}

describe("chapter revision reconfirmation rules", () => {
  test("without revisedAfterLogRow, same-day decision does not clear reconfirmation while next-day clears it", () => {
    const v1Seal = `v1:sha256:${"a".repeat(64)}`;
    const novSection = sectionForChapter({
      heading: "2025-11 November · Seed swap clarified",
      summaryLine:
        "1 Nov to 30 Nov 2025 · 1 text · no gaps · approved by Ada · revised 10 Jun 2026",
      afterSummaryLines: [`Revised because: ${revisionReason}`],
      provenanceFields: `window 2025-11-01 to 2025-11-30 Europe/Lisbon; ${baseStem}; evidence basis v2:sha256:${"b".repeat(64)}; claim evidence 1: chat:1; approved 2026-05-15 by Ada; revised ${revisionDay}; replaces ${v1Seal}`,
      version: 2,
    });
    const decSection = sectionForChapter({
      heading: "2025-12 December · Winter care",
      summaryLine: "1 Dec to 31 Dec 2025 · 1 text · no gaps · approved by Ada",
      claims: [
        "- Pattern: Practical help continues across winter. Owner confirmed 2026-05-15.",
      ],
      provenanceFields: `window 2025-12-01 to 2025-12-31 Europe/Lisbon; ${baseStem}; evidence basis v2:sha256:${"c".repeat(64)}; claim evidence 1: chapter 2025-11, chapter 2025-12, log L3; approved 2026-05-15 by Ada`,
      version: 1,
    });
    const parsedSection = parseRelationshipSection(
      combineSections([decSection, novSection]),
      "Relationship",
    );
    const spans = detectorSpansFor({
      approvedChapters: [
        {
          chapterKey: "2025-11",
          window: {
            firstLocalDate: "2025-11-01",
            lastLocalDate: "2025-11-30",
          },
          readThrough: 1,
        },
        {
          chapterKey: "2025-12",
          window: {
            firstLocalDate: "2025-12-01",
            lastLocalDate: "2025-12-31",
          },
          readThrough: 1,
        },
      ],
      openWindow: null,
    });

    const sameDayRows = buildCareRows([
      {
        id: "L1",
        date: "2025-11-10",
        week: "2025-W46",
        kind: "care",
        what: "Brought soup.",
        line: 2,
      },
      {
        id: "L2",
        date: "2025-12-10",
        week: "2025-W50",
        kind: "care",
        what: "Checked in.",
        line: 3,
      },
      {
        id: "L3",
        date: revisionDay,
        week: "2026-W24",
        kind: "pattern-confirmed",
        what: "Confirmed care on same day.",
        refs: ["L1", "L2"],
        chapterEvidence: "2025-11",
        line: 4,
      },
    ]);
    const sameDayResult = reconfirmationItemsFor({
      recordId: "person_ada",
      parsedSection,
      leftNote: [],
      recordRows: sameDayRows,
      spans,
      reopenRequests: [],
      withheldIds: new Set(),
      withdrawnIds: new Set(),
    });
    expect(sameDayResult.items.map((item) => item.kind)).toEqual([
      "pattern-confirmed-row",
      "later-chapter-pattern",
    ]);

    const nextDayRows = [
      ...sameDayRows,
      ...buildCareRows([
        {
          id: "L4",
          date: "2026-06-11",
          week: "2026-W24",
          kind: "pattern-confirmed",
          what: "Reconfirmed care next day.",
          refs: ["L1", "L2"],
          chapterEvidence: "2025-11",
          line: 5,
        },
      ]),
    ];
    const nextDayResult = reconfirmationItemsFor({
      recordId: "person_ada",
      parsedSection,
      leftNote: [],
      recordRows: nextDayRows,
      spans,
      reopenRequests: [],
      withheldIds: new Set(),
      withdrawnIds: new Set(),
    });
    expect(nextDayResult.items).toEqual([]);
  });

  test("one pattern-confirmed row resting on two revised chapters emits confirmed-row reconfirmations for both", () => {
    const v1SealNov = `v1:sha256:${"a".repeat(64)}`;
    const v1SealDec = `v1:sha256:${"d".repeat(64)}`;
    const novSection = sectionForChapter({
      heading: "2025-11 November · Seed swap clarified",
      summaryLine:
        "1 Nov to 30 Nov 2025 · 1 text · no gaps · approved by Ada · revised 10 Jun 2026",
      afterSummaryLines: [`Revised because: ${revisionReason}`],
      provenanceFields: `window 2025-11-01 to 2025-11-30 Europe/Lisbon; ${baseStem}; evidence basis v2:sha256:${"b".repeat(64)}; claim evidence 1: chat:1; approved 2026-05-15 by Ada; revised ${revisionDay}; replaces ${v1SealNov}`,
      version: 2,
    });
    const decSection = sectionForChapter({
      heading: "2025-12 December · Winter check clarified",
      summaryLine:
        "1 Dec to 31 Dec 2025 · 1 text · no gaps · approved by Ada · revised 10 Jun 2026",
      afterSummaryLines: [`Revised because: ${revisionReason}`],
      provenanceFields: `window 2025-12-01 to 2025-12-31 Europe/Lisbon; ${baseStem}; evidence basis v2:sha256:${"c".repeat(64)}; claim evidence 1: chat:1; approved 2026-05-15 by Ada; revised ${revisionDay}; replaces ${v1SealDec}`,
      version: 2,
    });
    const janSection = sectionForChapter({
      heading: "2026-01 January · New year pattern",
      summaryLine: "1 Jan to 31 Jan 2026 · 1 text · no gaps · approved by Ada",
      claims: [
        "- Pattern: Practical help continues across winter. Owner confirmed 2026-06-09.",
      ],
      provenanceFields: `window 2026-01-01 to 2026-01-31 Europe/Lisbon; ${baseStem}; evidence basis v2:sha256:${"e".repeat(64)}; claim evidence 1: chapter 2026-01, log L3; approved 2026-06-09 by Ada`,
      version: 1,
    });
    const parsedSection = parseRelationshipSection(
      combineSections([janSection, decSection, novSection]),
      "Relationship",
    );
    const spans = detectorSpansFor({
      approvedChapters: [
        {
          chapterKey: "2025-11",
          window: {
            firstLocalDate: "2025-11-01",
            lastLocalDate: "2025-11-30",
          },
          readThrough: 1,
        },
        {
          chapterKey: "2025-12",
          window: {
            firstLocalDate: "2025-12-01",
            lastLocalDate: "2025-12-31",
          },
          readThrough: 1,
        },
        {
          chapterKey: "2026-01",
          window: {
            firstLocalDate: "2026-01-01",
            lastLocalDate: "2026-01-31",
          },
          readThrough: 1,
        },
      ],
      openWindow: null,
    });
    const recordRows = buildCareRows([
      {
        id: "L1",
        date: "2025-11-10",
        week: "2025-W46",
        kind: "care",
        what: "Brought soup.",
        line: 2,
      },
      {
        id: "L2",
        date: "2025-12-10",
        week: "2025-W50",
        kind: "care",
        what: "Checked in.",
        line: 3,
      },
      {
        id: "L3",
        date: "2026-06-09",
        week: "2026-W24",
        kind: "pattern-confirmed",
        what: "Confirmed care across Nov and Dec.",
        refs: ["L1", "L2"],
        line: 4,
      },
    ]);
    const result = reconfirmationItemsFor({
      recordId: "person_ada",
      parsedSection,
      leftNote: [],
      recordRows,
      spans,
      reopenRequests: [],
      withheldIds: new Set(),
      withdrawnIds: new Set(),
    });
    const laterItems = result.items.filter(
      (item) => item.kind === "later-chapter-pattern",
    );
    expect<unknown>(laterItems).toEqual([
      {
        kind: "later-chapter-pattern",
        chapterKey: "2026-01",
        claimPosition: 1,
        revisedChapterKey: "2025-11",
        revisedDate: revisionDay,
        reference: { kind: "confirmed-row", rowId: "L3" },
      },
      {
        kind: "later-chapter-pattern",
        chapterKey: "2026-01",
        claimPosition: 1,
        revisedChapterKey: "2025-12",
        revisedDate: revisionDay,
        reference: { kind: "confirmed-row", rowId: "L3" },
      },
    ]);
  });
});

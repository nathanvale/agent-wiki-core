import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArchetypeTable } from "../src/relationship/archetypes/table/rules.ts";
import type { ApprovedChapterWindow } from "../src/relationship/chapter-plan/rules.ts";
import {
  detectorSpanForDate,
  detectorSpansFor,
  excludedCandidateKinds,
  latestPatternDecisionByKind,
  patternDecisionKindOf,
  sightingEvidenceOf,
} from "../src/relationship/pattern/decisions/rules.ts";
import { parseWeeklyLogFiles } from "../src/relationship/weekly-log/parse/rules.ts";
import {
  type LogRowId,
  type WeeklyLogRow,
  parseLogRowId,
  parseWeeklyLogRelativePath,
  weeklyLogHeader,
} from "../src/relationship/weekly-log/rules.ts";
import {
  isoWeekOfLocalDay,
  parseLocalDay,
  parseWeeklyLogFileKey,
} from "../src/shared/local-day/rules.ts";
import { root } from "./support/wiki.ts";

function mustLocalDay(raw: string) {
  const day = parseLocalDay(raw);
  if (day === null) throw new Error(`Invalid local day: ${raw}`);
  return day;
}

function mustRowId(raw: string): LogRowId {
  const id = parseLogRowId(raw);
  if (id === null) throw new Error(`Invalid row ID: ${raw}`);
  return id;
}

function makeRowLine(input: {
  readonly id: string;
  readonly date: string;
  readonly record?: string;
  readonly kind: string;
  readonly what?: string;
  readonly evidence?: string;
  readonly refs?: string;
  readonly level?: string;
}): string {
  const day = mustLocalDay(input.date);
  const week = isoWeekOfLocalDay(day).week;
  return [
    input.id,
    input.date,
    week,
    input.record ?? "person_ada",
    input.kind,
    input.what ?? "Observed a recurring moment.",
    "-",
    input.evidence ?? "chat:msg-1",
    input.refs ?? "-",
    "-",
    input.level ?? "normal",
    "-",
  ].join("\t");
}

function parseRows(lines: readonly string[]): readonly WeeklyLogRow[] {
  const path = parseWeeklyLogRelativePath("weekly-log/2026.tsv");
  const fileKey = parseWeeklyLogFileKey("2026");
  if (path === null || fileKey === null) {
    throw new Error("Invalid weekly log file metadata.");
  }
  const outcome = parseWeeklyLogFiles([
    {
      path,
      fileKey,
      text: `${[weeklyLogHeader, ...lines].join("\n")}\n`,
    },
  ]);
  if (outcome.findings.length > 0) {
    throw new Error(
      `Unexpected parse findings: ${outcome.findings.map((f) => f.detail).join("; ")}`,
    );
  }
  return outcome.rows;
}

const twoApprovedChapters: readonly ApprovedChapterWindow[] = [
  {
    chapterKey: "2026-01",
    window: { firstLocalDate: "2026-01-01", lastLocalDate: "2026-01-31" },
    readThrough: null,
  },
  {
    chapterKey: "2026-03",
    window: { firstLocalDate: "2026-03-01", lastLocalDate: "2026-03-31" },
    readThrough: null,
  },
];

const standardSpans = detectorSpansFor({
  approvedChapters: twoApprovedChapters,
  openWindow: { firstLocalDate: "2026-04-01", lastLocalDate: "2026-04-20" },
});

describe("pattern decisions: detector spans and row placement", () => {
  test("builds before-first, approved-chapter, and open-window spans and excludes gaps and post-window rows", () => {
    expect(standardSpans.map((span) => span.kind)).toEqual([
      "before-first",
      "approved-chapter",
      "approved-chapter",
      "open-window",
    ]);
    expect(
      detectorSpanForDate({
        date: mustLocalDay("2025-12-15"),
        spans: standardSpans,
      })?.kind,
    ).toBe("before-first");
    expect(
      detectorSpanForDate({
        date: mustLocalDay("2026-01-15"),
        spans: standardSpans,
      })?.kind,
    ).toBe("approved-chapter");
    expect(
      detectorSpanForDate({
        date: mustLocalDay("2026-02-15"),
        spans: standardSpans,
      }),
    ).toBeNull();
    expect(
      detectorSpanForDate({
        date: mustLocalDay("2026-04-10"),
        spans: standardSpans,
      })?.kind,
    ).toBe("open-window");
    expect(
      detectorSpanForDate({
        date: mustLocalDay("2026-04-25"),
        spans: standardSpans,
      }),
    ).toBeNull();
  });

  test("places a row into the earliest matching span and rejects overlapping-only span pairs", () => {
    const overlappingSpans = detectorSpansFor({
      approvedChapters: [
        {
          chapterKey: "2026-01",
          window: { firstLocalDate: "2026-01-01", lastLocalDate: "2026-02-15" },
          readThrough: null,
        },
        {
          chapterKey: "2026-02",
          window: { firstLocalDate: "2026-02-01", lastLocalDate: "2026-02-28" },
          readThrough: null,
        },
      ],
      openWindow: null,
    });
    const overlapDay = detectorSpanForDate({
      date: mustLocalDay("2026-02-10"),
      spans: overlappingSpans,
    });
    expect(overlapDay?.kind).toBe("approved-chapter");
    if (overlapDay?.kind === "approved-chapter") {
      expect(String(overlapDay.chapterKey)).toBe("2026-01");
    }

    const rows = parseRows([
      makeRowLine({ id: "L1", date: "2026-01-10", kind: "conflict" }),
      makeRowLine({ id: "L2", date: "2026-02-20", kind: "conflict" }),
    ]);
    const rowsById = new Map(rows.map((row) => [row.id, row]));
    const outcome = patternDecisionKindOf({
      recordId: "person_ada",
      refs: [mustRowId("L1"), mustRowId("L2")],
      rowsById,
      spans: overlappingSpans,
      withheldIds: new Set(),
      withdrawnIds: new Set(),
    });
    expect(outcome).toEqual({ kind: "invalid", reason: "one-window" });
  });
});

describe("pattern decisions: patternDecisionKindOf guards and excluded kinds", () => {
  test("excludedCandidateKinds rejects structural and decision kinds", () => {
    expect([...excludedCandidateKinds]).toEqual([
      "interaction",
      "correction",
      "fact-new",
      "fact-change",
      "pattern-confirmed",
      "pattern-dismissed",
      "suggestion",
      "done",
    ]);
    const rows = parseRows([
      makeRowLine({ id: "L1", date: "2026-01-10", kind: "interaction" }),
      makeRowLine({ id: "L2", date: "2026-03-10", kind: "interaction" }),
    ]);
    const rowsById = new Map(rows.map((row) => [row.id, row]));
    expect(
      patternDecisionKindOf({
        recordId: "person_ada",
        refs: [mustRowId("L1"), mustRowId("L2")],
        rowsById,
        spans: standardSpans,
        withheldIds: new Set(),
        withdrawnIds: new Set(),
      }),
    ).toEqual({ kind: "invalid", reason: "mixed" });
  });

  test("patternDecisionKindOf distinguishes empty, withheld, withdrawn, mixed, one-window, and decided", () => {
    const rows = parseRows([
      makeRowLine({ id: "L1", date: "2026-01-10", kind: "conflict" }),
      makeRowLine({ id: "L2", date: "2026-01-20", kind: "conflict" }),
      makeRowLine({ id: "L3", date: "2026-03-10", kind: "conflict" }),
      makeRowLine({ id: "L4", date: "2026-03-15", kind: "repair" }),
    ]);
    const rowsById = new Map(rows.map((row) => [row.id, row]));

    expect(
      patternDecisionKindOf({
        recordId: "person_ada",
        refs: [],
        rowsById,
        spans: standardSpans,
        withheldIds: new Set(),
        withdrawnIds: new Set(),
      }),
    ).toEqual({ kind: "invalid", reason: "empty" });

    expect(
      patternDecisionKindOf({
        recordId: "person_ada",
        refs: [mustRowId("L1"), mustRowId("L3")],
        rowsById,
        spans: standardSpans,
        withheldIds: new Set([mustRowId("L3")]),
        withdrawnIds: new Set(),
      }),
    ).toEqual({ kind: "invalid", reason: "withheld" });

    expect(
      patternDecisionKindOf({
        recordId: "person_ada",
        refs: [mustRowId("L1"), mustRowId("L3")],
        rowsById,
        spans: standardSpans,
        withheldIds: new Set(),
        withdrawnIds: new Set([mustRowId("L1")]),
      }),
    ).toEqual({ kind: "invalid", reason: "withheld" });

    expect(
      patternDecisionKindOf({
        recordId: "person_ada",
        refs: [mustRowId("L1"), mustRowId("L4")],
        rowsById,
        spans: standardSpans,
        withheldIds: new Set(),
        withdrawnIds: new Set(),
      }),
    ).toEqual({ kind: "invalid", reason: "mixed" });

    expect(
      patternDecisionKindOf({
        recordId: "person_ada",
        refs: [mustRowId("L1"), mustRowId("L2")],
        rowsById,
        spans: standardSpans,
        withheldIds: new Set(),
        withdrawnIds: new Set(),
      }),
    ).toEqual({ kind: "invalid", reason: "one-window" });

    const valid = patternDecisionKindOf({
      recordId: "person_ada",
      refs: [mustRowId("L1"), mustRowId("L3")],
      rowsById,
      spans: standardSpans,
      withheldIds: new Set(),
      withdrawnIds: new Set(),
    });
    expect(valid.kind).toBe("decided");
    if (valid.kind === "decided") {
      expect(valid.logKind).toBe("conflict");
      expect(valid.spanIds.length).toBe(2);
    }
  });
});

describe("pattern decisions: latestPatternDecisionByKind, sighting evidence, and archetype conflict", () => {
  test("highest valid row number wins across confirm, dismiss, confirm, including withheld decisions", () => {
    const rows = parseRows([
      makeRowLine({ id: "L1", date: "2026-01-10", kind: "conflict" }),
      makeRowLine({ id: "L2", date: "2026-03-10", kind: "conflict" }),
      makeRowLine({
        id: "L3",
        date: "2026-03-20",
        kind: "pattern-confirmed",
        refs: "L1, L2",
        level: "normal",
      }),
      makeRowLine({
        id: "L4",
        date: "2026-04-05",
        kind: "pattern-dismissed",
        refs: "L1, L2",
        level: "high",
      }),
    ]);
    const afterDismiss = latestPatternDecisionByKind({
      recordId: "person_ada",
      rows,
      spans: standardSpans,
    });
    expect(afterDismiss.get("conflict")?.decision).toBe("dismissed");
    expect(afterDismiss.get("conflict")?.rowId).toBe(mustRowId("L4"));

    const withReconfirm = parseRows([
      makeRowLine({ id: "L1", date: "2026-01-10", kind: "conflict" }),
      makeRowLine({ id: "L2", date: "2026-03-10", kind: "conflict" }),
      makeRowLine({
        id: "L3",
        date: "2026-03-20",
        kind: "pattern-confirmed",
        refs: "L1, L2",
      }),
      makeRowLine({
        id: "L4",
        date: "2026-04-05",
        kind: "pattern-dismissed",
        refs: "L1, L2",
        level: "high",
      }),
      makeRowLine({
        id: "L5",
        date: "2026-04-12",
        kind: "pattern-confirmed",
        refs: "L1, L2",
      }),
    ]);
    const afterReconfirm = latestPatternDecisionByKind({
      recordId: "person_ada",
      rows: withReconfirm,
      spans: standardSpans,
    });
    expect(afterReconfirm.get("conflict")?.decision).toBe("confirmed");
    expect(afterReconfirm.get("conflict")?.rowId).toBe(mustRowId("L5"));
  });

  test("correction withdrawing a decision falls back to next-highest valid decision or open, and ignores invalid hand-kept rows", () => {
    const rows = parseRows([
      makeRowLine({ id: "L1", date: "2026-01-10", kind: "conflict" }),
      makeRowLine({ id: "L2", date: "2026-03-10", kind: "conflict" }),
      makeRowLine({ id: "L3", date: "2026-03-12", kind: "repair" }),
      makeRowLine({
        id: "L4",
        date: "2026-03-20",
        kind: "pattern-confirmed",
        refs: "L1, L2",
      }),
      makeRowLine({
        id: "L5",
        date: "2026-04-02",
        kind: "pattern-dismissed",
        refs: "L1, L2",
      }),
      makeRowLine({
        id: "L6",
        date: "2026-04-03",
        kind: "correction",
        refs: "L5",
        level: "high",
      }),
      makeRowLine({
        id: "L7",
        date: "2026-04-04",
        kind: "pattern-dismissed",
        refs: "L1, L3",
      }),
    ]);
    const fallback = latestPatternDecisionByKind({
      recordId: "person_ada",
      rows,
      spans: standardSpans,
    });
    expect(fallback.get("conflict")?.decision).toBe("confirmed");
    expect(fallback.get("conflict")?.rowId).toBe(mustRowId("L4"));

    const openRows = parseRows([
      makeRowLine({ id: "L1", date: "2026-01-10", kind: "conflict" }),
      makeRowLine({ id: "L2", date: "2026-03-10", kind: "conflict" }),
      makeRowLine({
        id: "L3",
        date: "2026-03-20",
        kind: "pattern-confirmed",
        refs: "L1, L2",
      }),
      makeRowLine({
        id: "L4",
        date: "2026-04-03",
        kind: "correction",
        refs: "L3",
      }),
    ]);
    const openState = latestPatternDecisionByKind({
      recordId: "person_ada",
      rows: openRows,
      spans: standardSpans,
    });
    expect(openState.get("conflict")).toBeUndefined();
  });

  test("latestPatternDecisionByKind validates each decision row at its own privacy level across repeated levels", () => {
    const rows = parseRows([
      makeRowLine({
        id: "L1",
        date: "2026-01-10",
        kind: "conflict",
        level: "high",
      }),
      makeRowLine({ id: "L2", date: "2026-03-10", kind: "conflict" }),
      makeRowLine({ id: "L3", date: "2026-01-12", kind: "repair" }),
      makeRowLine({ id: "L4", date: "2026-03-12", kind: "repair" }),
      makeRowLine({
        id: "L5",
        date: "2026-03-20",
        kind: "pattern-confirmed",
        refs: "L1, L2",
        level: "high",
      }),
      makeRowLine({
        id: "L6",
        date: "2026-04-05",
        kind: "pattern-dismissed",
        refs: "L1, L2",
      }),
      makeRowLine({
        id: "L7",
        date: "2026-04-06",
        kind: "pattern-confirmed",
        refs: "L3, L4",
      }),
    ]);
    const latest = latestPatternDecisionByKind({
      recordId: "person_ada",
      rows,
      spans: standardSpans,
    });
    expect(latest.get("conflict")?.decision).toBe("confirmed");
    expect(latest.get("conflict")?.rowId).toBe(mustRowId("L5"));
    expect(latest.get("repair")?.decision).toBe("confirmed");
    expect(latest.get("repair")?.rowId).toBe(mustRowId("L7"));
  });

  test("sightingEvidenceOf deduplicates sighting evidence and archetypes.json declaring pattern decision kinds gets kind-conflict", () => {
    const rows = parseRows([
      makeRowLine({
        id: "L1",
        date: "2026-01-10",
        kind: "conflict",
        evidence: "chat:msg-1, chat:msg-2",
      }),
      makeRowLine({
        id: "L2",
        date: "2026-03-10",
        kind: "conflict",
        evidence: "chat:msg-2, chat:msg-3",
      }),
    ]);
    expect(
      sightingEvidenceOf({ sightings: rows }).map((entry) => entry.raw),
    ).toEqual(["chat:msg-1", "chat:msg-2", "chat:msg-3"]);

    const neighbourRaw = readFileSync(
      join(root, "examples/archetypes/neighbour.json"),
      "utf8",
    );
    const conflictTable = parseArchetypeTable({
      rawText: neighbourRaw.replaceAll('"favour"', '"pattern-confirmed"'),
    });
    expect(conflictTable.kind).toBe("invalid");
    if (conflictTable.kind === "invalid") {
      expect(
        conflictTable.findings.some(
          (finding) => finding.kind === "kind-conflict",
        ),
      ).toBe(true);
    }
  });
});

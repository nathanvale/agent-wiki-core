import { describe, expect, test } from "bun:test";
import type { PrivacyLevel } from "../src/note-surface/rules.ts";
import { parseArchetypeTable } from "../src/relationship/archetypes/table/rules.ts";
import type { ApprovedChapterWindow } from "../src/relationship/chapter-plan/rules.ts";
import { patternCandidatesFor } from "../src/relationship/pattern/candidates/rules.ts";
import {
  type DetectorSpan,
  detectorSpansFor,
} from "../src/relationship/pattern/decisions/rules.ts";
import { projectLogRowsByPrivacy } from "../src/relationship/privacy/rules.ts";
import { parseWeeklyLogFiles } from "../src/relationship/weekly-log/parse/rules.ts";
import {
  type WeeklyLogRow,
  parseWeeklyLogRelativePath,
  weeklyLogHeader,
} from "../src/relationship/weekly-log/rules.ts";
import {
  isoWeekOfLocalDay,
  parseLocalDay,
  parseWeeklyLogFileKey,
} from "../src/shared/local-day/rules.ts";
import {
  type OracleRow,
  oracleBuildSpans,
  oracleDetect,
  oracleExcludedKinds,
} from "./support/pattern-oracle.ts";

function makePrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, items: readonly T[]): T {
  const item = items[Math.floor(rng() * items.length)];
  if (item === undefined) throw new Error("Empty pick array.");
  return item;
}

const archetypeTableOutcome = parseArchetypeTable({
  rawText: JSON.stringify({
    formatVersion: 1,
    lensWording: "Read through <BOOK> by <AUTHOR>.",
    relationshipDefaults: {},
    archetypes: {
      mentor: {
        version: 1,
        about: "Mentorship relationship.",
        privacyLevel: "normal",
        chapterLength: "monthly",
        sections: [],
        cues: [],
        kinds: [{ name: "check-in", means: "Mentorship check-in." }],
        questions: [],
        prompts: [],
        lens: { book: "Fictional Book", author: "Fictional Author" },
        fields: [],
      },
    },
  }),
});
if (archetypeTableOutcome.kind !== "valid") {
  throw new Error("Invalid test archetype table.");
}
const testArchetypeTable = archetypeTableOutcome.table;

function parseGeneratedRows(
  rows: readonly OracleRow[],
): readonly WeeklyLogRow[] {
  const path = parseWeeklyLogRelativePath("weekly-log/2026.tsv");
  const fileKey = parseWeeklyLogFileKey("2026");
  if (path === null || fileKey === null) throw new Error("Invalid metadata.");
  const lines = rows.map((row) => {
    const day = parseLocalDay(row.date);
    if (day === null) throw new Error(`Invalid local day: ${row.date}`);
    return [
      row.id,
      row.date,
      isoWeekOfLocalDay(day).week,
      row.record,
      row.kind,
      row.what,
      "-",
      row.evidence.join(", "),
      row.refs.length === 0 ? "-" : row.refs.join(", "),
      row.kind === "check-in" ? "mentor" : "-",
      row.level,
      "-",
    ].join("\t");
  });
  const parsed = parseWeeklyLogFiles(
    [{ path, fileKey, text: `${[weeklyLogHeader, ...lines].join("\n")}\n` }],
    { archetypeTable: { kind: "valid", table: testArchetypeTable } },
  );
  if (parsed.findings.length > 0) {
    throw new Error(
      `Unexpected parse findings: ${parsed.findings.map((f) => f.detail).join("; ")}`,
    );
  }
  return parsed.rows;
}

const boundaryDates = [
  "2025-12-30",
  "2025-12-31",
  "2026-01-01",
  "2026-01-15",
  "2026-01-20",
  "2026-01-31",
  "2026-02-01",
  "2026-02-10",
  "2026-02-15",
  "2026-02-28",
  "2026-03-01",
  "2026-03-31",
  "2026-04-01",
  "2026-04-20",
  "2026-04-21",
] as const;

const candidateKinds = [
  "conflict",
  "repair",
  "gift",
  "check-in",
  "interaction",
  "fact-new",
] as const;

const propertySeed = 20260380;

const privacyLevels: readonly PrivacyLevel[] = ["normal", "high", "strictest"];

function generateSightingRows(rng: () => number): OracleRow[] {
  const rows: OracleRow[] = [];
  const count = 4 + Math.floor(rng() * 9);
  for (let i = 1; i <= count; i += 1) {
    const id = `L${String(i)}`;
    rows.push({
      id,
      rowNumber: i,
      date: pick(rng, boundaryDates),
      record: rng() < 0.85 ? "person_ada" : "person_bob",
      kind: pick(rng, candidateKinds),
      what:
        rng() < 0.25
          ? `Note ${id} with test${String(i)}@example.org`
          : `Note ${id} observation.`,
      evidence: [`chat:e-${String(i)}`],
      refs: [],
      level: pick(rng, privacyLevels),
    });
  }
  return rows;
}

function generateTrialRows(rng: () => number): readonly OracleRow[] {
  const rows = generateSightingRows(rng);
  let nextId = rows.length + 1;
  const adaSightings = rows.filter(
    (r) => r.record === "person_ada" && !oracleExcludedKinds.has(r.kind),
  );
  const decisionRounds = Math.floor(rng() * 4);
  for (let round = 0; round < decisionRounds; round += 1) {
    if (adaSightings.length < 2) break;
    const first = pick(rng, adaSightings);
    const sameKind = adaSightings.filter((r) => r.kind === first.kind);
    const second = pick(rng, sameKind.length >= 2 ? sameKind : adaSightings);
    const rowNumber = nextId;
    nextId += 1;
    rows.push({
      id: `L${String(rowNumber)}`,
      rowNumber,
      date: pick(rng, boundaryDates),
      record: "person_ada",
      kind: rng() < 0.5 ? "pattern-confirmed" : "pattern-dismissed",
      what:
        rng() < 0.35
          ? `Decision L${String(rowNumber)} via confirm${String(rowNumber)}@example.org.`
          : `Decision L${String(rowNumber)} summary.`,
      evidence: [...new Set([...first.evidence, ...second.evidence])],
      refs: first.id === second.id ? [first.id] : [first.id, second.id],
      level: pick(rng, privacyLevels),
    });
  }
  if (rows.length > 0 && rng() < 0.6) {
    const target = pick(rng, rows);
    const rowNumber = nextId;
    rows.push({
      id: `L${String(rowNumber)}`,
      rowNumber,
      date: "2026-04-15",
      record: target.record,
      kind: "correction",
      what: `Withdraw ${target.id}.`,
      evidence: [`chat:corr-${String(rowNumber)}`],
      refs: [target.id],
      level: target.level,
    });
  }
  return rows;
}

function detectForAda(input: {
  readonly rows: readonly OracleRow[];
  readonly noteLevel: PrivacyLevel;
  readonly spans: readonly DetectorSpan[];
  readonly excludedKinds?: ReadonlySet<string>;
}) {
  const parsedRows = parseGeneratedRows(input.rows);
  const recordRows = parsedRows.filter((row) => row.record === "person_ada");
  const logProjection = projectLogRowsByPrivacy({
    rows: recordRows,
    noteLevel: input.noteLevel,
  });
  return patternCandidatesFor({
    recordId: "person_ada",
    rows: recordRows,
    logProjection,
    spans: input.spans,
    ...(input.excludedKinds === undefined
      ? {}
      : { excludedKinds: input.excludedKinds }),
  });
}

type SpanLayoutFixture = {
  readonly name: string;
  readonly approvedChapters: readonly ApprovedChapterWindow[];
  readonly openWindow: {
    readonly firstLocalDate: string;
    readonly lastLocalDate: string;
  } | null;
};

function approvedWindow(
  chapterKey: string,
  firstLocalDate: string,
  lastLocalDate: string,
): ApprovedChapterWindow {
  return {
    chapterKey,
    window: { firstLocalDate, lastLocalDate },
    readThrough: null,
  };
}

function makeOracleRow(
  id: string,
  rowNumber: number,
  date: string,
  kind: string,
  what: string,
  refs: readonly string[] = [],
): OracleRow {
  return {
    id,
    rowNumber,
    date,
    record: "person_ada",
    kind,
    what,
    evidence: [`chat:f-${String(rowNumber)}`],
    refs,
    level: "normal",
  };
}

const propertySpanLayouts: readonly SpanLayoutFixture[] = [
  {
    name: "non-overlapping-with-gap",
    approvedChapters: [
      approvedWindow("2026-01", "2026-01-01", "2026-01-31"),
      approvedWindow("2026-03", "2026-03-01", "2026-03-31"),
    ],
    openWindow: { firstLocalDate: "2026-04-01", lastLocalDate: "2026-04-20" },
  },
  {
    name: "overlapping-chain-with-open",
    approvedChapters: [
      approvedWindow("2026-01", "2026-01-01", "2026-01-31"),
      approvedWindow("2026-02", "2026-01-15", "2026-02-15"),
    ],
    openWindow: { firstLocalDate: "2026-02-01", lastLocalDate: "2026-02-28" },
  },
  {
    name: "overlapping-chain-plus-gap-open",
    approvedChapters: [
      approvedWindow("2026-01", "2026-01-01", "2026-01-31"),
      approvedWindow("2026-02", "2026-01-15", "2026-02-15"),
      approvedWindow("2026-03", "2026-02-01", "2026-02-28"),
    ],
    openWindow: { firstLocalDate: "2026-04-01", lastLocalDate: "2026-04-20" },
  },
];

describe("patternCandidatesFor: boundary and seeded property tests", () => {
  test("single sighting inside two overlapping spans never creates a candidate alone", () => {
    const overlappingApproved: readonly ApprovedChapterWindow[] = [
      approvedWindow("2026-01", "2026-01-01", "2026-01-31"),
      approvedWindow("2026-02", "2026-01-15", "2026-02-15"),
    ];
    const spans = detectorSpansFor({
      approvedChapters: overlappingApproved,
      openWindow: null,
    });
    const oracleRow = makeOracleRow(
      "L1",
      1,
      "2026-01-20",
      "conflict",
      "Single sighting sitting in overlapping span range.",
    );
    const actual = detectForAda({
      rows: [oracleRow],
      noteLevel: "normal",
      spans,
    });
    const expected = oracleDetect({
      recordId: "person_ada",
      rows: [oracleRow],
      noteLevel: "normal",
      spans: oracleBuildSpans(overlappingApproved, null),
    });
    expect<unknown>(actual).toEqual(expected);
    expect(actual.patternCandidates).toEqual([]);
    expect(actual.confirmedPatterns).toEqual([]);
  });

  test("earliest-holding-span placement keeps two sightings in three chained overlapping spans from creating a candidate", () => {
    const chainedApproved: readonly ApprovedChapterWindow[] = [
      approvedWindow("2026-01", "2026-01-01", "2026-01-31"),
      approvedWindow("2026-02", "2026-01-15", "2026-02-15"),
      approvedWindow("2026-03", "2026-02-01", "2026-02-28"),
    ];
    const spans = detectorSpansFor({
      approvedChapters: chainedApproved,
      openWindow: null,
    });
    const oracleRows: readonly OracleRow[] = [
      makeOracleRow(
        "L1",
        1,
        "2026-01-20",
        "conflict",
        "First sighting in Jan and Feb overlap.",
      ),
      makeOracleRow(
        "L2",
        2,
        "2026-02-10",
        "conflict",
        "Second sighting in Feb and third span overlap.",
      ),
    ];
    const actual = detectForAda({
      rows: oracleRows,
      noteLevel: "normal",
      spans,
    });
    const expected = oracleDetect({
      recordId: "person_ada",
      rows: oracleRows,
      noteLevel: "normal",
      spans: oracleBuildSpans(chainedApproved, null),
    });
    expect<unknown>(actual).toEqual(expected);
    expect(actual.patternCandidates).toEqual([]);
    expect(actual.confirmedPatterns).toEqual([]);
  });

  test("custom excludedKinds always preserves core excludedCandidateKinds exclusions", () => {
    const spans = detectorSpansFor({
      approvedChapters: [
        approvedWindow("2026-01", "2026-01-01", "2026-01-31"),
        approvedWindow("2026-02", "2026-02-01", "2026-02-28"),
      ],
      openWindow: null,
    });
    const rows: readonly OracleRow[] = [
      makeOracleRow("L1", 1, "2026-01-10", "gift", "First gift."),
      makeOracleRow("L2", 2, "2026-02-10", "gift", "Second gift."),
      makeOracleRow("L3", 3, "2026-01-12", "interaction", "First interaction."),
      makeOracleRow(
        "L4",
        4,
        "2026-02-12",
        "interaction",
        "Second interaction.",
      ),
      makeOracleRow("L5", 5, "2026-01-15", "correction", "First correction.", [
        "L3",
      ]),
      makeOracleRow("L6", 6, "2026-02-15", "correction", "Second correction.", [
        "L4",
      ]),
    ];
    const actual = detectForAda({
      rows,
      noteLevel: "normal",
      spans,
      excludedKinds: new Set(["gift"]),
    });
    expect(actual.patternCandidates).toEqual([]);
  });

  test("seeded property test matches independent oracle across overlapping and non-overlapping span layouts, gaps, withdrawals, privacy levels, and confirm/dismiss sequences", () => {
    const rng = makePrng(propertySeed);
    const preparedLayouts = propertySpanLayouts.map((layout) => ({
      name: layout.name,
      spans: detectorSpansFor({
        approvedChapters: layout.approvedChapters,
        openWindow: layout.openWindow,
      }),
      oracleSpans: oracleBuildSpans(layout.approvedChapters, layout.openWindow),
    }));
    let checkedTrials = 0;
    let yearBoundarySightings = 0;
    let redactedEmails = 0;

    for (let trial = 0; trial < 60; trial += 1) {
      const layout = preparedLayouts[trial % preparedLayouts.length];
      if (layout === undefined) throw new Error("Missing span layout.");
      const rows = generateTrialRows(rng);
      const noteLevel = pick(rng, privacyLevels);
      const actual = detectForAda({
        rows,
        noteLevel,
        spans: layout.spans,
      });
      const expected = oracleDetect({
        recordId: "person_ada",
        rows,
        noteLevel,
        spans: layout.oracleSpans,
      });
      if (JSON.stringify(actual) !== JSON.stringify(expected)) {
        expect<unknown>(
          actual,
          `trial=${String(trial)} layout=${layout.name} noteLevel=${noteLevel}`,
        ).toEqual(expected);
      }
      checkedTrials += 1;
      const sightings = expected.patternCandidates.flatMap(
        (candidate) => candidate.sightings,
      );
      yearBoundarySightings += sightings.filter(
        (sighting) => sighting.date < "2026-01-01",
      ).length;
      redactedEmails += [
        ...sightings.map((sighting) => sighting.what),
        ...expected.confirmedPatterns.map((pattern) =>
          "what" in pattern ? pattern.what : "",
        ),
      ].filter((what) => what.includes("[redacted-email]")).length;
    }

    expect(checkedTrials).toBe(60);
    expect(
      yearBoundarySightings,
      `no trial compared a 2025 sighting; change the makePrng seed ${String(propertySeed)} so the ISO year boundary is reached, then rerun bun run test tests/pattern-candidates-property.test.ts`,
    ).toBeGreaterThan(0);
    expect(
      redactedEmails,
      `no trial compared a redacted email; change the makePrng seed ${String(propertySeed)} so redaction is reached, then rerun bun run test tests/pattern-candidates-property.test.ts`,
    ).toBeGreaterThan(0);
  });
});

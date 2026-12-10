import { describe, expect, expectTypeOf, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Check } from "agent-wiki-core/family";
import {
  addLocalDays,
  isoWeekOfLocalDay,
  parseLocalDay,
  parseLogWeek,
  parseWeeklyLogFileKey,
} from "../src/shared/local-day/rules.ts";
import type { ArchetypeName } from "../src/relationship/archetypes/table/text/rules.ts";
import { parseWeeklyLogFiles } from "../src/relationship/weekly-log/parse/rules.ts";
import {
  type CoreLogKind,
  type CountedRowTotal,
  type EventDatePoint,
  type LogRowArchetype,
  type LogRowSeal,
  type ReferenceOptionalLogKind,
  type ReferenceRequiredLogKind,
  type RowSealValue,
  coreLogKindNames,
  isReferenceRequiredLogKind,
  logKindLabelRule,
  parseBytes,
  parseCountedRowTotal,
  parseEventDate,
  parseLogKind,
  parseLogRowCount,
  parseLogRowId,
  parseLogRowSummaryText,
  parseWeeklyLogRelativePath,
} from "../src/relationship/weekly-log/rules.ts";
import {
  type WeeklyLogReadFailure,
  type WeeklyLogReadOutcome,
  readWeeklyLog,
  weeklyLogReadFailureText,
} from "../src/shared/weekly-log.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import {
  relationshipPersonNote,
  relationshipPersonTable,
} from "./support/relationship.ts";
import { root } from "./support/wiki.ts";

function readGlossaryKindRegistryNames(glossaryMarkdown: string): string[] {
  const start = glossaryMarkdown.indexOf("| Log kind | Meaning |");
  if (start === -1) {
    throw new Error("Kind registry table not found in archetypes GLOSSARY.md.");
  }
  const lines = glossaryMarkdown.slice(start).split("\n");
  const kinds: string[] = [];
  for (let index = 2; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (!line.startsWith("|")) break;
    const match = /^\|\s*`([^`]+)`\s*\|/.exec(line);
    if (match?.[1] !== undefined) {
      kinds.push(match[1]);
    }
  }
  return kinds;
}

describe("weekly-log types, registry, glossary sync, and ISO week class tests", () => {
  test("Check on ./family accepts weekly-log and kind partitions are disjoint", () => {
    expectTypeOf<"weekly-log">().toExtend<Check>();
    expectTypeOf<
      ReferenceRequiredLogKind & ReferenceOptionalLogKind
    >().toBeNever();
    expectTypeOf<CountedRowTotal>().toExtend<number>();
    expectTypeOf<EventDatePoint["kind"]>().toEqualTypeOf<
      "day" | "month" | "year"
    >();
    expectTypeOf<LogRowArchetype>().toEqualTypeOf<
      | { readonly kind: "core" }
      | { readonly kind: "named"; readonly name: ArchetypeName }
    >();
    expectTypeOf<LogRowSeal>().toEqualTypeOf<
      | { readonly kind: "unsealed" }
      | { readonly kind: "sealed"; readonly value: RowSealValue }
      | { readonly kind: "malformed" }
    >();
    expectTypeOf<WeeklyLogReadOutcome["kind"]>().toEqualTypeOf<
      "no-folder" | "unreadable" | "invalid" | "valid"
    >();
    expectTypeOf<WeeklyLogReadFailure["kind"]>().toExtend<string>();
    expect(coreLogKindNames.length).toBe(22);
  });

  test("closed 22-kind registry matches Kind registry tables in archetypes, capture, and generated-blocks glossaries", () => {
    const archetypesGlossaryText = readFileSync(
      join(root, "docs/relationship/archetypes/GLOSSARY.md"),
      "utf8",
    );
    const captureGlossaryText = readFileSync(
      join(root, "docs/relationship/capture/GLOSSARY.md"),
      "utf8",
    );
    const generatedBlocksGlossaryText = readFileSync(
      join(root, "docs/relationship/generated-blocks/GLOSSARY.md"),
      "utf8",
    );
    const glossaryKinds = [
      ...readGlossaryKindRegistryNames(archetypesGlossaryText),
      ...readGlossaryKindRegistryNames(captureGlossaryText),
      ...readGlossaryKindRegistryNames(generatedBlocksGlossaryText),
    ];
    const expectedKinds = [
      "fact-new",
      "fact-change",
      "correction",
      "done",
      "plan",
      "commitment",
      "booking",
      "trip",
      "health",
      "life-event",
      "milestone",
      "interaction",
      "preference",
      "gift",
      "conflict",
      "repair",
      "next-time",
      "care",
      "suggestion",
      "owner-note",
      "pattern-confirmed",
      "pattern-dismissed",
    ];
    expect([...glossaryKinds].sort()).toEqual([...expectedKinds].sort());
    expect(coreLogKindNames.map(String).sort()).toEqual(
      [...expectedKinds].sort(),
    );

    const droppedOne = glossaryKinds.filter((kind) => kind !== "repair");
    expect([...droppedOne].sort()).not.toEqual(
      coreLogKindNames.map(String).sort(),
    );
  });

  test("all 22 registry kinds enforce reference requirement and label rule class", () => {
    const expectedTable: readonly (readonly [
      CoreLogKind,
      boolean,
      "checked" | "exempt",
    ])[] = [
      ["correction", true, "checked"],
      ["done", true, "checked"],
      ["fact-change", true, "exempt"],
      ["pattern-confirmed", true, "checked"],
      ["pattern-dismissed", true, "checked"],
      ["fact-new", false, "exempt"],
      ["plan", false, "checked"],
      ["commitment", false, "checked"],
      ["booking", false, "checked"],
      ["trip", false, "checked"],
      ["health", false, "exempt"],
      ["life-event", false, "checked"],
      ["milestone", false, "checked"],
      ["interaction", false, "checked"],
      ["preference", false, "checked"],
      ["gift", false, "checked"],
      ["conflict", false, "checked"],
      ["repair", false, "checked"],
      ["next-time", false, "checked"],
      ["care", false, "checked"],
      ["suggestion", false, "checked"],
      ["owner-note", false, "checked"],
    ];
    const observed = expectedTable.map(([kind]) => {
      const parsed = parseLogKind(kind);
      return [
        parsed,
        parsed === null ? null : isReferenceRequiredLogKind(parsed),
        parsed === null ? null : logKindLabelRule(parsed),
      ];
    });
    expect(observed).toEqual(expectedTable.map((row) => [...row]));
    expect(parseLogKind("unknown-kind")).toBeNull();
    expect(parseLogKind(42)).toBeNull();
  });

  test("isoWeekOfLocalDay handles 52-week and 53-week Dec/Jan boundaries", () => {
    const boundaryCases: readonly {
      readonly day: string;
      readonly fileKey: string;
      readonly week: string;
    }[] = [
      { day: "0001-01-01", fileKey: "0001", week: "0001-W01" },
      { day: "0099-01-01", fileKey: "0099", week: "0099-W01" },
      { day: "2020-01-01", fileKey: "2020", week: "2020-W01" },
      { day: "2020-12-31", fileKey: "2020", week: "2020-W53" },
      { day: "2021-01-01", fileKey: "2020", week: "2020-W53" },
      { day: "2021-01-03", fileKey: "2020", week: "2020-W53" },
      { day: "2021-01-04", fileKey: "2021", week: "2021-W01" },
      { day: "2024-12-29", fileKey: "2024", week: "2024-W52" },
      { day: "2024-12-30", fileKey: "2025", week: "2025-W01" },
      { day: "2025-12-28", fileKey: "2025", week: "2025-W52" },
      { day: "2025-12-29", fileKey: "2026", week: "2026-W01" },
      { day: "2026-12-31", fileKey: "2026", week: "2026-W53" },
      { day: "2027-01-01", fileKey: "2026", week: "2026-W53" },
      { day: "2027-01-03", fileKey: "2026", week: "2026-W53" },
      { day: "2027-01-04", fileKey: "2027", week: "2027-W01" },
    ];
    const actual = boundaryCases.map((entry) => {
      const localDay = parseLocalDay(entry.day);
      if (localDay === null) throw new Error(`Bad day ${entry.day}`);
      const iso = isoWeekOfLocalDay(localDay);
      return {
        day: entry.day,
        fileKey: String(iso.fileKey),
        week: String(iso.week),
      };
    });
    expect(actual).toEqual([...boundaryCases]);
  });

  test("isoWeekOfLocalDay preserves monotonic ISO-8601 week transitions across 2020 through 2027", () => {
    let cursor = "2020-01-01";
    let previousYear = 2020;
    let previousWeek = 1;
    let totalDays = 0;
    const violations: string[] = [];

    while (cursor <= "2027-12-31") {
      const localDay = parseLocalDay(cursor);
      if (localDay === null) throw new Error(`Bad day ${cursor}`);
      const iso = isoWeekOfLocalDay(localDay);
      const isoYear = Number.parseInt(String(iso.fileKey), 10);
      const isoWeek = Number.parseInt(String(iso.week).slice(6), 10);
      if (totalDays > 0) {
        const sameWeek = isoYear === previousYear && isoWeek === previousWeek;
        const nextWeek =
          isoYear === previousYear && isoWeek === previousWeek + 1;
        const nextYear = isoYear === previousYear + 1 && isoWeek === 1;
        if (!sameWeek && !nextWeek && !nextYear) {
          violations.push(
            `${cursor}: jumped from ${String(previousYear)}-W${String(previousWeek)} to ${String(iso.week)}`,
          );
        }
      }
      if (isoWeek < 1 || isoWeek > 53) {
        violations.push(`${cursor}: out-of-range week ${String(iso.week)}`);
      }
      previousYear = isoYear;
      previousWeek = isoWeek;
      totalDays += 1;
      cursor = addLocalDays(cursor, 1);
    }

    expect(totalDays).toBe(2922);
    expect(violations).toEqual([]);
  });

  test("parseEventDate accepts -, day, month, year, and valid spans while rejecting bad dates and spans", () => {
    const projectPoint = (raw: string) => {
      const parsed = parseEventDate(raw);
      if (parsed === null || parsed.kind !== "single") return parsed;
      return {
        kind: parsed.kind,
        point: {
          kind: parsed.point.kind,
          raw: parsed.point.raw,
          earliest: String(parsed.point.earliest),
          latest: String(parsed.point.latest),
        },
      };
    };
    expect(parseEventDate("-")).toEqual({ kind: "none" });
    expect(projectPoint("2026-05-01")).toEqual({
      kind: "single",
      point: {
        kind: "day",
        raw: "2026-05-01",
        earliest: "2026-05-01",
        latest: "2026-05-01",
      },
    });
    expect(projectPoint("2024-02")).toEqual({
      kind: "single",
      point: {
        kind: "month",
        raw: "2024-02",
        earliest: "2024-02-01",
        latest: "2024-02-29",
      },
    });
    expect(projectPoint("2026")).toEqual({
      kind: "single",
      point: {
        kind: "year",
        raw: "2026",
        earliest: "2026-01-01",
        latest: "2026-12-31",
      },
    });
    expect(parseEventDate("2026-05-01..2026-05-04")?.kind).toBe("span");
    expect(parseEventDate("2026-05-01..2026-05-01")).toBeNull();
    expect(parseEventDate("2026-05-04..2026-05-01")).toBeNull();
    expect(parseEventDate("2026-02-29")).toBeNull();
    expect(parseEventDate("2026-13")).toBeNull();
    expect(parseEventDate("2026-05-01..2026-05-02..2026-05-03")).toBeNull();
  });

  test("branded primitive parsers enforce exact boundaries", () => {
    expect(String(parseLogRowId("L1"))).toBe("L1");
    expect(parseLogRowId("L0")).toBeNull();
    expect(parseLogRowId("L01")).toBeNull();
    expect(String(parseWeeklyLogFileKey("2026"))).toBe("2026");
    expect(parseWeeklyLogFileKey("26")).toBeNull();
    expect(String(parseLogWeek("2026-W53"))).toBe("2026-W53");
    expect(parseLogWeek("2026-W54")).toBeNull();
    expect(String(parseLogRowSummaryText("Booked ferry tickets."))).toBe(
      "Booked ferry tickets.",
    );
    expect(parseLogRowSummaryText("-")).toBeNull();
    expect(parseLogRowSummaryText("Met\u0085today.")).toBeNull();
    expect(parseLogRowSummaryText("a".repeat(201))).toBeNull();
    expect(String(parseWeeklyLogRelativePath("weekly-log/2026.tsv"))).toBe(
      "weekly-log/2026.tsv",
    );
    expect(parseWeeklyLogRelativePath("weekly-log/notes.tsv")).toBeNull();
    expect(Number(parseBytes(0))).toBe(0);
    expect(parseBytes(-1)).toBeNull();
    expect(Number(parseLogRowCount(3))).toBe(3);
    expect(parseLogRowCount(-1)).toBeNull();
    expect(Number(parseCountedRowTotal(2))).toBe(2);
    expect(parseCountedRowTotal(1.5)).toBeNull();
  });

  test("parseLogRowSummaryText counts Unicode code points rather than UTF-16 code units", () => {
    expect(String(parseLogRowSummaryText("🌿".repeat(101)))).toBe(
      "🌿".repeat(101),
    );
    expect(String(parseLogRowSummaryText("🌿".repeat(200)))).toBe(
      "🌿".repeat(200),
    );
    expect(parseLogRowSummaryText("🌿".repeat(201))).toBeNull();
  });

  test("readWeeklyLog returns file metadata without retaining raw file text", () => {
    const wiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {
        "wiki/people/ada-mercer.md": relationshipPersonNote({
          recordId: "person_ada_mercer",
        }),
      },
    });
    mkdirSync(join(wiki, "weekly-log"), { recursive: true });
    writeFileSync(
      join(wiki, "weekly-log/2026.tsv"),
      "id\tdate\tweek\trecord\tkind\twhat\tevent\tevidence\trefs\tarchetype\tlevel\tseal\n",
    );
    const outcome = readWeeklyLog(wiki);
    expect(outcome.kind).toBe("valid");
    if (outcome.kind !== "valid") {
      throw new Error("Expected valid weekly log read outcome.");
    }
    expect(outcome.files).toHaveLength(1);
    const firstFile = outcome.files[0];
    expect(firstFile).toBeDefined();
    expect(Object.hasOwn(firstFile ?? {}, "text")).toBe(false);
  });

  test("parseWeeklyLogFiles handles > 70,000 duplicate refs without stack overflow", () => {
    const header =
      "id\tdate\tweek\trecord\tkind\twhat\tevent\tevidence\trefs\tarchetype\tlevel\tseal";
    const row1 =
      "L1\t2026-05-04\t2026-W19\tperson_ada_mercer\tinteraction\tMet at gate.\t-\tchat:msg-1\t-\t-\tnormal\t-";
    const hugeRefs = Array.from({ length: 120_000 }, () => "L1").join(", ");
    const row2 = `L2\t2026-05-05\t2026-W19\tperson_ada_mercer\tcorrection\tCorrected note.\t-\tchat:msg-2\t${hugeRefs}\t-\tnormal\t-`;
    const path = parseWeeklyLogRelativePath("weekly-log/2026.tsv");
    const fileKey = parseWeeklyLogFileKey("2026");
    if (path === null || fileKey === null) throw new Error("Bad test path.");
    const parsed = parseWeeklyLogFiles([
      { path, fileKey, text: `${header}\n${row1}\n${row2}\n` },
    ]);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.findings).toHaveLength(119_999);
    expect(parsed.findings[0]?.kind).toBe("log-row-refs");
  });

  test("rejected earlier row with empty evidence is not indexed in seenRowsById for later refs", () => {
    const header =
      "id\tdate\tweek\trecord\tkind\twhat\tevent\tevidence\trefs\tarchetype\tlevel\tseal";
    const row1 =
      "L1\t2026-05-04\t2026-W19\tperson_ada_mercer\tinteraction\tMet at gate.\t-\t-\t-\t-\tnormal\t-";
    const row2 =
      "L2\t2026-05-05\t2026-W19\tperson_ada_mercer\tcorrection\tCorrected note.\t-\tchat:msg-2\tL1\t-\tnormal\t-";
    const path = parseWeeklyLogRelativePath("weekly-log/2026.tsv");
    const fileKey = parseWeeklyLogFileKey("2026");
    if (path === null || fileKey === null) throw new Error("Bad test path.");
    const parsed = parseWeeklyLogFiles([
      { path, fileKey, text: `${header}\n${row1}\n${row2}\n` },
    ]);
    expect(parsed.rows).toEqual([]);
    expect(parsed.findings.map((finding) => finding.detail)).toEqual([
      "weekly-log/2026.tsv:2: Evidence cell is empty; cite at least one source locator or chapter reference.",
      'weekly-log/2026.tsv:3: Ref "L1" names a missing row.',
    ]);
  });

  test("unterminated final row without trailing LF is excluded from validRows while earlier rows remain valid", () => {
    const header =
      "id\tdate\tweek\trecord\tkind\twhat\tevent\tevidence\trefs\tarchetype\tlevel\tseal";
    const row1 =
      "L1\t2026-05-04\t2026-W19\tperson_ada_mercer\tinteraction\tMet at gate.\t-\tchat:msg-1\t-\t-\tnormal\t-";
    const row2 =
      "L2\t2026-05-05\t2026-W19\tperson_ada_mercer\tinteraction\tWalked home.\t-\tchat:msg-2\t-\t-\tnormal\t-";
    const path = parseWeeklyLogRelativePath("weekly-log/2026.tsv");
    const fileKey = parseWeeklyLogFileKey("2026");
    if (path === null || fileKey === null) throw new Error("Bad test path.");
    const parsed = parseWeeklyLogFiles([
      { path, fileKey, text: `${header}\n${row1}\n${row2}` },
    ]);
    expect(parsed.rows.map((row) => String(row.id))).toEqual(["L1"]);
    expect(parsed.findings).toEqual([
      {
        path: "weekly-log/2026.tsv",
        line: 3,
        kind: "log-file-shape",
        detail:
          "weekly-log/2026.tsv:3: Weekly log file must end with a single LF newline.",
      },
    ]);
  });

  test("readWeeklyLog returns unreadable when a rooted read returns fewer bytes than facts.size", () => {
    const wiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {
        "wiki/people/ada-mercer.md": relationshipPersonNote({
          recordId: "person_ada_mercer",
        }),
      },
    });
    const fullText =
      "id\tdate\tweek\trecord\tkind\twhat\tevent\tevidence\trefs\tarchetype\tlevel\tseal\n";
    mkdirSync(join(wiki, "weekly-log"), { recursive: true });
    writeFileSync(join(wiki, "weekly-log/2026.tsv"), fullText);
    const fullBytes = new TextEncoder().encode(fullText);
    const truncated = fullBytes.subarray(0, fullBytes.byteLength - 5);
    const outcome = readWeeklyLog(wiki, {
      readFile: () => ({
        kind: "read",
        bytes: truncated,
        facts: {
          dev: 1,
          ino: 1,
          uid: 0,
          gid: 0,
          mode: 0o644,
          size: fullBytes.byteLength,
          mtimeMs: 0,
        },
      }),
    });
    expect(outcome.kind).toBe("unreadable");
    if (outcome.kind !== "unreadable") throw new Error("Expected unreadable.");
    expect(outcome.failure.kind).toBe("file-truncated");
    expect(outcome.failure.path).toBe("weekly-log/2026.tsv");
    expect(weeklyLogReadFailureText(outcome.failure)).toContain("Repair:");
  });
});

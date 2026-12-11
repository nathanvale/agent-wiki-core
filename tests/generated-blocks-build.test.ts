import { describe, expect, expectTypeOf, test } from "bun:test";
import type { Check } from "../src/family/rules.ts";
import type { ArchetypeCue } from "../src/relationship/archetypes/table/rules.ts";
import { parseArchetypeKindName } from "../src/relationship/archetypes/table/text/rules.ts";
import { generatedBlockMatch } from "../src/relationship/generated-blocks/match/rules.ts";
import { buildGeneratedBlocks } from "../src/relationship/generated-blocks/rules.ts";
import type { ReadThroughState } from "../src/relationship/section/provenance/read-through/rules.ts";
import {
  type RelationshipSettings,
  assertRelationshipSettings,
} from "../src/relationship/settings/rules.ts";
import { parseWeeklyLogFiles } from "../src/relationship/weekly-log/parse/rules.ts";
import {
  type LogRowId,
  type WeeklyLogRow,
  parseLogRowId,
  parseWeeklyLogRelativePath,
  weeklyLogHeader,
} from "../src/relationship/weekly-log/rules.ts";
import {
  type ContactSourceName,
  type StoreArrival,
  parseContactSourceName,
  parseStoreArrival,
} from "../src/shared/generated-blocks/rules.ts";
import {
  type LocalDay,
  type TimeZoneName,
  isoWeekOfLocalDay,
  parseLocalDay,
  parseTimeZoneName,
  parseWeeklyLogFileKey,
} from "../src/shared/local-day/rules.ts";

function must<T>(value: T | null, label: string): T {
  if (value === null) throw new Error(`Invalid ${label}`);
  return value;
}

const mustDay = (raw: string): LocalDay => must(parseLocalDay(raw), raw);
const mustZone = (raw: string): TimeZoneName =>
  must(parseTimeZoneName(raw), raw);
const mustRowId = (raw: string): LogRowId => must(parseLogRowId(raw), raw);
const mustArrival = (value: number): StoreArrival =>
  must(parseStoreArrival(value), String(value));
const mustContactSource = (raw: string): ContactSourceName =>
  must(parseContactSourceName(raw), raw);
const mustCue = (label: string, kinds: readonly string[]): ArchetypeCue => ({
  label,
  kinds: kinds.map((raw) => must(parseArchetypeKindName(raw), raw)),
});

const readThroughAt = (id: string, store: number): ReadThroughState => ({
  logRow: { kind: "row", id: mustRowId(id) },
  store: mustArrival(store),
});

function rowLine(
  id: string,
  date: string,
  kind: string,
  what: string,
  extra?: {
    readonly event?: string;
    readonly refs?: string;
    readonly level?: string;
  },
): string {
  const week = isoWeekOfLocalDay(mustDay(date)).week;
  return [
    id,
    date,
    week,
    "person_ada",
    kind,
    what,
    extra?.event ?? "-",
    "chat:msg-1",
    extra?.refs ?? "-",
    "-",
    extra?.level ?? "normal",
    "-",
  ].join("\t");
}
function parseRows(lines: readonly string[]): readonly WeeklyLogRow[] {
  const path = parseWeeklyLogRelativePath("weekly-log/2026.tsv");
  const fileKey = parseWeeklyLogFileKey("2026");
  if (path === null || fileKey === null) throw new Error("Invalid file meta.");
  const outcome = parseWeeklyLogFiles([
    { path, fileKey, text: `${[weeklyLogHeader, ...lines].join("\n")}\n` },
  ]);
  if (outcome.findings.length > 0) {
    throw new Error(outcome.findings.map((f) => f.detail).join("; "));
  }
  return outcome.rows;
}

function defaultBuildInput(
  overrides: Partial<Parameters<typeof buildGeneratedBlocks>[0]> = {},
): Parameters<typeof buildGeneratedBlocks>[0] {
  return {
    recordId: "person_ada",
    now: new Date("2026-12-01T09:00:00Z"),
    timeZone: mustZone("UTC"),
    noteLevel: "normal",
    allRecordRows: [],
    eligibleItems: [],
    scheduledSources: new Set(["calendar"]),
    cues: [],
    existingChapterKeys: new Set(),
    readThrough: { logRow: { kind: "none" }, store: mustArrival(0) },
    ...overrides,
  };
}

describe("generated-blocks types and RelationshipSettings.birthdays", () => {
  test("Check accepts view and RelationshipSettings validates optional birthdays callback", () => {
    expectTypeOf<"view">().toExtend<Check>();
    expectTypeOf<RelationshipSettings["birthdays"]>().toEqualTypeOf<
      | ((
          recordId: string,
          from: LocalDay,
          to: LocalDay,
          options: { readonly signal: AbortSignal },
        ) => Promise<
          readonly {
            readonly date: string;
            readonly contactSource: string;
          }[]
        >)
      | undefined
    >();
    const validSettings: RelationshipSettings = {
      sectionHeading: "Relationship",
      labelWords: ["needy"],
      toneWords: ["always"],
      writtenSources: ["chat"],
      emptyHeadings: ["Notes"],
      birthdays: () => Promise.resolve([]),
    };
    expect(() => assertRelationshipSettings(validSettings)).not.toThrow();
    expect(() => {
      Reflect.apply(assertRelationshipSettings, undefined, [
        { ...validSettings, birthdays: "not-a-function" },
      ]);
    }).toThrow(/birthdays must be a function/);
  });
});

describe("buildGeneratedBlocks: brief and Coming up literal oracles", () => {
  test("builds 5-line brief with Next phrasing, composed cues in turn, Open loop last, chapter links only when present, and Coming up table", () => {
    const rows = parseRows([
      rowLine("L1", "2026-10-12", "plan", "Multi-day weekend plan", {
        event: "2026-12-05..2026-12-07",
      }),
      rowLine("L2", "2026-10-15", "plan", "Walk, trail entrance at 9", {
        event: "2026-12-06",
      }),
      rowLine("L3", "2026-10-18", "care", "Studio lease is up next month"),
      rowLine(
        "L4",
        "2026-10-20",
        "next-time",
        "How the pottery kiln repair went",
      ),
      rowLine(
        "L5",
        "2026-11-01",
        "commitment",
        "I still owe the podcast recommendation",
        {
          event: "2026-11-15",
        },
      ),
      rowLine(
        "L6",
        "2026-11-02",
        "suggestion",
        "care: Pending suggestion must never appear",
      ),
      rowLine("L7", "2026-11-03", "commitment", "Closed item must disappear", {
        event: "2026-12-10",
      }),
      rowLine("L8", "2026-11-04", "done", "Returned the book", { refs: "L7" }),
      rowLine("L9", "2026-10-22", "booking", "Dinner reservation confirmed", {
        event: "2026-12-14",
      }),
    ]);
    const readThrough: ReadThroughState = {
      logRow: { kind: "row", id: mustRowId("L9") },
      store: mustArrival(4),
    };
    const result = buildGeneratedBlocks({
      recordId: "person_ada",
      now: new Date("2026-12-01T09:15:42Z"),
      timeZone: mustZone("UTC"),
      noteLevel: "normal",
      allRecordRows: rows,
      eligibleItems: [
        {
          source: "calendar",
          record: "person_ada",
          kind: "event",
          locator: "calendar:evt-1",
          occurredMilliseconds: Date.parse("2026-12-06T09:00:00Z"),
        },
      ],
      scheduledSources: new Set(["calendar"]),
      cues: [
        mustCue("Go gently", ["care"]),
        mustCue("Ask about", ["next-time"]),
        mustCue("Booked", ["booking"]),
        mustCue("Go gently", ["care"]),
      ],
      existingChapterKeys: new Set(["2026-10"]),
      chapterWindows: [
        {
          key: "2026-10",
          firstLocalDate: mustDay("2026-10-01"),
          lastLocalDate: mustDay("2026-10-31"),
        },
      ],
      birthdays: [
        {
          date: mustDay("2026-12-21"),
          contactSource: mustContactSource("google"),
        },
        {
          date: mustDay("2027-01-10"),
          contactSource: mustContactSource("google"),
        },
      ],
      readThrough,
    });

    expect(result.buildMinuteMs).toBe(Date.parse("2026-12-01T09:15:00Z"));
    expect(result.nextTimeField).toBe("2026-12-06 · Walk, trail entrance at 9");
    expect(result.brief.plain).toBe(
      [
        "### The story so far",
        "- **Next:** Walk on Sunday 6 December, trail entrance at 9 ([2026-10](#^c-2026-10))",
        "- **Go gently:** Studio lease is up next month ([2026-10](#^c-2026-10))",
        "- **Ask about:** How the pottery kiln repair went ([2026-10](#^c-2026-10))",
        "- **Booked:** Dinner reservation confirmed ([2026-10](#^c-2026-10))",
        "- **Open loop:** I still owe the podcast recommendation",
      ].join("\n"),
    );
    expect(result.brief.fields).toBe(
      "claim evidence 1: calendar:evt-1, log L2 | 2: log L3 | 3: log L4 | 4: log L9 | 5: log L5; read log L9, store 4",
    );
    expect(result.comingUp.plain).toBe(
      [
        "### Coming up",
        "| Date | What |",
        "| --- | --- |",
        "| 2026-11-15 | I still owe the podcast recommendation |",
        "| 2026-12-05 | Multi-day weekend plan |",
        "| 2026-12-06 | event |",
        "| 2026-12-06 | How the pottery kiln repair went |",
        "| 2026-12-06 | Walk, trail entrance at 9 |",
        "| 2026-12-14 | Dinner reservation confirmed |",
        "| 2026-12-21 | Birthday |",
        "| no date | Studio lease is up next month |",
      ].join("\n"),
    );
    expect(result.comingUp.fields).toBe(
      "claim evidence 1: log L5 | 2: log L1 | 3: calendar:evt-1 | 4: log L4 | 5: log L2 | 6: log L9 | 7: contact google | 8: log L3; read log L9, store 4",
    );
  });

  test("truncates brief at maxBriefLines (5) when 6 cues are available", () => {
    const rows = parseRows([
      rowLine("L1", "2026-11-01", "care", "Care item"),
      rowLine("L2", "2026-11-02", "next-time", "Next-time item"),
      rowLine("L3", "2026-11-03", "booking", "Booking item", {
        event: "2026-12-14",
      }),
      rowLine("L4", "2026-11-04", "plan", "Plan item", { event: "2026-12-15" }),
      rowLine("L5", "2026-11-05", "commitment", "Open loop truncated", {
        event: "2026-12-16",
      }),
    ]);
    const result = buildGeneratedBlocks(
      defaultBuildInput({
        allRecordRows: rows,
        cues: [
          mustCue("Go gently", ["care"]),
          mustCue("Ask about", ["next-time"]),
          mustCue("Booked", ["booking"]),
          mustCue("Plans", ["plan"]),
        ],
        readThrough: {
          logRow: { kind: "row", id: mustRowId("L5") },
          store: mustArrival(0),
        },
      }),
    );
    expect(result.brief.plain.split("\n")).toEqual([
      "### The story so far",
      "- **Next:** Nothing booked yet",
      "- **Go gently:** Care item",
      "- **Ask about:** Next-time item",
      "- **Booked:** Booking item",
      "- **Plans:** Plan item",
    ]);
    expect(result.brief.plain).not.toContain("Open loop truncated");
    expect(result.brief.fields).toBe(
      "claim evidence 2: log L1 | 3: log L2 | 4: log L3 | 5: log L4; read log L5, store 0",
    );
  });

  test("emits Nothing booked yet omitted from map and header-only Coming up when empty", () => {
    const result = buildGeneratedBlocks(
      defaultBuildInput({ now: new Date("2026-12-01T09:15:00Z") }),
    );
    expect(result.nextTimeField).toBeNull();
    expect(result.brief.plain).toBe(
      "### The story so far\n- **Next:** Nothing booked yet",
    );
    expect(result.brief.fields).toBe(
      "claim evidence none; read log none, store 0",
    );
    expect(result.comingUp.plain).toBe(
      "### Coming up\n| Date | What |\n| --- | --- |",
    );
    expect(result.comingUp.fields).toBe(
      "claim evidence none; read log none, store 0",
    );
  });

  test("redacts contact values, escapes brackets including angle-bracket links in brief, escapes pipes in Coming up, and hides withheld high rows on normal notes", () => {
    const rows = parseRows([
      rowLine(
        "L1",
        "2026-11-10",
        "commitment",
        "See [x](<#^c-2026-10>) | email ada@example.com",
        { event: "2026-12-10" },
      ),
      rowLine("L2", "2026-11-12", "care", "Private medical note", {
        level: "high",
      }),
    ]);
    const shared = {
      allRecordRows: rows,
      cues: [mustCue("Go gently", ["care"])],
      readThrough: {
        logRow: { kind: "row" as const, id: mustRowId("L2") },
        store: mustArrival(0),
      },
    };
    const normalResult = buildGeneratedBlocks(defaultBuildInput(shared));
    expect(normalResult.brief.plain).toContain("\\[x\\](<#^c-2026-10>)");
    expect(normalResult.brief.plain).not.toContain("ada@example.com");
    expect(normalResult.brief.plain).not.toContain("Private medical note");
    expect(normalResult.comingUp.plain).toContain("\\|");
    expect(normalResult.comingUp.plain).not.toContain("ada@example.com");

    const highResult = buildGeneratedBlocks(
      defaultBuildInput({ ...shared, noteLevel: "high" }),
    );
    expect(highResult.brief.plain).toContain(
      "- **Go gently:** Private medical note",
    );
  });

  test("generatedBlockMatch ignores read-through state and re-keys positions when ignoreBirthdays drops a sandwiched birthday row", () => {
    const rows = parseRows([
      rowLine("L1", "2026-11-01", "commitment", "Early item", {
        event: "2026-12-05",
      }),
      rowLine("L2", "2026-11-02", "commitment", "Late item", {
        event: "2026-12-20",
      }),
    ]);
    const withBirthday = buildGeneratedBlocks(
      defaultBuildInput({
        allRecordRows: rows,
        birthdays: [
          {
            date: mustDay("2026-12-12"),
            contactSource: mustContactSource("google"),
          },
        ],
        readThrough: readThroughAt("L2", 1),
      }),
    );
    const withoutBirthday = buildGeneratedBlocks(
      defaultBuildInput({
        allRecordRows: rows,
        readThrough: readThroughAt("L2", 9),
      }),
    );
    expect(
      generatedBlockMatch({
        existing: withBirthday.comingUp,
        rebuilt: withoutBirthday.comingUp,
        ignoreBirthdays: true,
      }),
    ).toEqual({ equal: true });
    expect(
      generatedBlockMatch({
        existing: withBirthday.comingUp,
        rebuilt: withoutBirthday.comingUp,
        ignoreBirthdays: false,
      }),
    ).toEqual({ equal: false });
  });

  test("generatedBlockMatch does not drop non-Birthday or mixed-evidence rows citing contact when ignoreBirthdays is true", () => {
    const rows = parseRows([
      rowLine("L1", "2026-11-01", "commitment", "Early item", {
        event: "2026-12-05",
      }),
    ]);
    const clean = buildGeneratedBlocks(
      defaultBuildInput({
        allRecordRows: rows,
        readThrough: readThroughAt("L1", 1),
      }),
    );
    const comingUpWith = (extraRow: string, fields: string) => ({
      plain: `### Coming up\n| Date | What |\n| --- | --- |\n| 2026-12-05 | Early item |\n${extraRow}`,
      fields,
    });
    const malformedCoffee = comingUpWith(
      "| 2026-12-12 | Coffee |",
      "claim evidence 1: log L1 | 2: contact google; read log L1, store 1",
    );
    expect(
      generatedBlockMatch({
        existing: malformedCoffee,
        rebuilt: clean.comingUp,
        ignoreBirthdays: true,
      }),
    ).toEqual({ equal: false });

    const mixedEvidenceBirthday = comingUpWith(
      "| 2026-12-12 | Birthday |",
      "claim evidence 1: log L1 | 2: log L1, contact google; read log L1, store 1",
    );
    expect(
      generatedBlockMatch({
        existing: mixedEvidenceBirthday,
        rebuilt: clean.comingUp,
        ignoreBirthdays: true,
      }),
    ).toEqual({ equal: false });
  });

  test("property check: buildGeneratedBlocks Coming up sort is permutation-invariant across input orders", () => {
    const rows = parseRows([
      rowLine("L1", "2026-11-01", "commitment", "Alpha task", {
        event: "2026-12-10",
      }),
      rowLine("L2", "2026-11-02", "plan", "Beta task", { event: "2026-12-10" }),
      rowLine("L3", "2026-11-03", "care", "Undated care"),
    ]);
    const items = [
      {
        source: "calendar",
        record: "person_ada",
        kind: "event",
        locator: "calendar:evt-b",
        occurredMilliseconds: Date.parse("2026-12-10T10:00:00Z"),
      },
      {
        source: "calendar",
        record: "person_ada",
        kind: "event",
        locator: "calendar:evt-a",
        occurredMilliseconds: Date.parse("2026-12-10T10:00:00Z"),
      },
    ];
    const readThrough: ReadThroughState = {
      logRow: { kind: "row", id: mustRowId("L3") },
      store: mustArrival(2),
    };
    const first = buildGeneratedBlocks(
      defaultBuildInput({
        allRecordRows: rows,
        eligibleItems: items,
        readThrough,
      }),
    );
    const reversed = buildGeneratedBlocks(
      defaultBuildInput({
        allRecordRows: [...rows].reverse(),
        eligibleItems: [...items].reverse(),
        readThrough,
      }),
    );
    expect(reversed.comingUp).toEqual(first.comingUp);
    expect(reversed.brief).toEqual(first.brief);
  });
});

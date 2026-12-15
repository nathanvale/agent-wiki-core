import { describe, expect, test } from "bun:test";
import {
  type MorningLineLists,
  morningLineAnswerOf,
  morningLineFallback,
  morningLineLimit,
  morningLineOf,
} from "../src/relationship/rhythm-status/morning-line/rules.ts";
import { rhythmStatusReplyOf } from "../src/relationship/rhythm-status/rules.ts";
import type { RhythmStatusLists } from "../src/relationship/rhythm-status/rules.ts";
import {
  pushCalendarItems,
  runBriefRefreshInProcess,
} from "./support/brief-refresh.ts";
import { seededRandom } from "./support/block-marker-notes.ts";
import { pushBatchInProcess } from "./support/chapter-plan.ts";
import { exitCodeOf, runFixtureCliProcess } from "./support/fixture-process.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { parseJsonRecord } from "./support/json.ts";
import {
  rhythmCli,
  rhythmProcessEnvironment,
  rhythmStatusEnvelope,
  rhythmWiki,
} from "./support/rhythm-status.ts";
import { writeOpenRowsLogFile } from "./support/weekly-log-open-rows.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const emojiSequence = "\u{1F469}\u{200D}\u{1F33E}";
const decomposedAccent = "Ame\u{0301}lie";
const softHyphen = "\u{00AD}";
const flag = "\u{1F1F5}\u{1F1F9}";

function worstTitle(index: number): string {
  return `${decomposedAccent}${softHyphen} ${emojiSequence} Number${String(index)}`;
}

function oneLineOracle(text: string): string {
  return text.replaceAll(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").trim();
}

function codePoints(text: string): number {
  return [...text].length;
}

const problemLine120 = `${"p".repeat(118)}ok`;
const zeroNeedsOwner = {
  suggestions: 0,
  dueNextTimeNotes: 0,
  staleFacts: 0,
  reconfirmations: 0,
  proposedReopens: 0,
} as const;

function worstLists(
  overrides: Partial<MorningLineLists> = {},
): MorningLineLists {
  return {
    today: Array.from({ length: 12 }, (_, index) => ({
      record: `person_${String(index)}`,
      title: worstTitle(index),
    })),
    briefs: { rebuiltToday: 1234 },
    checkIn: { done: false },
    chapters: Array.from({ length: 12 }, () => ({})),
    needsOwner: {
      suggestions: 345,
      dueNextTimeNotes: 67,
      staleFacts: 89,
      reconfirmations: 0,
      proposedReopens: 0,
    },
    problems: [
      { line: problemLine120 },
      { line: "Second." },
      { line: "Third." },
      { line: "Fourth." },
    ],
    ...overrides,
  };
}

function builtLine(lists: MorningLineLists): string {
  const answer = morningLineOf(lists);
  if (answer.kind !== "built") {
    throw new Error(`Expected a built line, got ${String(answer.length)}.`);
  }
  return answer.line;
}

function splitGraphemeFault(line: string, titles: readonly string[]): string {
  const todayPart = line.slice(
    line.indexOf("Today: ") + "Today: ".length,
    line.indexOf(". Briefs rebuilt:"),
  );
  const shown = todayPart.replace(/ ?\+\d+ more$/u, "");
  if (shown === "nobody booked" && titles.length === 0) return "";
  const cleaned = new Set(titles.map(oneLineOracle));
  const faults = shown === "" ? [] : shown.split(", ");
  return faults.filter((title) => !cleaned.has(title)).join(" | ");
}

describe("morning line, pure", () => {
  test("the empty lists give the fixed empty line", () => {
    expect(
      builtLine({
        today: [],
        briefs: { rebuiltToday: 0 },
        checkIn: { done: true },
        chapters: [],
        needsOwner: zeroNeedsOwner,
        problems: [],
      }),
    ).toBe(
      "Problems: none. Today: nobody booked. Briefs rebuilt: 0. Needs you: nothing.",
    );
  });

  test("the worst case fits 200 code points, opens with the first problem line, splits no grapheme and holds no soft hyphen", () => {
    const line = builtLine(worstLists());
    expect(codePoints(line)).toBeLessThanOrEqual(200);
    expect(line).toStartWith(`Problems: ${problemLine120.slice(0, 20)}`);
    expect(line).not.toContain(softHyphen);
    expect(
      splitGraphemeFault(
        line,
        Array.from({ length: 12 }, (_, index) => worstTitle(index)),
      ),
    ).toBe("");
    expect(line).toContain("Today: +12 more.");
    expect(line).toContain("Needs you: +5 more.");
    expect(line).toContain(" +3 more. Today:");
  });

  function flagCutOf(rebuiltToday: number) {
    const line = builtLine(
      worstLists({
        briefs: { rebuiltToday },
        problems: Array.from({ length: 12_346 }, (_, index) => ({
          line: index === 0 ? flag.repeat(100) : "Next.",
        })),
      }),
    );
    const problemPart = line.slice(
      "Problems: ".length,
      line.indexOf(" +12345 more."),
    );
    const room =
      morningLineLimit - (codePoints(line) - codePoints(problemPart));
    return { line, problemPart, room };
  }

  test.each([
    { rebuiltToday: 123_456_789_012_345 },
    { rebuiltToday: 1_234_567_890_123_456 },
  ])(
    "cut step 3 cuts a first problem line of flags at a grapheme with ... and uses all but at most one code point of its room (rebuilt $rebuiltToday)",
    ({ rebuiltToday }) => {
      const { line, problemPart, room } = flagCutOf(rebuiltToday);
      expect(codePoints(line)).toBeLessThanOrEqual(200);
      expect(problemPart).toEndWith("...");
      const keptGraphemes = [
        ...graphemes.segment(problemPart.slice(0, -3)),
      ].map((part) => part.segment);
      expect(keptGraphemes.length).toBeGreaterThan(0);
      expect(keptGraphemes.filter((part) => part !== flag)).toEqual([]);
      expect(room - codePoints(problemPart)).toBeLessThan(2);
    },
  );

  test("the two flag cases leave rooms of both parities, so a cut by code points would split a flag in one of them", () => {
    expect(
      new Set([
        flagCutOf(123_456_789_012_345).room % 2,
        flagCutOf(1_234_567_890_123_456).room % 2,
      ]),
    ).toEqual(new Set([0, 1]));
  });

  test("a twelve-title today drops titles from the end into +N more before touching Needs you", () => {
    const line = builtLine(
      worstLists({
        problems: [],
        needsOwner: { ...zeroNeedsOwner, suggestions: 1 },
        chapters: [],
        checkIn: { done: true },
        today: Array.from({ length: 12 }, (_, index) => ({
          record: `person_${String(index)}`,
          title: `Person Number ${String(index)}`,
        })),
      }),
    );
    expect(codePoints(line)).toBeLessThanOrEqual(200);
    expect(line).toMatch(/Today: Person Number 0, .* \+\d+ more\./u);
    expect(line).toEndWith("Needs you: 1 suggestion.");
  });

  test.each([
    { name: "needsOwner", overrides: { needsOwner: null } },
    { name: "checkIn", overrides: { checkIn: null } },
    { name: "chapters", overrides: { chapters: null } },
  ] satisfies readonly {
    readonly name: string;
    readonly overrides: Partial<MorningLineLists>;
  }[])("a null $name input alone gives Needs you: unknown", ({ overrides }) => {
    expect(
      builtLine(worstLists({ problems: [], today: [], ...overrides })),
    ).toEndWith("Needs you: unknown.");
  });

  test("worst-case titles that keep their place are shown whole, cleaned to one line, with no soft hyphen", () => {
    const titles = [worstTitle(0), worstTitle(1)];
    const line = builtLine(
      worstLists({
        problems: [],
        checkIn: { done: true },
        chapters: [],
        needsOwner: zeroNeedsOwner,
        today: titles.map((title, index) => ({
          record: `person_${String(index)}`,
          title,
        })),
      }),
    );
    expect(line).toContain(
      `Today: ${titles.map(oneLineOracle).join(", ")}. Briefs rebuilt:`,
    );
    expect(line).not.toContain(softHyphen);
    expect(splitGraphemeFault(line, titles)).toBe("");
  });

  test("morningLineAnswerOf gives over-limit for 201 code points without throwing, and the reply takes the fallback", () => {
    const answer = morningLineAnswerOf("x".repeat(201));
    expect(answer).toEqual({ kind: "over-limit", length: 201 });
    expect(morningLineAnswerOf("x".repeat(200)).kind).toBe("built");
    expect(morningLineLimit).toBe(200);
    const lists: RhythmStatusLists = {
      today: [],
      briefs: { rebuiltToday: 0, outOfDate: [] },
      uncited: [],
      checkIn: null,
      chapters: [],
      needsOwner: null,
      pendingSuggestions: [],
      problems: [],
    };
    const fallback =
      "Problems: the morning line could not be built. Run rhythm status --json.";
    expect(morningLineFallback).toBe(fallback);
    const reply = rhythmStatusReplyOf(lists, answer);
    expect(reply.message).toBe(fallback);
    expect(reply.data.morningLine).toBe(fallback);
    expect(reply.data.problems).toEqual([
      {
        raisedBy: "rhythm-status",
        kind: "morning-line-over-limit",
        detail:
          "The morning line came to 201 code points, over its limit. Repair: run rhythm status --wiki <root> --json and read the lists.",
        line: fallback,
      },
    ]);
  });
});

async function morningLineOfWiki(
  cli: ReturnType<typeof rhythmCli>,
  wiki: string,
) {
  return await rhythmStatusEnvelope(cli, wiki);
}

const titleParts = [
  "Ada",
  "Mercer",
  emojiSequence,
  flag,
  decomposedAccent,
  softHyphen,
  "\n",
  "\t",
  "\u{200B}",
  "x".repeat(40),
] as const;

function pick<T>(random: () => number, values: readonly T[]): T {
  const value = values[Math.floor(random() * values.length)];
  if (value === undefined) throw new Error("Expected a value to pick.");
  return value;
}

function generatedText(random: () => number, parts: number): string {
  return Array.from({ length: parts }, () => pick(random, titleParts)).join(
    " ",
  );
}

function generatedLists(random: () => number): MorningLineLists {
  const count = (limit: number) => Math.floor(random() * limit);
  const known = random() < 0.8;
  return {
    today: Array.from({ length: count(16) }, (_, index) => ({
      record: `person_${String(index)}`,
      title: generatedText(random, 1 + count(4)),
    })),
    briefs: { rebuiltToday: count(1_000_000) },
    checkIn: known ? { done: random() < 0.5 } : null,
    chapters: known ? Array.from({ length: count(30) }, () => ({})) : null,
    needsOwner: known
      ? {
          suggestions: count(100_000),
          dueNextTimeNotes: count(100_000),
          staleFacts: count(100_000),
          reconfirmations: count(100_000),
          proposedReopens: count(100_000),
        }
      : null,
    problems: Array.from({ length: count(20) }, () => ({
      line: `${generatedText(random, 1 + count(6))}.`,
    })),
  };
}

function lineShapeFaults(lists: MorningLineLists, line: string): string {
  const faults = [
    ...(codePoints(line) > 200 ? ["over 200"] : []),
    ...(line.startsWith("Problems: ") ? [] : ["no Problems opening"]),
    ...(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(line) ? ["control or format"] : []),
    ...(line.includes(
      `. Briefs rebuilt: ${String(lists.briefs?.rebuiltToday)}. Needs you: `,
    )
      ? []
      : ["briefs count"]),
    ...(lists.problems.length === 0 && !line.startsWith("Problems: none.")
      ? ["empty problems"]
      : []),
    ...(lists.today?.length === 0 && !line.includes("Today: nobody booked.")
      ? ["empty today"]
      : []),
    ...(lists.needsOwner === null && !line.endsWith("Needs you: unknown.")
      ? ["unknown needs"]
      : []),
    ...(splitGraphemeFault(
      line,
      (lists.today ?? []).map((entry) => entry.title),
    ) === ""
      ? []
      : ["split title"]),
  ];
  return faults.length === 0 ? "" : `${faults.join(", ")}: ${line}`;
}

describe("morning line, generated", () => {
  test("five hundred generated lists each build a line within 200 code points that keeps its shape", () => {
    const random = seededRandom(440);
    const faults = Array.from({ length: 500 }, () => {
      const lists = generatedLists(random);
      const answer = morningLineOf(lists);
      return answer.kind === "built"
        ? lineShapeFaults(lists, answer.line)
        : `over limit at ${String(answer.length)}`;
    }).filter((fault) => fault !== "");
    expect(faults).toEqual([]);
  });
});

describe("morning line, on a wiki", () => {
  test("an empty wiki gives the empty line", async () => {
    const stateHome = newStateHome();
    const wiki = rhythmWiki([]);
    const envelope = await morningLineOfWiki(rhythmCli(stateHome), wiki);
    expect(envelope.message).toBe(
      "Problems: none. Today: nobody booked. Briefs rebuilt: 0. Needs you: nothing.",
    );
  });

  test("two people today, three records rebuilt, one suggestion and one missed night give the recorded line, with no path, record ID, locator or fingerprint", async () => {
    const stateHome = newStateHome();
    const wiki = rhythmWiki([
      { recordId: "person_ada", name: "Ada Mercer" },
      { recordId: "person_bea", name: "Bea Quill", level: "high" },
      { recordId: "person_cy", name: "Cy Lark" },
    ]);
    const cli = rhythmCli(stateHome, {
      ingestionClock: "2026-05-13T11:59:00Z",
    });
    await pushCalendarItems(cli, wiki, [
      { id: "cal-1", record: "person_bea", occurred: "2026-05-15T15:00:00Z" },
      { id: "cal-2", record: "person_ada", occurred: "2026-05-15T18:00:00Z" },
    ]);
    await pushBatchInProcess(cli, wiki, {
      version: 1,
      source: "chat",
      window: { from: "2026-05-11T00:00:00Z", through: "2026-05-15T00:00:00Z" },
      records: ["person_ada"],
      items: [
        {
          id: "c1",
          kind: "interaction",
          record: "person_ada",
          locator: "chat:c1",
          occurred: "2026-05-12T10:00:00Z",
          channel: "direct",
        },
      ],
    });
    writeOpenRowsLogFile(wiki, "2026.tsv", [
      "L1\t2026-05-12\t2026-W20\tperson_ada\tsuggestion\tconflict: Missed call tension.\t-\tchat:c1\t-\t-\tnormal\t-",
    ]);
    for (const record of ["person_ada", "person_bea", "person_cy"]) {
      const refreshed = await runBriefRefreshInProcess(cli, wiki, [
        "--record",
        record,
      ]);
      expect(refreshed.exitCode, refreshed.envelope.message).toBe(0);
    }
    const envelope = await morningLineOfWiki(rhythmCli(stateHome), wiki);
    expect(envelope.message).toBe(
      "Problems: No evidence pushed for over a day. Check that the nightly run ran. Today: a record, Ada Mercer. Briefs rebuilt: 3. Needs you: 3 chapters to close, 1 suggestion.",
    );
    expect(codePoints(envelope.message)).toBeLessThanOrEqual(200);
    const forbidden = [
      "person_ada",
      "person_bea",
      "person_cy",
      "chat:c1",
      "calendar:cal-1",
      "calendar:cal-2",
      "wiki/",
      ".md",
      "L1",
    ];
    expect(forbidden.filter((word) => envelope.message.includes(word))).toEqual(
      [],
    );
  });

  test(
    "a real process prints the morning line first in plain output, equal to data.morningLine, for twelve worst-case titles",
    async () => {
      const stateHome = newStateHome();
      const people = Array.from({ length: 12 }, (_, index) => ({
        recordId: `person_${String(index)}`,
        name: `Person Number${String(index)}`,
        title: worstTitle(index),
      }));
      const wiki = rhythmWiki(people);
      await pushCalendarItems(
        rhythmCli(stateHome),
        wiki,
        people.map((person, index) => ({
          id: `cal-${String(index)}`,
          record: person.recordId,
          occurred: `2026-05-15T${String(13 + (index % 9)).padStart(2, "0")}:00:00Z`,
        })),
      );
      const argv = ["rhythm", "status", "--wiki", wiki];
      const env = rhythmProcessEnvironment(stateHome);
      const json = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv: [...argv, "--json"],
        env,
      });
      expect(
        exitCodeOf(json, "rhythm status --json"),
        `${json.stderr}${json.stdout}`,
      ).toBe(0);
      const data = parseJsonRecord(json.stdout, "rhythm status")["result"];
      const morningLine: unknown =
        typeof data === "object" && data !== null
          ? Reflect.get(Reflect.get(data, "data") ?? {}, "morningLine")
          : undefined;
      if (typeof morningLine !== "string") {
        throw new Error(`Expected a morning line in ${json.stdout}`);
      }
      expect(codePoints(morningLine)).toBeLessThanOrEqual(200);
      expect(morningLine).toContain(" more. Briefs rebuilt:");
      const plain = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv,
        env,
      });
      expect(
        exitCodeOf(plain, "rhythm status"),
        `${plain.stderr}${plain.stdout}`,
      ).toBe(0);
      expect(plain.stdout.split("\n")[0]).toBe(morningLine);
    },
    testTimeoutForCommands(3),
  );
});

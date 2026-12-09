import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { chapterPlanPlainLines } from "../src/relationship/chapter-plan/plain/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  expectedThreeQuestions,
  pushBatchInProcess,
  recordedChapter,
} from "./support/chapter-plan.ts";
import { readObject, readString } from "./support/json.ts";
import { expectPlainCovers } from "./support/output-checks.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { root, spawnCliPlain, testTimeoutForCommands } from "./support/wiki.ts";

const realProcessTimeout = testTimeoutForCommands(6);
const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
const fixedClock = "2026-05-15T12:00:00Z";
type PlainCliOptions = {
  readonly clock?: string;
  readonly chapterLength?: "monthly" | "quarterly";
};

function mountedPlanCli(stateHome: string, options: PlainCliOptions = {}) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: options.chapterLength ?? "monthly",
      clock: () => new Date(options.clock ?? fixedClock),
    },
  });
}

function realProcessEnv(
  stateHome: string,
  options: PlainCliOptions = {},
): Readonly<Record<string, string>> {
  return {
    XDG_STATE_HOME: stateHome,
    FIXTURE_WIKI_INGESTION: "on",
    FIXTURE_WIKI_RELATIONSHIP: "on",
    FIXTURE_WIKI_CLOCK: options.clock ?? fixedClock,
    FIXTURE_WIKI_CHAPTER_LENGTH: options.chapterLength ?? "monthly",
  };
}

type CoverageGapFixture = {
  readonly data: readonly {
    readonly source: string;
    readonly firstLocalDate: string;
    readonly lastLocalDate: string;
  }[];
  readonly lines: readonly string[];
};

const coverageGapFixtures: readonly CoverageGapFixture[] = [
  { data: [], lines: [] },
  {
    data: [
      {
        source: "chat",
        firstLocalDate: "2026-04-10",
        lastLocalDate: "2026-04-10",
      },
    ],
    lines: ["Coverage gaps:", "- chat: 2026-04-10"],
  },
  {
    data: [
      {
        source: "chat",
        firstLocalDate: "2026-04-01",
        lastLocalDate: "2026-04-15",
      },
      {
        source: "mail",
        firstLocalDate: "2026-04-01",
        lastLocalDate: "2026-04-30",
      },
    ],
    lines: [
      "Coverage gaps:",
      "- chat: 2026-04-01 to 2026-04-15",
      "- mail: 2026-04-01 to 2026-04-30",
    ],
  },
];

function buildPlainCombinationCase(input: {
  readonly due: boolean;
  readonly hasSkipped: boolean;
  readonly gaps: CoverageGapFixture;
  readonly hasEarlier: boolean;
  readonly hasQuestions: boolean;
}) {
  const lastLocalDate = input.due ? "2026-04-30" : "2026-04-15";
  const summaryStem = input.due
    ? "1 Apr to 30 Apr 2026 · 1 text · no gaps"
    : "1 Apr to 15 Apr 2026 so far · 1 text · no gaps";
  const provenanceStem =
    "window 2026-04-01 to 2026-04-30 Europe/Lisbon; counted 1 text";
  const envelope = {
    result: {
      data: {
        window: {
          firstLocalDate: "2026-04-01",
          lastLocalDate,
          timeZone: "Europe/Lisbon",
        },
        chapterKey: "2026-04",
        windowLabel: "2026-04 April",
        chapterLength: "monthly",
        cutoff: "2026-05-15T13:00:00+01:00",
        due: input.due,
        dueOn: "2026-05-01",
        summaryStem,
        provenanceStem,
        skippedSpan: input.hasSkipped
          ? { firstLocalDate: "2026-03-01", lastLocalDate: "2026-03-31" }
          : null,
        coverageGaps: input.gaps.data,
        forEarlierChapters: input.hasEarlier
          ? [
              {
                chapterKey: "2026-02",
                localDay: "2026-02-14",
                locator: "reflection:feb-14",
              },
            ]
          : [],
        questions: input.hasQuestions ? [...expectedThreeQuestions] : [],
      },
    },
  };
  const expected = [
    `Window: 2026-04-01 to ${lastLocalDate} (Europe/Lisbon) [2026-04, monthly]`,
    "Cutoff: 2026-05-15T13:00:00+01:00",
    input.due ? "Status: due" : "Status: not due (due on 2026-05-01)",
    "Window label: 2026-04 April",
    `Summary stem: ${summaryStem}`,
    `Provenance stem: ${provenanceStem}`,
    ...(input.hasSkipped ? ["Skipped span: 2026-03-01 to 2026-03-31"] : []),
    ...input.gaps.lines,
    ...(input.hasEarlier
      ? [
          "Reflections for earlier chapters:",
          "- 2026-02 (2026-02-14): reflection:feb-14",
        ]
      : []),
    ...(input.hasQuestions
      ? [
          "Questions:",
          ...expectedThreeQuestions.map((question) => `- ${question}`),
        ]
      : []),
  ];
  return { envelope, expected };
}

describe("spec D check 7: chapter plan plain output", () => {
  test(
    "due window plain output matches What a person sees order with all optional sections in process and as a real process",
    async () => {
      const seeded = await writeRecordedBlocks([
        recordedChapter({
          key: "2025-09 September",
          heading: "2025-09 September · Autumn harvest",
          summaryLine:
            "1 Sep to 30 Sep 2025 · 12 texts · no gaps · approved by Ada",
          window: "2025-09-01 to 2025-09-30 Europe/Lisbon",
          approved: "2025-10-02 by Ada",
          appearance: "approved",
        }),
      ]);
      const cli = mountedPlanCli(seeded.stateHome);

      await pushBatchInProcess(cli, seeded.wiki, {
        version: 1,
        source: "chat",
        window: {
          from: "2025-11-01T00:00:00Z",
          through: "2025-11-20T00:00:00Z",
        },
        records: ["person_ada"],
        items: [
          {
            id: "nov-10",
            kind: "interaction",
            record: "person_ada",
            locator: "chat:nov-10",
            occurred: "2025-11-10T10:00:00Z",
            channel: "direct",
          },
        ],
      });

      await pushBatchInProcess(cli, seeded.wiki, {
        version: 1,
        source: "reflection",
        window: {
          from: "2026-05-01T00:00:00Z",
          through: "2026-05-16T00:00:00Z",
        },
        records: ["person_ada"],
        items: [
          {
            id: "sep-note",
            kind: "own-words",
            record: "person_ada",
            locator: "reflection:sep-note",
            occurred: "2026-05-15T11:00:00Z",
            text: "Remembered sharing cider in September.",
            refersTo: { from: "2025-09-10", through: "2025-09-12" },
          },
        ],
      });

      const inProcess = await cli.inProcess([
        "chapter",
        "plan",
        "--wiki",
        seeded.wiki,
        "--record",
        "person_ada",
      ]);
      expect(inProcess.kind).toBe("envelope");
      if (inProcess.kind !== "envelope") {
        throw new Error("Expected envelope from chapter plan.");
      }
      expect(inProcess.exitCode, inProcess.envelope.message).toBe(0);
      const data = readObject(
        inProcess.envelope.result.data,
        "duePlanData",
        (fields) => fields,
      );
      const provenanceStem = readString(
        data["provenanceStem"],
        "duePlanData.provenanceStem",
      );

      const expectedLines = [
        "Window: 2025-11-01 to 2025-11-30 (Europe/Lisbon) [2025-11, monthly]",
        "Cutoff: 2026-05-15T13:00:00+01:00",
        "Status: due",
        "Window label: 2025-11 November",
        "Draft level: normal",
        "Summary stem: 1 Nov to 30 Nov 2025 · 1 text · 2 gaps",
        `Provenance stem: ${provenanceStem}`,
        "Skipped span: 2025-10-01 to 2025-10-31",
        "Coverage gaps:",
        "- chat: 2025-11-20 to 2025-11-30",
        "- mail: 2025-11-01 to 2025-11-30",
        "Dangling locators:",
        "- 2025-09: 1 dangling locator",
        "Fold due: 2025-09",
        "Volume stems:",
        "- 2025 · volume, 1 chapter | 1 Jan to 31 Dec 2025 · 1 approved chapter folded on 15 May 2026.",
        "Reflections for earlier chapters:",
        "- 2025-09 (2025-09-12): reflection:sep-note",
        "Questions:",
        ...expectedThreeQuestions.map((question) => `- ${question}`),
      ];

      expect(chapterPlanPlainLines(inProcess.envelope)).toEqual(expectedLines);

      const realRun = spawnCliPlain(
        consumerCliPath,
        ["chapter", "plan", "--wiki", seeded.wiki, "--record", "person_ada"],
        {
          timeoutMilliseconds: realProcessTimeout,
          extraEnv: realProcessEnv(seeded.stateHome),
        },
      );
      expect(realRun.exitCode, realRun.stderr).toBe(0);
      expect(realRun.stderr).toBe("");
      expect(realRun.stdout).toBe(
        `${[inProcess.envelope.message, ...expectedLines].join("\n")}\n`,
      );
    },
    realProcessTimeout,
  );

  test(
    "not-due window without optional sections and irregular window with single-day gap match What a person sees in process and as a real process",
    async () => {
      const notDueSeeded = await writeRecordedBlocks([
        recordedChapter({
          key: "2026-04 April",
          heading: "2026-04 April · Seedlings planted",
          summaryLine:
            "1 Apr to 30 Apr 2026 · 12 texts · no gaps · approved by Ada",
          window: "2026-04-01 to 2026-04-30 Europe/Lisbon",
          approved: "2026-05-02 by Ada",
          appearance: "approved",
        }),
      ]);
      const notDueCli = mountedPlanCli(notDueSeeded.stateHome);
      for (const source of ["chat", "mail"] as const) {
        await pushBatchInProcess(notDueCli, notDueSeeded.wiki, {
          version: 1,
          source,
          window: {
            from: "2026-04-30T23:00:00Z",
            through: "2026-05-15T00:00:00Z",
          },
          records: ["person_ada"],
          items: [],
        });
      }

      const notDueInProcess = await notDueCli.inProcess([
        "chapter",
        "plan",
        "--wiki",
        notDueSeeded.wiki,
        "--record",
        "person_ada",
      ]);
      expect(notDueInProcess.kind).toBe("envelope");
      if (notDueInProcess.kind !== "envelope") {
        throw new Error("Expected envelope for not-due chapter plan.");
      }
      expect(notDueInProcess.exitCode, notDueInProcess.envelope.message).toBe(
        0,
      );
      const notDueData = readObject(
        notDueInProcess.envelope.result.data,
        "notDuePlanData",
        (fields) => fields,
      );
      const notDueProvenance = readString(
        notDueData["provenanceStem"],
        "notDuePlanData.provenanceStem",
      );

      const expectedNotDueLines = [
        "Window: 2026-05-01 to 2026-05-15 (Europe/Lisbon) [2026-05, monthly]",
        "Cutoff: 2026-05-15T13:00:00+01:00",
        "Status: not due (due on 2026-06-01)",
        "Window label: 2026-05 May",
        "Draft level: normal",
        "Summary stem: 1 May to 15 May 2026 so far · no messages · no gaps",
        `Provenance stem: ${notDueProvenance}`,
        "Dangling locators:",
        "- 2026-04: 1 dangling locator",
      ];

      expect(chapterPlanPlainLines(notDueInProcess.envelope)).toEqual(
        expectedNotDueLines,
      );

      const notDueReal = spawnCliPlain(
        consumerCliPath,
        [
          "chapter",
          "plan",
          "--wiki",
          notDueSeeded.wiki,
          "--record",
          "person_ada",
        ],
        {
          timeoutMilliseconds: realProcessTimeout,
          extraEnv: realProcessEnv(notDueSeeded.stateHome),
        },
      );
      expect(notDueReal.exitCode, notDueReal.stderr).toBe(0);
      expect(notDueReal.stderr).toBe("");
      expect(notDueReal.stdout).toBe(
        `${[notDueInProcess.envelope.message, ...expectedNotDueLines].join("\n")}\n`,
      );

      const irregularSeeded = await writeRecordedBlocks([
        recordedChapter({
          key: "2026-01 January",
          heading: "2026-01 January · Winter planning",
          summaryLine:
            "1 Jan to 31 Jan 2026 · 12 texts · no gaps · approved by Ada",
          window: "2026-01-01 to 2026-01-31 Europe/Lisbon",
          approved: "2026-02-02 by Ada",
          appearance: "approved",
        }),
      ]);
      const irregularClock = "2026-07-05T12:00:00Z";
      const irregularCli = mountedPlanCli(irregularSeeded.stateHome, {
        clock: irregularClock,
        chapterLength: "quarterly",
      });
      await pushBatchInProcess(irregularCli, irregularSeeded.wiki, {
        version: 1,
        source: "chat",
        window: {
          from: "2026-02-02T00:00:00Z",
          through: "2026-06-30T23:00:00Z",
        },
        records: ["person_ada"],
        items: [],
      });
      await pushBatchInProcess(irregularCli, irregularSeeded.wiki, {
        version: 1,
        source: "mail",
        window: {
          from: "2026-02-01T00:00:00Z",
          through: "2026-06-30T23:00:00Z",
        },
        records: ["person_ada"],
        items: [],
      });

      const irregularInProcess = await irregularCli.inProcess([
        "chapter",
        "plan",
        "--wiki",
        irregularSeeded.wiki,
        "--record",
        "person_ada",
      ]);
      expect(irregularInProcess.kind).toBe("envelope");
      if (irregularInProcess.kind !== "envelope") {
        throw new Error("Expected envelope for irregular chapter plan.");
      }
      expect(
        irregularInProcess.exitCode,
        irregularInProcess.envelope.message,
      ).toBe(0);
      const irregularLines = chapterPlanPlainLines(irregularInProcess.envelope);
      expect(irregularLines).toContain("Window label: 2026-02 Feb to Jun");
      expect(irregularLines).toContain("Coverage gaps:");
      expect(irregularLines).toContain("- chat: 2026-02-01");

      const irregularReal = spawnCliPlain(
        consumerCliPath,
        [
          "chapter",
          "plan",
          "--wiki",
          irregularSeeded.wiki,
          "--record",
          "person_ada",
        ],
        {
          timeoutMilliseconds: realProcessTimeout,
          extraEnv: realProcessEnv(irregularSeeded.stateHome, {
            clock: irregularClock,
            chapterLength: "quarterly",
          }),
        },
      );
      expect(irregularReal.exitCode, irregularReal.stderr).toBe(0);
      expect(irregularReal.stderr).toBe("");
      expect(irregularReal.stdout).toBe(
        `${[irregularInProcess.envelope.message, ...irregularLines].join("\n")}\n`,
      );
    },
    realProcessTimeout,
  );

  test("plain renderer preserves exact section order and optional presence across every combination of plan sections", () => {
    const booleans = [false, true] as const;
    const combinations = booleans.flatMap((due) =>
      booleans.flatMap((hasSkipped) =>
        coverageGapFixtures.flatMap((gaps) =>
          booleans.flatMap((hasEarlier) =>
            booleans.map((hasQuestions) => ({
              due,
              hasSkipped,
              gaps,
              hasEarlier,
              hasQuestions,
            })),
          ),
        ),
      ),
    );
    expect(combinations.length).toBe(48);
    for (const combo of combinations) {
      const { envelope, expected } = buildPlainCombinationCase(combo);
      const rendered = chapterPlanPlainLines(envelope);
      expect(rendered).toEqual(expected);
      expectPlainCovers(envelope.result.data, rendered.join("\n"), {
        omit: [
          ...(combo.due ? ["dueOn"] : []),
          ...(combo.hasSkipped ? [] : ["skippedSpan"]),
        ],
        format: {
          due: (value) => (value === true ? "Status: due" : "Status: not due"),
          "coverageGaps[]": (value) => {
            const gap = readObject(value, "gap", (r) => r);
            const source = readString(gap["source"], "source");
            const first = readString(gap["firstLocalDate"], "first");
            const last = readString(gap["lastLocalDate"], "last");
            return first === last
              ? `- ${source}: ${first}`
              : `- ${source}: ${first} to ${last}`;
          },
        },
      });
    }
  });
});

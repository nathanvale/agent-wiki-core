import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { effectiveChapterLengthFor } from "../src/relationship/archetypes/selection/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { parseJsonRecord, readObject, readString } from "./support/json.ts";
import {
  approvedChapterPlainWith,
  chapterFields,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import {
  root,
  spawnCliJson,
  spawnCliPlain,
  testTimeoutForCommands,
} from "./support/wiki.ts";

const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
const fixedClock = "2026-05-15T12:00:00Z";
const cliTimeout = testTimeoutForCommands(10);

const expectedQuarterlyPlan = {
  chapterLength: "quarterly",
  window: {
    firstLocalDate: "2026-04-01",
    lastLocalDate: "2026-05-15",
    timeZone: "Europe/Lisbon",
  },
  windowLabel: "2026-04 Q2 Apr to Jun",
  due: false,
  dueOn: "2026-07-01",
  summaryStem: "1 Apr to 15 May 2026 so far · no messages · 2 gaps",
} as const;

const expectedMonthlyPlan = {
  chapterLength: "monthly",
  window: {
    firstLocalDate: "2026-04-01",
    lastLocalDate: "2026-04-30",
    timeZone: "Europe/Lisbon",
  },
  windowLabel: "2026-04 April",
  due: true,
  dueOn: "2026-05-01",
  summaryStem: "1 Apr to 30 Apr 2026 · no messages · 2 gaps",
} as const;

const expectedQuarterlyWindowLine =
  "Window: 2026-04-01 to 2026-05-15 (Europe/Lisbon) [2026-04, quarterly]";

const expectedMonthlyWindowLine =
  "Window: 2026-04-01 to 2026-04-30 (Europe/Lisbon) [2026-04, monthly]";

function archetypeTableJson(): string {
  return JSON.stringify({
    formatVersion: 1,
    archetypes: {
      neighbour: {
        version: 1,
        about: "A neighbour with no declared chapter length.",
        privacyLevel: "normal",
        sections: [],
        kinds: [],
        questions: [],
      },
      friend: {
        version: 1,
        about: "A friend with quarterly chapters.",
        privacyLevel: "normal",
        chapterLength: "quarterly",
        sections: [],
        kinds: [],
        questions: [],
      },
      parent: {
        version: 1,
        about: "A parent archetype with monthly chapters.",
        privacyLevel: "normal",
        chapterLength: "monthly",
        sections: [],
        kinds: [],
        questions: [],
      },
    },
    relationshipDefaults: {
      mum: ["parent"],
      neighbour: ["neighbour"],
    },
  });
}

function planEnv(
  stateHome: string,
  chapterLength: "monthly" | "quarterly",
): Readonly<Record<string, string>> {
  return {
    XDG_STATE_HOME: stateHome,
    FIXTURE_WIKI_INGESTION: "on",
    FIXTURE_WIKI_RELATIONSHIP: "on",
    FIXTURE_WIKI_CLOCK: fixedClock,
    FIXTURE_WIKI_CHAPTER_LENGTH: chapterLength,
  };
}

function readPlanProjection(rawData: unknown) {
  const data = readObject(rawData, "plan.data", (fields) => fields);
  const windowRecord = readObject(
    data["window"],
    "plan.data.window",
    (fields) => fields,
  );
  const due = data["due"];
  if (typeof due !== "boolean") {
    throw new Error("Expected boolean plan.data.due");
  }
  return {
    chapterLength: readString(data["chapterLength"], "plan.data.chapterLength"),
    window: {
      firstLocalDate: readString(
        windowRecord["firstLocalDate"],
        "window.firstLocalDate",
      ),
      lastLocalDate: readString(
        windowRecord["lastLocalDate"],
        "window.lastLocalDate",
      ),
      timeZone: readString(windowRecord["timeZone"], "window.timeZone"),
    },
    windowLabel: readString(data["windowLabel"], "plan.data.windowLabel"),
    due,
    dueOn: readString(data["dueOn"], "plan.data.dueOn"),
    summaryStem: readString(data["summaryStem"], "plan.data.summaryStem"),
  };
}

async function seedQ1ApprovedWiki(extraHeader: string) {
  const seeded = await writeRecordedBlocks([
    {
      key: "2026-01 Q1 Jan to Mar",
      plain: approvedChapterPlainWith(
        "2026-01 Q1 Jan to Mar · Winter check-ins",
        "1 Jan to 31 Mar 2026 · 12 texts · no gaps · approved by Ada",
      ),
      appearance: "approved",
      fields: chapterFields({
        window: "2026-01-01 to 2026-03-31 Europe/Lisbon",
        counted: "12 texts",
        approved: "2026-04-01 by Ada",
      }),
    },
  ]);
  writeFileSync(
    join(seeded.wiki, "archetypes.json"),
    archetypeTableJson(),
    "utf8",
  );
  if (extraHeader !== "") {
    const notePath = join(seeded.wiki, "wiki/people/ada-mercer.md");
    const original = readFileSync(notePath, "utf8");
    writeFileSync(
      notePath,
      original.replace(
        'record_id: "person_ada"\n',
        `record_id: "person_ada"\n${extraHeader}`,
      ),
      "utf8",
    );
  }
  return seeded;
}

async function runPlanInProcessAndCli(input: {
  readonly wiki: string;
  readonly stateHome: string;
  readonly settingsChapterLength: "monthly" | "quarterly";
}) {
  const args = [
    "chapter",
    "plan",
    "--wiki",
    input.wiki,
    "--record",
    "person_ada",
  ] as const;
  const runner = fixtureWiki({
    environment: { XDG_STATE_HOME: input.stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: input.settingsChapterLength,
      clock: () => new Date(fixedClock),
    },
  });
  const inProcessRun = await runner.inProcess(args);
  if (inProcessRun.kind !== "envelope") {
    throw new Error("Expected envelope from in-process chapter plan.");
  }
  const env = planEnv(input.stateHome, input.settingsChapterLength);
  const cliJson = spawnCliJson(consumerCliPath, args, {
    timeoutMilliseconds: cliTimeout,
    extraEnv: env,
  });
  const cliPlain = spawnCliPlain(consumerCliPath, args, {
    timeoutMilliseconds: cliTimeout,
    extraEnv: env,
  });
  const envelope = parseJsonRecord(cliJson.stdout, "chapter plan envelope");
  const result = readObject(envelope["result"], "envelope.result", (f) => f);
  const plainLines = cliPlain.stdout.trimEnd().split("\n");
  return {
    inProcessExitCode: inProcessRun.exitCode,
    inProcessPlan: readPlanProjection(inProcessRun.envelope.result.data),
    cliJsonExitCode: cliJson.exitCode,
    cliPlan: readPlanProjection(result["data"]),
    cliPlainExitCode: cliPlain.exitCode,
    cliPlainStderr: cliPlain.stderr,
    windowLine: plainLines.find((line) => line.startsWith("Window:")),
    summaryStemLine: plainLines.find((line) =>
      line.startsWith("Summary stem:"),
    ),
  };
}

describe("effectiveChapterLengthFor three-tier precedence", () => {
  test("resolves note chapter_length, then composed archetype, then settings, then quarterly default", () => {
    expect(
      effectiveChapterLengthFor({
        noteChapterLength: "quarterly",
        composedChapterLength: "monthly",
        settingsChapterLength: "monthly",
      }),
    ).toBe("quarterly");
    expect(
      effectiveChapterLengthFor({
        noteChapterLength: "monthly",
        composedChapterLength: "quarterly",
        settingsChapterLength: "quarterly",
      }),
    ).toBe("monthly");
    expect(
      effectiveChapterLengthFor({
        noteChapterLength: null,
        composedChapterLength: "monthly",
        settingsChapterLength: "quarterly",
      }),
    ).toBe("monthly");
    expect(
      effectiveChapterLengthFor({
        composedChapterLength: "quarterly",
        settingsChapterLength: "monthly",
      }),
    ).toBe("quarterly");
    expect(
      effectiveChapterLengthFor({
        noteChapterLength: undefined,
        composedChapterLength: undefined,
        settingsChapterLength: "monthly",
      }),
    ).toBe("monthly");
    expect(
      effectiveChapterLengthFor({
        noteChapterLength: null,
        composedChapterLength: null,
        settingsChapterLength: "quarterly",
      }),
    ).toBe("quarterly");
    expect(effectiveChapterLengthFor({})).toBe("quarterly");
  });
});

describe("chapter length precedence and chapter window movement", () => {
  test(
    "settings quarterly with no archetype chapter length and no note override plans a quarterly window",
    async () => {
      const seeded = await seedQ1ApprovedWiki("archetypes:\n  - neighbour\n");
      const observed = await runPlanInProcessAndCli({
        wiki: seeded.wiki,
        stateHome: seeded.stateHome,
        settingsChapterLength: "quarterly",
      });

      expect(observed.inProcessExitCode).toBe(0);
      expect(observed.cliJsonExitCode).toBe(0);
      expect(observed.cliPlainExitCode).toBe(0);
      expect(observed.cliPlainStderr).toBe("");
      expect(observed.inProcessPlan).toEqual(expectedQuarterlyPlan);
      expect(observed.cliPlan).toEqual(expectedQuarterlyPlan);
      expect(observed.windowLine).toBe(expectedQuarterlyWindowLine);
      expect(observed.summaryStemLine).toBe(
        `Summary stem: ${expectedQuarterlyPlan.summaryStem}`,
      );
    },
    cliTimeout,
  );

  test(
    "composed archetypes [quarterly, monthly] pick shortest monthly window and shift windowLabel, due, and summaryStem",
    async () => {
      const seeded = await seedQ1ApprovedWiki(
        "archetypes:\n  - friend\n  - parent\n",
      );
      const observed = await runPlanInProcessAndCli({
        wiki: seeded.wiki,
        stateHome: seeded.stateHome,
        settingsChapterLength: "quarterly",
      });

      expect(observed.inProcessExitCode).toBe(0);
      expect(observed.cliJsonExitCode).toBe(0);
      expect(observed.cliPlainExitCode).toBe(0);
      expect(observed.cliPlainStderr).toBe("");
      expect(observed.inProcessPlan).toEqual(expectedMonthlyPlan);
      expect(observed.cliPlan).toEqual(expectedMonthlyPlan);
      expect(observed.windowLine).toBe(expectedMonthlyWindowLine);
      expect(observed.summaryStemLine).toBe(
        `Summary stem: ${expectedMonthlyPlan.summaryStem}`,
      );
    },
    cliTimeout,
  );

  test(
    "parent archetype declaring monthly in a quarterly wiki plans monthly automatically, and note chapter_length quarterly overrides it",
    async () => {
      const parentSeed = await seedQ1ApprovedWiki(
        "relationship_types:\n  - mum\n",
      );
      const parentObserved = await runPlanInProcessAndCli({
        wiki: parentSeed.wiki,
        stateHome: parentSeed.stateHome,
        settingsChapterLength: "quarterly",
      });

      expect(parentObserved.inProcessExitCode).toBe(0);
      expect(parentObserved.cliJsonExitCode).toBe(0);
      expect(parentObserved.cliPlainExitCode).toBe(0);
      expect(parentObserved.inProcessPlan).toEqual(expectedMonthlyPlan);
      expect(parentObserved.cliPlan).toEqual(expectedMonthlyPlan);
      expect(parentObserved.windowLine).toBe(expectedMonthlyWindowLine);

      const overrideSeed = await seedQ1ApprovedWiki(
        "relationship_types:\n  - mum\nchapter_length: quarterly\n",
      );
      const overrideObserved = await runPlanInProcessAndCli({
        wiki: overrideSeed.wiki,
        stateHome: overrideSeed.stateHome,
        settingsChapterLength: "quarterly",
      });

      expect(overrideObserved.inProcessExitCode).toBe(0);
      expect(overrideObserved.cliJsonExitCode).toBe(0);
      expect(overrideObserved.cliPlainExitCode).toBe(0);
      expect(overrideObserved.cliPlainStderr).toBe("");
      expect(overrideObserved.inProcessPlan).toEqual(expectedQuarterlyPlan);
      expect(overrideObserved.cliPlan).toEqual(expectedQuarterlyPlan);
      expect(overrideObserved.windowLine).toBe(expectedQuarterlyWindowLine);
      expect(overrideObserved.summaryStemLine).toBe(
        `Summary stem: ${expectedQuarterlyPlan.summaryStem}`,
      );
    },
    cliTimeout,
  );

  test(
    "settings monthly with note chapter_length quarterly plans a quarterly window",
    async () => {
      const seeded = await seedQ1ApprovedWiki("chapter_length: quarterly\n");
      const observed = await runPlanInProcessAndCli({
        wiki: seeded.wiki,
        stateHome: seeded.stateHome,
        settingsChapterLength: "monthly",
      });

      expect(observed.inProcessExitCode).toBe(0);
      expect(observed.cliJsonExitCode).toBe(0);
      expect(observed.cliPlainExitCode).toBe(0);
      expect(observed.cliPlainStderr).toBe("");
      expect(observed.inProcessPlan).toEqual(expectedQuarterlyPlan);
      expect(observed.cliPlan).toEqual(expectedQuarterlyPlan);
      expect(observed.windowLine).toBe(expectedQuarterlyWindowLine);
    },
    cliTimeout,
  );

  test(
    "invalid chapter_length weekly on a note refuses chapter plan and weekly-log plan with exit 3 and Repair",
    async () => {
      const seeded = await seedQ1ApprovedWiki("chapter_length: weekly\n");
      const runner = fixtureWiki({
        environment: { XDG_STATE_HOME: seeded.stateHome },
        ingestion: true,
        relationship: {
          ...defaultCombinedRelationshipSettings,
          chapterLength: "quarterly",
          clock: () => new Date(fixedClock),
        },
      });
      const env = planEnv(seeded.stateHome, "quarterly");

      for (const route of [
        ["chapter", "plan"],
        ["weekly-log", "plan"],
      ] as const) {
        const args = [
          ...route,
          "--wiki",
          seeded.wiki,
          "--record",
          "person_ada",
        ];
        const inProcessRun = await runner.inProcess(args);
        expect(inProcessRun.kind).toBe("envelope");
        if (inProcessRun.kind !== "envelope") {
          throw new Error("Expected refusal envelope.");
        }
        expect(inProcessRun.exitCode, inProcessRun.envelope.message).toBe(3);
        expect(inProcessRun.envelope.message).toContain("chapter_length");
        expect(inProcessRun.envelope.message).toContain("Repair:");

        const cliRun = spawnCliJson(consumerCliPath, args, {
          timeoutMilliseconds: cliTimeout,
          extraEnv: env,
        });
        expect(cliRun.exitCode, `${cliRun.stderr}${cliRun.stdout}`).toBe(3);
        const envelope = parseJsonRecord(cliRun.stdout, "plan refusal");
        const message = readString(envelope["message"], "envelope.message");
        expect(message).toContain("chapter_length");
        expect(message).toContain("Repair:");
      }
    },
    cliTimeout,
  );
});

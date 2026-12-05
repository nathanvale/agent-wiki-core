import { describe, expect, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { MemoryNoteSurfaceSeed } from "agent-wiki-core/note-surface-kit";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import type { NoteSurface } from "agent-wiki-core/notes";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import {
  buildDraftWithFrontMatter,
  chapterApplyPersonNote,
  createChapterApplyCli,
  createChapterApplyWiki,
  draftAuditClock,
} from "./support/chapter-apply.ts";
import { readDraftAudit, writeDraftFile } from "./support/draft-audit.ts";
import { runConsumerCli } from "./support/family-wiki.ts";
import { newStateHome, pushArguments } from "./support/ingestion-wiki.ts";
import {
  parseJson,
  readNullableString,
  readObject,
  readString,
} from "./support/json.ts";
import { testFolder } from "./support/test-folder.ts";
import {
  commandTimeoutMilliseconds,
  testTimeoutForCommands,
} from "./support/wiki.ts";

type ExpectedCause = "SUCCESS_COMPLETED" | "SUCCESS_UNCHANGED";

type SliceMessage = {
  readonly id: string;
  readonly locator: string;
  readonly occurred: string;
};

type SlicePerson = {
  readonly recordId: string;
  readonly fullName: string;
  readonly firstName: string;
  readonly notePath: string;
  readonly initialSummary: string;
  readonly proposedSummary: string;
  readonly clock: string;
  readonly monthKey: "2025-11" | "2025-12";
  readonly momentTitle: string;
  readonly messages: readonly [SliceMessage, ...SliceMessage[]];
};

const monthSpecs = {
  "2025-11": {
    heading: "2025-11 November",
    from: "2025-11-01T00:00:00Z",
    through: "2025-12-01T00:00:00Z",
  },
  "2025-12": {
    heading: "2025-12 December",
    from: "2025-12-01T00:00:00Z",
    through: "2026-01-01T00:00:00Z",
  },
} as const;

type SurfaceKind = "obsidian" | "memory";
type ExecutionMode = "in-process" | "real-process";

type SliceHarness = {
  readonly wiki: string;
  readonly runStep: (
    args: readonly string[],
    expectedCauseCode: ExpectedCause,
  ) => Promise<unknown>;
  readonly readNoteChapterPlain: (
    recordId: string,
    chapterBlockKey: string,
  ) => Promise<string>;
};

const realProcessTimeout = testTimeoutForCommands(8);

function sliceMessages(
  prefix: string,
  dates: readonly [string, ...string[]],
): readonly [SliceMessage, ...SliceMessage[]] {
  const toMessage = (occurred: string, index: number): SliceMessage => ({
    id: `${prefix}-${String(index + 1)}`,
    locator: `chat:${prefix}-${String(index + 1)}`,
    occurred,
  });
  return [
    toMessage(dates[0], 0),
    ...dates.slice(1).map((occurred, index) => toMessage(occurred, index + 1)),
  ];
}

const primaryPerson: SlicePerson = {
  recordId: "person_ada",
  fullName: "Ada Mercer",
  firstName: "Ada",
  notePath: "wiki/people/ada-mercer.md",
  initialSummary: "Ada is a friend from the allotment garden.",
  proposedSummary: "Ada traded autumn compost tips at the allotment.",
  clock: draftAuditClock,
  monthKey: "2025-11",
  momentTitle: "Autumn beds mulched",
  messages: sliceMessages("nov", [
    "2025-11-06T10:00:00Z",
    "2025-11-18T14:30:00Z",
  ]),
};

function memorySeedFor(
  wikiRoot: string,
  person: SlicePerson,
): MemoryNoteSurfaceSeed {
  return {
    wikiRoot,
    adapterKeys: true,
    records: [
      {
        recordId: person.recordId,
        family: "person",
        location: { label: person.notePath, href: null },
        title: person.fullName,
        headerFields: {
          family: "person",
          summary: person.initialSummary,
          created: "2025-10-01",
          tags: ["wiki", "people"],
          record_id: person.recordId,
          contact_sources: [`apple:${person.recordId}`],
          status: "active",
          relationship_types: ["friend"],
          chapter_closes: "2026-06-01",
        },
        sections: { Relationship: [], "My notes": [] },
      },
    ],
  };
}

function readPersistedChapterPlain(
  seedPath: string,
  recordId: string,
  chapterBlockKey: string,
): string {
  const root = readObject(
    parseJson(readFileSync(seedPath, "utf8"), seedPath),
    seedPath,
    (f) => f,
  );
  const records = root["records"];
  if (!Array.isArray(records)) {
    throw new Error(`Expected records array in ${seedPath}.`);
  }
  const matched = records
    .map((entry) => readObject(entry, "record", (f) => f))
    .find((entry) => readString(entry["recordId"], "recordId") === recordId);
  if (matched === undefined) {
    throw new Error(`Missing record ${recordId} in ${seedPath}.`);
  }
  const blocks = readObject(matched["sections"], "sections", (f) => f)[
    "Relationship"
  ];
  if (!Array.isArray(blocks)) {
    throw new Error(`Expected Relationship blocks in ${seedPath}.`);
  }
  for (const rawBlock of blocks) {
    const block = readObject(rawBlock, "block", (f) => ({
      key: readString(f["key"], "block.key"),
      plain: readNullableString(f["plain"], "block.plain"),
    }));
    if (block.key === chapterBlockKey && block.plain !== null)
      return block.plain;
  }
  throw new Error(`Missing plain block ${chapterBlockKey} in ${seedPath}.`);
}

async function readChapterPlainFromSurface(
  surface: NoteSurface,
  recordId: string,
  chapterBlockKey: string,
): Promise<string> {
  const readOutcome = await surface.read(recordId, "Relationship");
  expect(readOutcome.kind).toBe("read");
  if (readOutcome.kind !== "read") {
    throw new Error(`Expected surface read for ${recordId}.`);
  }
  const chapterBlock = readOutcome.note.blocks.find(
    (block) => block.key === chapterBlockKey,
  );
  expect(chapterBlock).toBeDefined();
  if (chapterBlock === undefined || chapterBlock.plain === null) {
    throw new Error(`Missing plain block for ${chapterBlockKey}.`);
  }
  return chapterBlock.plain;
}

function inProcessRun(
  cli: ReturnType<typeof createChapterApplyCli>,
): SliceHarness["runStep"] {
  return async (args, expectedCauseCode) => {
    const outcome = await cli.inProcess(args);
    expect(outcome.kind).toBe("envelope");
    if (outcome.kind !== "envelope") {
      throw new Error("Expected envelope from in-process command.");
    }
    expect(outcome.exitCode, outcome.envelope.message).toBe(0);
    expect(outcome.envelope.result.causeCode).toBe(expectedCauseCode);
    return outcome.envelope.result.data;
  };
}

function realProcessRun(
  env: Readonly<Record<string, string>>,
): SliceHarness["runStep"] {
  return (args, expectedCauseCode) => {
    const outcome = runConsumerCli(args, commandTimeoutMilliseconds, env);
    expect(outcome.exitCode, outcome.envelope.message).toBe(0);
    expect(outcome.envelope.result.causeCode).toBe(expectedCauseCode);
    return Promise.resolve(outcome.envelope.result.data);
  };
}

function personNoteTextFor(person: SlicePerson): string {
  return chapterApplyPersonNote({
    recordId: person.recordId,
    summary: person.initialSummary,
    chapterCloses: "2026-06-01",
  })
    .replace("created: 2026-01-10", "created: 2025-10-01")
    .replace('  - "apple:ada-mercer"', `  - "apple:${person.recordId}"`)
    .replace("# Ada Mercer", `# ${person.fullName}`);
}

function createSliceHarness(
  surfaceKind: SurfaceKind,
  executionMode: ExecutionMode,
  person: SlicePerson,
): SliceHarness {
  const stateHome = newStateHome();
  const wiki = createChapterApplyWiki({
    notePath: person.notePath,
    noteText: personNoteTextFor(person),
  });
  const baseEnv: Record<string, string> = {
    XDG_STATE_HOME: stateHome,
    FIXTURE_WIKI_INGESTION: "on",
    FIXTURE_WIKI_RELATIONSHIP: "on",
    FIXTURE_WIKI_CLOCK: person.clock,
    FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
  };

  switch (surfaceKind) {
    case "obsidian":
      return {
        wiki,
        runStep:
          executionMode === "in-process"
            ? inProcessRun(
                createChapterApplyCli({ stateHome, clock: person.clock }),
              )
            : realProcessRun(baseEnv),
        readNoteChapterPlain: (recordId, key) =>
          readChapterPlainFromSurface(
            obsidianNoteSurface({ wikiRoot: wiki, families: ["person"] }),
            recordId,
            key,
          ),
      };
    case "memory": {
      rmSync(join(wiki, person.notePath));
      const seed = memorySeedFor(wiki, person);
      if (executionMode === "in-process") {
        const surface = memoryNoteSurface(seed);
        return {
          wiki,
          runStep: inProcessRun(
            createChapterApplyCli({
              stateHome,
              clock: person.clock,
              noteSurface: () => surface,
            }),
          ),
          readNoteChapterPlain: (recordId, key) =>
            readChapterPlainFromSurface(surface, recordId, key),
        };
      }
      const seedPath = join(testFolder("memory-surface-seed-"), "seed.json");
      writeFileSync(seedPath, `${JSON.stringify(seed, null, 2)}\n`, "utf8");
      return {
        wiki,
        runStep: realProcessRun({
          ...baseEnv,
          FIXTURE_WIKI_MEMORY_SEED: seedPath,
        }),
        readNoteChapterPlain: (recordId, key) =>
          Promise.resolve(readPersistedChapterPlain(seedPath, recordId, key)),
      };
    }
    default: {
      const unhandled: never = surfaceKind;
      throw new Error(`Unhandled surface kind: ${String(unhandled)}`);
    }
  }
}

async function runRelationshipSlice(
  surfaceKind: SurfaceKind,
  executionMode: ExecutionMode,
  person: SlicePerson,
): Promise<void> {
  const harness = createSliceHarness(surfaceKind, executionMode, person);
  const month = monthSpecs[person.monthKey];
  const closingDay = person.clock.slice(0, 10);
  const recordArgs = ["--wiki", harness.wiki, "--record", person.recordId];

  const pushData = await harness.runStep(
    pushArguments(harness.wiki, {
      version: 1,
      source: "chat",
      window: { from: month.from, through: month.through },
      records: [person.recordId],
      items: person.messages.map((message) => ({
        id: message.id,
        kind: "interaction",
        record: person.recordId,
        channel: "direct",
        locator: message.locator,
        occurred: message.occurred,
      })),
    }),
    "SUCCESS_COMPLETED",
  );
  expect(pushData).toEqual({
    added: person.messages.length,
    revised: 0,
    unchanged: 0,
    window: { from: month.from, through: month.through },
    readThrough: person.messages.length,
    accepts: { version: 1, addition: 0 },
    records: [
      {
        record: person.recordId,
        coveredTo: month.through,
        coverageGaps: [],
      },
    ],
  });

  const planData = readObject(
    await harness.runStep(
      ["chapter", "plan", ...recordArgs],
      "SUCCESS_UNCHANGED",
    ),
    "plan data",
    (fields) => fields,
  );
  const chapterKey = readString(planData["chapterKey"], "plan.chapterKey");
  const summaryStem = readString(planData["summaryStem"], "plan.summaryStem");
  const provenanceStem = readString(
    planData["provenanceStem"],
    "plan.provenanceStem",
  );
  expect(planData["due"]).toBe(true);
  expect(chapterKey).toBe(person.monthKey);
  expect(summaryStem).not.toBe("");
  expect(provenanceStem).not.toBe("");

  const chapterHeading = `${month.heading} · ${person.momentTitle}`;
  const draftChapterPlain = [
    `### ${chapterHeading}`,
    `${summaryStem} · approved by ${person.firstName}`,
    "",
    `- Observed: ${person.firstName} shared an update during the month.`,
  ].join("\n");
  const draftPath = writeDraftFile(
    buildDraftWithFrontMatter(person.proposedSummary, [
      [
        draftChapterPlain,
        `provenance: ${provenanceStem}; claim evidence 1: ${person.messages[0].locator}; approved ${closingDay} by ${person.firstName}`,
      ].join("\n"),
    ]),
  );
  const draftArgs = [...recordArgs, "--draft", draftPath];

  const auditData = await harness.runStep(
    ["chapter", "plan", ...draftArgs],
    "SUCCESS_UNCHANGED",
  );
  expect(readDraftAudit(auditData)).toEqual({
    status: "awaiting-approval",
    findings: [],
  });

  const firstApplyData = await harness.runStep(
    ["chapter", "apply", ...draftArgs],
    "SUCCESS_COMPLETED",
  );
  expect(firstApplyData).toEqual({
    status: "written",
    record: person.recordId,
    headingsWritten: [chapterHeading],
    chapterKey,
    location: person.notePath,
  });

  const noteChapterPlain = await harness.readNoteChapterPlain(
    person.recordId,
    month.heading,
  );
  expect(Buffer.from(noteChapterPlain, "utf8")).toEqual(
    Buffer.from(draftChapterPlain, "utf8"),
  );

  const checkData = await harness.runStep(
    ["family", "check", "--wiki", harness.wiki],
    "SUCCESS_UNCHANGED",
  );
  expect(checkData).toEqual({
    notes: surfaceKind === "obsidian" ? 1 : 0,
    findings: [],
    noteNameNotApplicable: 0,
  });

  const secondApplyData = await harness.runStep(
    ["chapter", "apply", ...draftArgs],
    "SUCCESS_COMPLETED",
  );
  expect(secondApplyData).toEqual({
    status: "unchanged",
    record: person.recordId,
    headingsWritten: [],
    chapterKey: null,
    location: person.notePath,
  });
}

describe("relationship slice", () => {
  test("passes all seven steps on the Obsidian adapter in process", async () => {
    await runRelationshipSlice("obsidian", "in-process", primaryPerson);
  });

  test(
    "passes all seven steps on the Obsidian adapter as a real process",
    async () => {
      await runRelationshipSlice("obsidian", "real-process", primaryPerson);
    },
    realProcessTimeout,
  );

  test("passes all seven steps on the in-memory surface in process", async () => {
    await runRelationshipSlice("memory", "in-process", primaryPerson);
  });

  test(
    "passes all seven steps on the in-memory surface as a real process",
    async () => {
      await runRelationshipSlice("memory", "real-process", primaryPerson);
    },
    realProcessTimeout,
  );

  test("property class: passes all seven steps across people, months, message counts and both surfaces", async () => {
    const cases: readonly SlicePerson[] = [
      {
        recordId: "person_ben",
        fullName: "Ben Carter",
        firstName: "Ben",
        notePath: "wiki/people/ben-carter.md",
        initialSummary: "Ben is a neighbour from the bike shed.",
        proposedSummary: "Ben is a neighbour who lent a spoke wrench.",
        clock: draftAuditClock,
        monthKey: "2025-11",
        momentTitle: "Spoke wrench lent",
        messages: sliceMessages("ben", ["2025-11-04T09:15:00Z"]),
      },
      {
        recordId: "person_cora",
        fullName: "Cora Finch",
        firstName: "Cora",
        notePath: "wiki/people/cora-finch.md",
        initialSummary: "Cora is a colleague from the print workshop.",
        proposedSummary: "Cora shared paper stock notes in winter.",
        clock: "2026-06-05T12:00:00Z",
        monthKey: "2025-12",
        momentTitle: "Winter ink proofs",
        messages: sliceMessages("cora", [
          "2025-12-03T11:00:00Z",
          "2025-12-12T16:00:00Z",
          "2025-12-21T18:00:00Z",
        ]),
      },
    ];
    for (const testPerson of cases) {
      await runRelationshipSlice("obsidian", "in-process", testPerson);
      await runRelationshipSlice("memory", "in-process", testPerson);
    }
  });
});

import { expect } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { MemoryNoteSurfaceSeed } from "agent-wiki-core/note-surface-kit";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import type { NoteSurface } from "agent-wiki-core/notes";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import {
  chapterApplyPersonNote,
  createChapterApplyCli,
  createChapterApplyWiki,
} from "./chapter-apply.ts";
import { runConsumerCli } from "./family-wiki.ts";
import { newStateHome } from "./ingestion-wiki.ts";
import {
  parseJson,
  readNullableString,
  readObject,
  readString,
} from "./json.ts";
import { testFolder } from "./test-folder.ts";
import { commandTimeoutMilliseconds } from "./wiki.ts";

type ExpectedCause = "SUCCESS_COMPLETED" | "SUCCESS_UNCHANGED";

type SliceMessage = {
  readonly id: string;
  readonly locator: string;
  readonly occurred: string;
};

export type SlicePerson = {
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

export type SurfaceKind = "obsidian" | "memory";
export type ExecutionMode = "in-process" | "real-process";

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

export function sliceMessages(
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

function memorySeedFor(
  wikiRoot: string,
  person: SlicePerson,
): MemoryNoteSurfaceSeed {
  return {
    profile: { notes: "remote" },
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

export function createSliceHarness(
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
      rmSync(join(wiki, "wiki"), { recursive: true, force: true });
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

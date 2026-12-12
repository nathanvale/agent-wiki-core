import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import type { NoteSurface, SurfaceMount } from "agent-wiki-core/notes";
import { createObsidianNoteSurface } from "../src/note-surface/obsidian.ts";
import type { ObsidianSurfaceSeam } from "../src/note-surface/obsidian.ts";
import { seededRandom, startMarker } from "./support/block-marker-notes.ts";
import {
  approvedKey,
  commandKey,
  deletionAfterRenameFailures,
  inProcessDriver,
  processDriver,
  settleNotePath,
  familyCheckAsProcess,
  killedPut,
  putAsProcess,
  putPausedBeforeRename,
  savedFileExists,
  savedNamesIn,
  settleWiki,
  temporaryFilesIn,
} from "./support/block-marker-settle.ts";
import type { SettleWiki } from "./support/block-marker-settle.ts";
import { ingestionWiki } from "./support/ingestion-wiki.ts";
import { noteWithSection } from "./support/obsidian-note-surface.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

function contentReadingSettle(
  mount: SurfaceMount,
  seam: ObsidianSurfaceSeam,
): NoteSurface {
  const real = createObsidianNoteSurface(mount, seam);
  return {
    get profile() {
      return real.profile;
    },
    list: (options) => real.list(options),
    read: (recordId, section, options) => real.read(recordId, section, options),
    prepare: (input) => real.prepare(input),
    preflight: (prepared, signal) => real.preflight(prepared, signal),
    publish: (prepared, run) => real.publish(prepared, run),
    async landed(savedName) {
      const text = readFileSync(join(mount.wikiRoot, settleNotePath), "utf8");
      return (
        (await real.landed(savedName)) &&
        text.split("\n").includes(startMarker(approvedKey))
      );
    },
    removeSavedFile: (savedName) => real.removeSavedFile(savedName),
  };
}

function neverStartedRerun(wiki: SettleWiki, before: string): void {
  expect(readFileSync(wiki.notePath, "utf8")).toBe(before);
  expect(familyCheckAsProcess(wiki)).toEqual([]);
  const rerun = putAsProcess(wiki, commandKey);
  expect(rerun.outcome).toBe("written");
  expect(temporaryFilesIn(wiki)).toEqual([]);
  expect(savedNamesIn(wiki)).toEqual([]);
}

describe("block markers check 5: a real process killed at each named point settles from one recorded fact", () => {
  test(
    "block markers check 5: killed after the row and before the temporary file, the write never started and the same input is written",
    () => {
      const wiki = settleWiki();
      const before = readFileSync(wiki.notePath, "utf8");
      expect(killedPut(wiki, commandKey, "before-temp-file")).toBe(true);
      expect(savedNamesIn(wiki)).toEqual([null]);
      expect(temporaryFilesIn(wiki)).toEqual([]);
      neverStartedRerun(wiki, before);
    },
    testTimeoutForCommands(4),
  );

  test(
    "block markers check 5: killed after the temporary file and before the rename, the bytes are unchanged, the write never started and the same input is written",
    () => {
      const wiki = settleWiki();
      const before = readFileSync(wiki.notePath, "utf8");
      expect(killedPut(wiki, commandKey, "after-temp-file")).toBe(true);
      const [savedName] = savedNamesIn(wiki);
      expect(typeof savedName).toBe("string");
      expect(savedFileExists(wiki, savedName ?? "")).toBe(true);
      neverStartedRerun(wiki, before);
    },
    testTimeoutForCommands(4),
  );

  test(
    "block markers check 5: killed after the rename, the write landed with no finding and the same input is unchanged",
    () => {
      const wiki = settleWiki();
      expect(killedPut(wiki, commandKey, "after-rename")).toBe(true);
      const [savedName] = savedNamesIn(wiki);
      expect(savedFileExists(wiki, savedName ?? "")).toBe(false);
      expect(familyCheckAsProcess(wiki)).toEqual([]);
      const rerun = putAsProcess(wiki, commandKey);
      expect(rerun.outcome).toBe("unchanged");
      expect(temporaryFilesIn(wiki)).toEqual([]);
      expect(savedNamesIn(wiki)).toEqual([]);
    },
    testTimeoutForCommands(4),
  );

  test(
    "block markers check 5: killed after the rename and then the owner deletes the approved block with its markers, the write landed, its text is kept in its entry and it reads seal-missing",
    async () => {
      expect(await deletionAfterRenameFailures(processDriver)).toEqual([]);
    },
    testTimeoutForCommands(5),
  );

  test(
    "block markers check 5 negative control: a settle that reads the note's content fails the kill after the rename followed by the deletion",
    async () => {
      const failures = await deletionAfterRenameFailures(
        inProcessDriver(contentReadingSettle),
      );
      expect(failures.join("\n")).toContain("lost its approved text");
    },
    testTimeoutForCommands(5),
  );

  test(
    "block markers check 5: two runs started from a barrier end one written and one refused as held",
    async () => {
      const wiki = settleWiki();
      const first = await putPausedBeforeRename(wiki, commandKey);
      try {
        const second = putAsProcess(wiki, approvedKey);
        const firstReply = await first.released();
        expect([firstReply.outcome, second.causeCode]).toEqual([
          "written",
          "DOMAIN_INGESTION_HELD",
        ]);
        expect(temporaryFilesIn(wiki)).toEqual([]);
        expect(savedNamesIn(wiki)).toEqual([]);
      } finally {
        await first.stop();
      }
    },
    testTimeoutForCommands(3),
  );

  test(
    "a paused put whose caller fails before release is stopped by the caller's cleanup, so the next put is no longer held",
    async () => {
      const wiki = settleWiki();
      const first = await putPausedBeforeRename(wiki, commandKey);
      const failure = await (async () => {
        try {
          throw new Error("an assertion failed before release");
        } finally {
          await first.stop();
        }
      })().then(
        () => "no failure",
        (error: unknown) =>
          error instanceof Error ? error.message : String(error),
      );
      expect(failure).toBe("an assertion failed before release");
      expect(putAsProcess(wiki, approvedKey)).toMatchObject({
        outcome: "written",
        causeCode: "SUCCESS_COMPLETED",
      });
    },
    testTimeoutForCommands(3),
  );
});

const operationIdSeed = 5;
const operationIdAlphabet = ["a", "F", "0", "-", "_", "/", " ", ".", "é", "2f"];

function generatedOperationIds(count: number): readonly string[] {
  const random = seededRandom(operationIdSeed);
  return Array.from({ length: count }, () => {
    const length = 1 + Math.floor(random() * 5);
    return Array.from(
      { length },
      () =>
        operationIdAlphabet[
          Math.floor(random() * operationIdAlphabet.length)
        ] ?? "a",
    ).join("");
  });
}

async function savedNameOfPut(
  surface: NoteSurface,
  operationId: string,
  index: number,
): Promise<string> {
  const read = await surface.read("person_ada_example", "Fixture blocks");
  if (read.kind !== "read") throw new Error(`read was ${read.kind}`);
  const prepared = surface.prepare({
    base: read.note,
    edit: [
      {
        kind: "put",
        block: {
          key: "Standing facts",
          plain: `### Standing facts\n- Fact ${String(index)}.`,
          appearance: { kind: "draft" },
        },
      },
    ],
    headerFields: [],
    privacy: "normal",
    intentKey: `temporary-name-${String(index)}`,
    commandIdentity: "fixture-wiki.fixture-block.put",
  });
  if (prepared.kind !== "ok") throw new Error("prepare refused");
  const saved: string[] = [];
  const published = await surface.publish(prepared.prepared, {
    operationId,
    commandIdentity: "fixture-wiki.fixture-block.put",
    signal: new AbortController().signal,
    resume: null,
    checkpoint: (savedName) => {
      saved.push(savedName);
      return Promise.resolve();
    },
  });
  if (published.kind !== "written") throw new Error(published.kind);
  const [savedName] = saved;
  if (savedName === undefined) throw new Error("no checkpoint");
  return savedName;
}

describe("block markers check 5: each operation ID has its own temporary name", () => {
  test("block markers check 5: op/a and op_a, which once shared a temporary name, are saved under different names", async () => {
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/ada-example.md": noteWithSection(
          "person_ada_example",
          "Fixture blocks",
          "",
        ),
      },
    });
    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });
    expect(await savedNameOfPut(surface, "op/a", 0)).toBe(
      "wiki/people/.ada-example.md.op_2fa.tmp",
    );
    expect(await savedNameOfPut(surface, "op_a", 1)).toBe(
      "wiki/people/.ada-example.md.op_5fa.tmp",
    );
  });

  test("block markers check 5: generated operation IDs map to distinct temporary names that each settle as landed after the write", async () => {
    const ids = [...new Set(generatedOperationIds(60))];
    expect(ids.length).toBeGreaterThan(40);
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/ada-example.md": noteWithSection(
          "person_ada_example",
          "Fixture blocks",
          "",
        ),
      },
    });
    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });
    const names: string[] = [];
    for (const [index, id] of ids.entries()) {
      const name = await savedNameOfPut(surface, id, index);
      expect(await surface.landed(name)).toBe(true);
      names.push(name);
    }
    expect(new Set(names).size).toBe(ids.length);
  });
});

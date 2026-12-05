import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { publishSection, readSection } from "agent-wiki-core/notes";
import { createObsidianNoteSurface } from "../src/note-surface/obsidian.ts";
import type { ObsidianSurfaceHooks } from "../src/note-surface/obsidian.ts";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { seededRandom } from "./support/block-marker-notes.ts";
import {
  ingestionWiki,
  newStateHome,
  personNote,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import { noteWithSection } from "./support/obsidian-note-surface.ts";
import {
  commandTimeoutMilliseconds,
  root,
  testTimeoutForCommands,
} from "./support/wiki.ts";

const recordId = "person_ada_example";
const noteRelativePath = "wiki/people/ada-example.md";
const noteFolderRelativePath = "wiki/people";
const primarySection = "Fixture blocks";
const secondarySection = "Relationship";
const commandIdentity = "fixture-wiki.fixture-block.put";

function temporaryFilesIn(wikiRoot: string): readonly string[] {
  return readdirSync(join(wikiRoot, noteFolderRelativePath))
    .filter((name) => name.endsWith(".tmp"))
    .toSorted();
}

function twoSectionNote(): string {
  return [
    personNote(recordId).trimEnd(),
    "",
    `## ${primarySection}`,
    "",
    `## ${secondarySection}`,
    "",
    "## My notes",
    "",
    "Owner notes stay put.",
    "",
  ].join("\n");
}

class BusyStoreError extends Error {
  readonly code = "SQLITE_BUSY";
}

function createBusyError(detail: string): Error {
  return new BusyStoreError(detail);
}

async function prepareFixtureEdit(
  wikiRoot: string,
  plain: string,
  intentKey: string,
  hooks?: ObsidianSurfaceHooks,
) {
  const surface = createObsidianNoteSurface(
    { wikiRoot, families: ["person"] },
    hooks,
  );
  const readBefore = await surface.read(recordId, primarySection);
  expect(readBefore.kind).toBe("read");
  if (readBefore.kind !== "read") {
    throw new Error(`Expected read outcome, received ${readBefore.kind}`);
  }
  const prepared = surface.prepare({
    base: readBefore.note,
    edit: [
      {
        kind: "put",
        block: {
          key: "Standing facts",
          plain,
          appearance: { kind: "draft" },
        },
      },
    ],
    headerFields: [],
    privacy: "normal",
    intentKey,
    commandIdentity,
  });
  expect(prepared.kind).toBe("ok");
  if (prepared.kind !== "ok") {
    throw new Error(`Expected prepared outcome, received ${prepared.kind}`);
  }
  return { surface, prepared: prepared.prepared };
}

async function commitSectionBlock(
  wikiRoot: string,
  stateHome: string,
  section: string,
  key: string,
  plain: string,
  operationId: string,
  hooks?: ObsidianSurfaceHooks,
) {
  const cli = fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    commandOwnedSections: [primarySection, secondarySection],
    noteSurface: (mount) => createObsidianNoteSurface(mount, hooks),
  });
  const access = cli.sectionAccessFor(wikiRoot);
  const read = await readSection(access, recordId, section);
  if (read.kind !== "read") {
    throw new Error(`Section read refused: ${read.fault.kind}`);
  }
  const published = publishSection(access, {
    base: read.section,
    edit: [
      {
        kind: "put",
        block: {
          key,
          plain,
          appearance: { kind: "command", writtenOn: "2026-12-01" },
        },
      },
    ],
    headerFields: [],
    fields: {},
    privacy: "normal",
    commandIdentity,
  });
  if (published.kind !== "ready") {
    throw new Error(`Section publish refused: ${published.fault.kind}`);
  }
  return published.publication.commit({
    operationId,
    writtenAt: "2026-12-01T00:00:00Z",
  });
}

async function spawnKillBetweenTempWriteAndCheckpoint(
  wikiRoot: string,
  stateHome: string,
  section: string,
  operationId: string,
): Promise<string | null> {
  const script = `
import { publishSection, readSection } from "agent-wiki-core/notes";
import { createObsidianNoteSurface } from "./src/note-surface/obsidian.ts";
import { fixtureWiki } from "./tests/fixtures/consumer.ts";

const wikiRoot = process.env["KILL_WIKI_ROOT"] ?? "";
const stateHome = process.env["KILL_STATE_HOME"] ?? "";
const section = process.env["KILL_SECTION"] ?? "";
const operationId = process.env["KILL_OPERATION_ID"] ?? "";

const cli = fixtureWiki({
  environment: { XDG_STATE_HOME: stateHome },
  ingestion: true,
  commandOwnedSections: ["${primarySection}", "${secondarySection}"],
  noteSurface: (mount) =>
    createObsidianNoteSurface(mount, {
      fileSeam: {
        fsyncFolder: () => {
          process.kill(process.pid, "SIGKILL");
        },
      },
    }),
});
const access = cli.sectionAccessFor(wikiRoot);
const read = await readSection(access, "${recordId}", section);
if (read.kind !== "read") {
  process.stderr.write("read failed: " + read.fault.kind + "\\n");
  process.exit(2);
}
const published = publishSection(access, {
  base: read.section,
  edit: [
    {
      kind: "put",
      block: {
        key: "Standing facts",
        plain: "### Standing facts\\n- Killed before checkpoint.",
        appearance: { kind: "command", writtenOn: "2026-12-01" },
      },
    },
  ],
  headerFields: [],
  fields: {},
  privacy: "normal",
  commandIdentity: "${commandIdentity}",
});
if (published.kind !== "ready") {
  process.stderr.write("publish failed: " + published.fault.kind + "\\n");
  process.exit(3);
}
await published.publication.commit({
  operationId,
  writtenAt: "2026-12-01T00:00:00Z",
});
`;
  const child = Bun.spawn([process.execPath, "-e", script], {
    cwd: root,
    env: {
      ...process.env,
      KILL_WIKI_ROOT: wikiRoot,
      KILL_STATE_HOME: stateHome,
      KILL_SECTION: section,
      KILL_OPERATION_ID: operationId,
    },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: commandTimeoutMilliseconds,
    killSignal: "SIGKILL",
  });
  try {
    const [, stderr] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    if (child.signalCode !== "SIGKILL") {
      throw new Error(
        `Expected SIGKILL, got signal=${String(child.signalCode)} exit=${String(child.exitCode)} stderr=${stderr}`,
      );
    }
    return child.signalCode;
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await child.exited;
    }
  }
}

const operationIdAlphabet = ["a", "Z", "0", "-", "_", "/", " ", ".", "é", ".."];

function generatedOperationIds(count: number): readonly string[] {
  const random = seededRandom(214);
  return Array.from({ length: count }, (_, index) => {
    const length = 2 + Math.floor(random() * 4);
    const suffix = Array.from(
      { length },
      () =>
        operationIdAlphabet[
          Math.floor(random() * operationIdAlphabet.length)
        ] ?? "a",
    ).join("");
    return `op-${String(index)}-${suffix}`;
  });
}

describe("obsidian publish checkpoint failure and pre-checkpoint kill cleanup", () => {
  test("SQLITE_BUSY checkpoint rejection removes the temporary file, leaves the note unchanged, and returns unconfirmed with cause and Repair", async () => {
    const wiki = ingestionWiki({
      notes: {
        [noteRelativePath]: noteWithSection(recordId, primarySection, ""),
      },
    });
    const noteFullPath = join(wiki, noteRelativePath);
    const before = readFileSync(noteFullPath, "utf8");
    const { surface, prepared } = await prepareFixtureEdit(
      wiki,
      "### Standing facts\n- Checkpoint busy.",
      "checkpoint-sqlite-busy",
    );

    const outcome = await surface.publish(prepared, {
      operationId: "op-k3",
      commandIdentity,
      signal: new AbortController().signal,
      resume: null,
      checkpoint: () =>
        Promise.reject(createBusyError("SQLITE_BUSY: database is locked")),
    });

    expect(outcome.kind).toBe("unconfirmed");
    expect(temporaryFilesIn(wiki)).toEqual([]);
    expect(readFileSync(noteFullPath, "utf8")).toBe(before);
    if (outcome.kind === "unconfirmed") {
      expect(outcome.repair).toContain("SQLITE_BUSY");
      expect(outcome.repair).toContain("Repair:");
    }
  });

  test(
    "killing a process between the temporary write and the checkpoint leaves a temporary file that the next write removes without disturbing another section's checkpointed file",
    async () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki({
        notes: {
          [noteRelativePath]: twoSectionNote(),
        },
      });
      const noteFullPath = join(wiki, noteRelativePath);
      const before = readFileSync(noteFullPath, "utf8");

      const secondaryUnconfirmed = await commitSectionBlock(
        wiki,
        stateHome,
        secondarySection,
        "Topics",
        "### Topics\n- Checkpointed on secondary section.",
        "op-sec-b",
        {
          shouldFailAt: (stage) => stage === "after-temp-file",
        },
      );
      expect(secondaryUnconfirmed.kind).toBe("unconfirmed");
      expect(temporaryFilesIn(wiki)).toEqual([".ada-example.md.op-sec-b.tmp"]);

      const signal = await spawnKillBetweenTempWriteAndCheckpoint(
        wiki,
        stateHome,
        primarySection,
        "op-kill-before-checkpoint",
      );
      expect(signal).toBe("SIGKILL");
      expect(temporaryFilesIn(wiki)).toEqual([
        ".ada-example.md.op-kill-before-checkpoint.tmp",
        ".ada-example.md.op-sec-b.tmp",
      ]);
      expect(readFileSync(noteFullPath, "utf8")).toBe(before);

      const storeAfterKill = readItemStore(storeSelectionIn(stateHome));
      expect(storeAfterKill.kind).toBe("ok");
      if (storeAfterKill.kind !== "ok") return;
      const primaryRow = storeAfterKill.value.pendingPublications.find(
        (row) => row.section === primarySection,
      );
      expect(primaryRow?.operationId).toBe("op-kill-before-checkpoint");
      expect(primaryRow?.stepState).toBeNull();

      const nextWrite = await commitSectionBlock(
        wiki,
        stateHome,
        primarySection,
        "Standing facts",
        "### Standing facts\n- Written after pre-checkpoint kill.",
        "op-next-write",
      );
      expect(nextWrite.kind).toBe("written");
      expect(temporaryFilesIn(wiki)).toEqual([".ada-example.md.op-sec-b.tmp"]);
      expect(readFileSync(noteFullPath, "utf8")).toContain(
        "- Written after pre-checkpoint kill.",
      );
    },
    testTimeoutForCommands(3),
  );

  test("post-checkpoint after-temp-file still keeps the temporary file so settle reads it as never started", async () => {
    const wiki = ingestionWiki({
      notes: {
        [noteRelativePath]: noteWithSection(recordId, primarySection, ""),
      },
    });
    const { surface, prepared } = await prepareFixtureEdit(
      wiki,
      "### Standing facts\n- Post checkpoint fault.",
      "post-checkpoint-control",
      {
        shouldFailAt: (stage) => stage === "after-temp-file",
      },
    );
    const savedNames: string[] = [];
    const outcome = await surface.publish(prepared, {
      operationId: "op-after-cp",
      commandIdentity,
      signal: new AbortController().signal,
      resume: null,
      checkpoint: (savedName) => {
        savedNames.push(savedName);
        return Promise.resolve();
      },
    });

    expect(outcome.kind).toBe("unconfirmed");
    expect(savedNames).toEqual(["wiki/people/.ada-example.md.op-after-cp.tmp"]);
    expect(temporaryFilesIn(wiki)).toEqual([".ada-example.md.op-after-cp.tmp"]);
    expect(
      await surface.landed("wiki/people/.ada-example.md.op-after-cp.tmp"),
    ).toBe(false);
  });

  test("generated class of operation IDs and checkpoint failures leave zero temporary files and always return unconfirmed with Repair", async () => {
    const wiki = ingestionWiki({
      notes: {
        [noteRelativePath]: noteWithSection(recordId, primarySection, ""),
      },
    });
    const noteFullPath = join(wiki, noteRelativePath);
    const before = readFileSync(noteFullPath, "utf8");
    const operationIds = generatedOperationIds(12);

    for (const [index, operationId] of operationIds.entries()) {
      const failFolderSync = index % 3 === 2;
      const { surface, prepared } = await prepareFixtureEdit(
        wiki,
        `### Standing facts\n- Attempt ${String(index)}.`,
        `class-fail-${String(index)}`,
        failFolderSync
          ? {
              fileSeam: {
                fsyncFolder: () => {
                  throw new Error("EIO: folder sync failed");
                },
              },
            }
          : undefined,
      );
      const outcome = await surface.publish(prepared, {
        operationId,
        commandIdentity,
        signal: new AbortController().signal,
        resume: null,
        checkpoint: () => {
          if (index % 3 === 0) {
            return Promise.reject(createBusyError("SQLITE_BUSY: locked"));
          }
          return Promise.reject(new Error("checkpoint storage unavailable"));
        },
      });
      expect(outcome.kind).toBe("unconfirmed");
      expect(temporaryFilesIn(wiki)).toEqual([]);
      expect(readFileSync(noteFullPath, "utf8")).toBe(before);
      if (outcome.kind === "unconfirmed") {
        expect(outcome.repair).toContain("Repair:");
      }
    }
  });
});

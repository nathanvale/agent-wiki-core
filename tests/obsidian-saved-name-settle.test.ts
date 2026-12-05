import { describe, expect, test } from "bun:test";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { publishSection, readSection } from "agent-wiki-core/notes";
import { createObsidianNoteSurface } from "../src/note-surface/obsidian.ts";
import type { ObsidianSurfaceHooks } from "../src/note-surface/obsidian.ts";
import { maxSingleLineBytes } from "../src/note-section/section-commit.ts";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  commandKey,
  killedPut,
  settleWiki,
  temporaryFilesIn,
} from "./support/block-marker-settle.ts";
import {
  ingestionWiki,
  newStateHome,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import { noteWithSection } from "./support/obsidian-note-surface.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const recordId = "person_ada_example";
const noteRelativePath = "wiki/people/ada-example.md";
const sectionHeading = "Fixture blocks";
const commandIdentity = "fixture-wiki.fixture-block.put";

function temporaryFilesInFolder(folderPath: string): readonly string[] {
  return readdirSync(folderPath)
    .filter((name) => name.endsWith(".tmp"))
    .toSorted();
}

describe("obsidian saved name settle cleanup and checkpoint validation", () => {
  test(
    "moving a note to another folder after a pre-checkpoint kill removes the leftover temporary file in the old folder on the next write",
    async () => {
      const wiki = settleWiki();
      const killed = killedPut(wiki, commandKey, "before-checkpoint");
      expect(killed).toBe(true);
      const leftoverBeforeMove = temporaryFilesIn(wiki);
      expect(leftoverBeforeMove.length).toBe(1);

      const movedFolder = join(wiki.wiki, "wiki/contacts");
      mkdirSync(movedFolder, { recursive: true });
      const movedNotePath = join(movedFolder, "ada-moved.md");
      renameSync(wiki.notePath, movedNotePath);
      const tablePath = join(wiki.wiki, "family-table.json");
      const tableText = readFileSync(tablePath, "utf8").replace(
        '"wiki/people/"',
        '"wiki/contacts/"',
      );
      writeFileSync(tablePath, tableText);

      const cli = fixtureWiki({
        environment: { XDG_STATE_HOME: wiki.stateHome },
        ingestion: true,
        commandOwnedSections: [sectionHeading],
        noteSurface: (mount) => createObsidianNoteSurface(mount),
      });
      const access = cli.sectionAccessFor(wiki.wiki);
      const read = await readSection(access, recordId, sectionHeading);
      expect(read.kind).toBe("read");
      if (read.kind !== "read") return;
      const prepared = publishSection(access, {
        base: read.section,
        edit: [
          {
            kind: "put",
            block: {
              key: commandKey,
              plain: `### ${commandKey}\n- Likes coffee`,
              appearance: { kind: "command", writtenOn: "2026-12-01" },
            },
          },
        ],
        headerFields: [],
        fields: {},
        privacy: "normal",
        commandIdentity,
      });
      expect(prepared.kind).toBe("ready");
      if (prepared.kind !== "ready") return;
      const nextOutcome = await prepared.publication.commit({
        operationId: "op-after-move",
        writtenAt: "2026-12-01T00:00:01Z",
      });
      expect(nextOutcome.kind).toBe("written");
      expect(temporaryFilesInFolder(wiki.noteFolder)).toEqual([]);
      expect(temporaryFilesInFolder(movedFolder)).toEqual([]);
      expect(readFileSync(movedNotePath, "utf8")).toContain("Likes coffee");
    },
    testTimeoutForCommands(2),
  );

  test("settling an unlanded pending publication removes the saved temporary file before deleting the pending row", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        [noteRelativePath]: noteWithSection(recordId, sectionHeading, ""),
      },
    });
    const noteFolder = join(wiki, "wiki/people");
    const selection = storeSelectionIn(stateHome);

    const firstCli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      commandOwnedSections: [sectionHeading],
      noteSurface: (mount) =>
        createObsidianNoteSurface(mount, {
          shouldFailAt: (stage) => stage === "after-temp-file",
        }),
    });
    const firstAccess = firstCli.sectionAccessFor(wiki);
    const firstRead = await readSection(firstAccess, recordId, sectionHeading);
    expect(firstRead.kind).toBe("read");
    if (firstRead.kind !== "read") return;
    const firstPrepared = publishSection(firstAccess, {
      base: firstRead.section,
      edit: [
        {
          kind: "put",
          block: {
            key: "Standing facts",
            plain:
              "### Standing facts\n- First attempt stopped after temp file.",
            appearance: { kind: "command", writtenOn: "2026-12-01" },
          },
        },
      ],
      headerFields: [],
      fields: {},
      privacy: "normal",
      commandIdentity,
    });
    expect(firstPrepared.kind).toBe("ready");
    if (firstPrepared.kind !== "ready") return;
    const firstOutcome = await firstPrepared.publication.commit({
      operationId: "op-first-stopped",
      writtenAt: "2026-12-01T00:00:00Z",
    });
    expect(firstOutcome.kind).toBe("unconfirmed");
    expect(temporaryFilesInFolder(noteFolder)).toEqual([
      ".ada-example.md.op-first-stopped.tmp",
    ]);

    const pendingOperationIdsDuringRemove: string[] = [];
    const secondCli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      commandOwnedSections: [sectionHeading],
      noteSurface: (mount) => {
        const real = createObsidianNoteSurface(mount);
        return {
          get profile() {
            return real.profile;
          },
          list: (options) => real.list(options),
          read: (id, section, options) => real.read(id, section, options),
          prepare: (input) => real.prepare(input),
          preflight: (prepared, signal) => real.preflight(prepared, signal),
          publish: (prepared, run) => real.publish(prepared, run),
          landed: (savedName) => real.landed(savedName),
          removeSavedFile: async (savedName) => {
            const storeDuringRemove = readItemStore(selection);
            if (storeDuringRemove.kind === "ok") {
              pendingOperationIdsDuringRemove.push(
                ...storeDuringRemove.value.pendingPublications.map(
                  (row) => row.operationId,
                ),
              );
            }
            await real.removeSavedFile(savedName);
          },
        };
      },
    });
    const secondAccess = secondCli.sectionAccessFor(wiki);
    const secondRead = await readSection(
      secondAccess,
      recordId,
      sectionHeading,
    );
    expect(secondRead.kind).toBe("read");
    if (secondRead.kind !== "read") return;
    const secondPrepared = publishSection(secondAccess, {
      base: secondRead.section,
      edit: [
        {
          kind: "put",
          block: {
            key: "Standing facts",
            plain:
              "### Standing facts\n- Second write settles the stopped one.",
            appearance: { kind: "command", writtenOn: "2026-12-01" },
          },
        },
      ],
      headerFields: [],
      fields: {},
      privacy: "normal",
      commandIdentity,
    });
    expect(secondPrepared.kind).toBe("ready");
    if (secondPrepared.kind !== "ready") return;
    const secondOutcome = await secondPrepared.publication.commit({
      operationId: "op-second-write",
      writtenAt: "2026-12-01T00:00:01Z",
    });
    expect(secondOutcome.kind).toBe("written");
    expect(pendingOperationIdsDuringRemove).toEqual(["op-first-stopped"]);
    expect(temporaryFilesInFolder(noteFolder)).toEqual([]);
    const storeAfter = readItemStore(selection);
    expect(storeAfter.kind).toBe("ok");
    if (storeAfter.kind === "ok") {
      expect(storeAfter.value.pendingPublications).toEqual([]);
    }
  });

  test("an oversized publish checkpoint step state removes the temporary file and names the byte-limit cause instead of a store lock repair", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        [noteRelativePath]: noteWithSection(recordId, sectionHeading, ""),
      },
    });
    const noteFolder = join(wiki, "wiki/people");
    const oversizedStepState = "x".repeat(maxSingleLineBytes + 1);
    const hooks: ObsidianSurfaceHooks = {};

    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      commandOwnedSections: [sectionHeading],
      noteSurface: (mount) => {
        const real = createObsidianNoteSurface(mount, hooks);
        return {
          get profile() {
            return real.profile;
          },
          list: (options) => real.list(options),
          read: (id, section, options) => real.read(id, section, options),
          prepare: (input) => real.prepare(input),
          preflight: (prepared, signal) => real.preflight(prepared, signal),
          publish: (prepared, run) =>
            real.publish(prepared, {
              ...run,
              checkpoint: () => run.checkpoint(oversizedStepState),
            }),
          landed: (savedName) => real.landed(savedName),
          removeSavedFile: (savedName) => real.removeSavedFile(savedName),
        };
      },
    });
    const access = cli.sectionAccessFor(wiki);
    const read = await readSection(access, recordId, sectionHeading);
    expect(read.kind).toBe("read");
    if (read.kind !== "read") return;
    const prepared = publishSection(access, {
      base: read.section,
      edit: [
        {
          kind: "put",
          block: {
            key: "Standing facts",
            plain: "### Standing facts\n- Oversized step state check.",
            appearance: { kind: "command", writtenOn: "2026-12-01" },
          },
        },
      ],
      headerFields: [],
      fields: {},
      privacy: "normal",
      commandIdentity,
    });
    expect(prepared.kind).toBe("ready");
    if (prepared.kind !== "ready") return;
    const outcome = await prepared.publication.commit({
      operationId: "op-oversized-step-state",
      writtenAt: "2026-12-01T00:00:00Z",
    });

    expect(outcome.kind).toBe("unconfirmed");
    expect(temporaryFilesInFolder(noteFolder)).toEqual([]);
    if (outcome.kind === "unconfirmed") {
      expect(outcome.repair).toContain(String(maxSingleLineBytes));
      expect(outcome.repair).toContain("Repair:");
      expect(outcome.repair).not.toContain("not locked");
    }
  });
});

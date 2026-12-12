import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { publishSection, readSection } from "agent-wiki-core/notes";
import { createObsidianNoteSurface } from "../src/note-surface/obsidian.ts";
import { recordPendingPublication } from "../src/shared/item-store/blocks.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { readRawPendingAndEntries } from "./support/chapter-apply-settle.ts";
import {
  ingestionWiki,
  newStateHome,
  storePathIn,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import { noteWithSection } from "./support/obsidian-note-surface.ts";
import { faultAt } from "./support/obsidian-write-faults.ts";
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

describe("note-section settle data-integrity guards", () => {
  test(
    "preserves the saved temporary file and pending row when deleting a never-started pending publication hits SQLITE_BUSY",
    async () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki({
        notes: {
          [noteRelativePath]: noteWithSection(recordId, sectionHeading, ""),
        },
      });
      const noteFolder = join(wiki, "wiki/people");
      const storePath = storePathIn(stateHome);

      const firstCli = fixtureWiki({
        environment: { XDG_STATE_HOME: stateHome },
        ingestion: true,
        commandOwnedSections: [sectionHeading],
        noteSurface: (mount) =>
          createObsidianNoteSurface(mount, {
            fileSeam: faultAt("after-temp-file"),
          }),
      });
      const firstAccess = firstCli.sectionAccessFor(wiki);
      const firstRead = await readSection(
        firstAccess,
        recordId,
        sectionHeading,
      );
      expect(firstRead.kind).toBe("read");
      if (firstRead.kind !== "read") return;
      const firstPrepared = publishSection(firstAccess, {
        base: firstRead.section,
        edit: [
          {
            kind: "put",
            block: {
              key: "Standing facts",
              plain: "### Standing facts\n- Stopped after temp file.",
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
        operationId: "op-busy-never-started",
        writtenAt: "2026-12-01T00:00:00Z",
      });
      expect(firstOutcome.kind).toBe("unconfirmed");
      expect(temporaryFilesInFolder(noteFolder)).toEqual([
        ".ada-example.md.op-busy-never-started.tmp",
      ]);

      const secondCli = fixtureWiki({
        environment: { XDG_STATE_HOME: stateHome },
        ingestion: true,
        commandOwnedSections: [sectionHeading],
        noteSurface: (mount) => createObsidianNoteSurface(mount),
      });
      const secondAccess = secondCli.sectionAccessFor(wiki);
      const secondRead = await readSection(
        secondAccess,
        recordId,
        sectionHeading,
      );
      expect(secondRead.kind).toBe("read");
      if (secondRead.kind !== "read") return;
      expect(secondRead.section.pending?.state).toBe("never-started");

      const secondPrepared = publishSection(secondAccess, {
        base: secondRead.section,
        edit: [
          {
            kind: "put",
            block: {
              key: "Standing facts",
              plain: "### Standing facts\n- Retry while store is locked.",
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

      const lockDatabase = new Database(storePath, { readwrite: true });
      let outcome;
      try {
        lockDatabase.run("BEGIN IMMEDIATE");
        outcome = await secondPrepared.publication.commit({
          operationId: "op-busy-retry",
          writtenAt: "2026-12-01T00:00:01Z",
        });
      } finally {
        if (lockDatabase.inTransaction) lockDatabase.run("ROLLBACK");
        lockDatabase.close();
      }

      expect(outcome.kind).toBe("unconfirmed");
      if (outcome.kind === "unconfirmed") {
        expect(outcome.repair).toContain("the store is busy");
        expect(outcome.repair).toContain("Repair:");
      }
      expect(temporaryFilesInFolder(noteFolder)).toEqual([
        ".ada-example.md.op-busy-never-started.tmp",
      ]);
      const rawAfter = readRawPendingAndEntries(storePath);
      expect(rawAfter.pendingRows).toEqual([
        {
          record_id: recordId,
          section: sectionHeading,
          operation_id: "op-busy-never-started",
        },
      ]);
    },
    testTimeoutForCommands(2),
  );

  test(
    "fails closed and preserves the pending row when a landed pending publication has unreadable target blocks",
    async () => {
      const unreadablePayloads = [
        "{}",
        "[]",
        "not-json",
        JSON.stringify({ writtenAt: "2026-12-01T00:00:00Z" }),
      ] as const;

      for (const [index, payload] of unreadablePayloads.entries()) {
        const stateHome = newStateHome();
        const wiki = ingestionWiki({
          notes: {
            [noteRelativePath]: noteWithSection(recordId, sectionHeading, ""),
          },
        });
        const selection = storeSelectionIn(stateHome);
        const storePath = storePathIn(stateHome);
        const operationId = `op-corrupt-landed-${String(index)}`;
        const seeded = recordPendingPublication(selection, {
          recordId,
          section: sectionHeading,
          intentKey: "v1:sha256:seeded-corrupt-intent",
          commandIdentity,
          operationId,
          baseBlocksJson: "[]",
          targetBlocksJson: payload,
          stepState: `.ada-example.md.${operationId}.tmp`,
        });
        expect(seeded.kind).toBe("ok");

        const cli = fixtureWiki({
          environment: { XDG_STATE_HOME: stateHome },
          ingestion: true,
          commandOwnedSections: [sectionHeading],
          noteSurface: (mount) => createObsidianNoteSurface(mount),
        });
        const access = cli.sectionAccessFor(wiki);
        const read = await readSection(access, recordId, sectionHeading);
        expect(read.kind).toBe("read");
        if (read.kind !== "read") return;
        expect(read.section.pending?.state).toBe("landed");

        const prepared = publishSection(access, {
          base: read.section,
          edit: [
            {
              kind: "put",
              block: {
                key: "Standing facts",
                plain: "### Standing facts\n- Should fail closed.",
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
          operationId: `op-retry-${String(index)}`,
          writtenAt: "2026-12-01T00:00:02Z",
        });
        expect(outcome.kind).toBe("unconfirmed");
        if (outcome.kind === "unconfirmed") {
          expect(outcome.repair).toContain("unreadable target blocks");
          expect(outcome.repair).toContain("Repair:");
        }
        const rawAfter = readRawPendingAndEntries(storePath);
        expect(rawAfter.pendingRows).toEqual([
          {
            record_id: recordId,
            section: sectionHeading,
            operation_id: operationId,
          },
        ]);
      }
    },
    testTimeoutForCommands(2),
  );
});

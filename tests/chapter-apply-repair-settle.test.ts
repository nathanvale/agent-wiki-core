import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { chmodSync, readFileSync, realpathSync } from "node:fs";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { publishSection, readSection } from "agent-wiki-core/notes";
import type { NoteSurface } from "agent-wiki-core/notes";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { readCappedText } from "./support/process-output.ts";
import {
  overwriteNoteFile,
  runChapterApplyInProcess,
  runChapterApplyRepairInProcess,
  setupCleanFirstChapterWiki,
} from "./support/chapter-apply.ts";
import {
  chapterRepairArgs,
  familyCheckCount,
  parsePausedChildOutput,
  readRawPendingAndEntries,
  readSingleUnfinishedEntry,
  runChapterApplyCrash,
  runStateReportPlain,
} from "./support/chapter-apply-settle.ts";
import {
  ingestionWiki,
  newStateHome,
  pushArguments,
  runFixtureProcess,
  storePathIn,
  unfinishedCountIn,
} from "./support/ingestion-wiki.ts";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import { readObject } from "./support/json.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

async function seedTamperedChapterWiki() {
  const fixture = await setupCleanFirstChapterWiki({
    includeStandingFacts: true,
  });
  const seeded = await runChapterApplyInProcess(
    fixture.cli,
    fixture.wiki,
    fixture.draftPath,
  );
  expect(seeded.exitCode, seeded.envelope.message).toBe(0);
  const cleanText = readFileSync(fixture.notePath, "utf8");
  const tamperedText = cleanText.replace(
    "We traded tomato seedlings on Saturday morning.",
    "We traded tomato seedlings on Saturday morninh.",
  );
  expect(tamperedText).not.toBe(cleanText);
  overwriteNoteFile(fixture.notePath, tamperedText);
  return fixture;
}

describe("spec O check 7: interrupted settle", () => {
  test(
    "settles before-note-write and after-note-write crashes for --repair, and state report opens no store file",
    async () => {
      const repairCrashPoints = ["before-temp-file", "after-rename"] as const;
      for (const crashPoint of repairCrashPoints) {
        const fixture = await seedTamperedChapterWiki();
        const crashed = runChapterApplyCrash(
          fixture.stateHome,
          chapterRepairArgs(fixture.wiki),
          crashPoint,
        );
        expect(crashed.killed).toBe(true);

        const storePath = storePathIn(fixture.stateHome);
        chmodSync(storePath, 0o000);
        try {
          const summaryPositiveControl = runFixtureProcess(fixture.stateHome, [
            "item-store",
            "summary",
            "--wiki",
            fixture.wiki,
            "--json",
          ]);
          expect(summaryPositiveControl.exitCode).not.toBe(0);

          const entry = await readSingleUnfinishedEntry(fixture.cli);
          const crashedOpId = entry.operationId;
          expect(entry.commandIdentity).toBe("fixture-wiki.chapter.apply");
          expect(entry.store).toBeNull();
          expect(entry.resource).toEqual({
            kind: "wiki",
            path: realpathSync.native(fixture.wiki),
          });

          const plain = runStateReportPlain(fixture.stateHome);
          expect(plain.exitCode, plain.stderr).toBe(0);
          expect(plain.stdout).toContain(crashedOpId);
          expect(plain.stdout).toContain(
            `wiki ${realpathSync.native(fixture.wiki)}`,
          );
          expect(plain.stdout).toContain(
            "Next step: run the same chapter apply command again with the same draft, or rerun chapter apply --repair.",
          );

          chmodSync(storePath, 0o600);
          const rawBeforeRerun = readRawPendingAndEntries(storePath);
          expect(rawBeforeRerun.pendingRows).toHaveLength(1);
          expect(rawBeforeRerun.blockEntries.length).toBeGreaterThanOrEqual(2);

          const repairRerun = await runChapterApplyRepairInProcess(
            fixture.cli,
            fixture.wiki,
          );
          expect(repairRerun.exitCode, repairRerun.envelope.message).toBe(0);
          expect(repairRerun.envelope.result.causeCode).toBe(
            "SUCCESS_COMPLETED",
          );
          expect(repairRerun.envelope.result.superseded).toContain(crashedOpId);
          const rerunData = readObject(
            repairRerun.envelope.result.data,
            "chapter apply repair rerun data",
            (record) => record,
          );
          expect(rerunData["status"]).toBe(
            crashPoint === "after-rename" ? "unchanged" : "repaired",
          );
          expect(await unfinishedCountIn(fixture.stateHome)).toBe(0);
          const rawRepairStore = readRawPendingAndEntries(storePath);
          expect(rawRepairStore.pendingRows).toEqual([]);
          expect(rawRepairStore.blockEntries.length).toBeGreaterThanOrEqual(2);
          expect(await familyCheckCount(fixture.cli, fixture.wiki)).toBe(0);
        } finally {
          chmodSync(storePath, 0o600);
        }
      }
    },
    testTimeoutForCommands(8),
  );

  test(
    "reports mixed unfinished --repair and ingestion-batch push cases and closes only the repair case on rerun",
    async () => {
      const repairFixture = await seedTamperedChapterWiki();
      const repairCrash = runChapterApplyCrash(
        repairFixture.stateHome,
        chapterRepairArgs(repairFixture.wiki),
        "after-rename",
      );
      expect(repairCrash.killed).toBe(true);

      const repairEntry = await readSingleUnfinishedEntry(repairFixture.cli);
      const repairOpId = repairEntry.operationId;

      const pushCrash = runChapterApplyCrash(
        repairFixture.stateHome,
        [
          ...pushArguments(
            repairFixture.wiki,
            chatBatch(
              [chatItem("mixed-unfinished", { record: "person_ada" })],
              {
                records: ["person_ada"],
              },
            ),
          ),
          "--json",
        ],
        "case-open-nothing-saved",
      );
      expect(pushCrash.killed).toBe(true);
      expect(await unfinishedCountIn(repairFixture.stateHome)).toBe(2);

      const mixedPlain = runStateReportPlain(repairFixture.stateHome);
      expect(mixedPlain.exitCode, mixedPlain.stderr).toBe(0);
      expect(mixedPlain.stdout).toContain(
        "Next step: push the same batch again to heal each unfinished push.",
      );
      expect(mixedPlain.stdout).toContain(
        "Next step: run the same chapter apply command again with the same draft, or rerun chapter apply --repair.",
      );
      expect(mixedPlain.stdout).toContain(
        `store ${storePathIn(repairFixture.stateHome)}`,
      );

      const repairRerun = await runChapterApplyRepairInProcess(
        repairFixture.cli,
        repairFixture.wiki,
      );
      expect(repairRerun.exitCode, repairRerun.envelope.message).toBe(0);
      expect(repairRerun.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
      expect(repairRerun.envelope.result.superseded).toContain(repairOpId);
      const rerunData = readObject(
        repairRerun.envelope.result.data,
        "chapter apply mixed repair rerun data",
        (record) => record,
      );
      expect(rerunData["status"]).toBe("unchanged");
      expect(await unfinishedCountIn(repairFixture.stateHome)).toBe(1);

      const remaining = await readSingleUnfinishedEntry(repairFixture.cli);
      expect(remaining.commandIdentity).toBe(
        "fixture-wiki.ingestion-batch.push",
      );

      const rawRepairStore = readRawPendingAndEntries(
        storePathIn(repairFixture.stateHome),
      );
      expect(rawRepairStore.pendingRows).toEqual([]);
      expect(rawRepairStore.blockEntries.length).toBeGreaterThanOrEqual(2);
      expect(
        await familyCheckCount(repairFixture.cli, repairFixture.wiki),
      ).toBe(0);
    },
    testTimeoutForCommands(6),
  );
});

describe("section commit checkpoint refusal on memory note surface", () => {
  test(
    "publishSection.commit resolves to unconfirmed with busy-store repair when checkpointPendingPublication hits SQLITE_BUSY",
    async () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki();
      const storePath = storePathIn(stateHome);
      const recordId = "person_ada_example";
      const sectionHeading = "Fixture blocks";
      const baseSurface = memoryNoteSurface({
        records: [
          {
            recordId,
            family: "person",
            title: "Ada Example",
            sections: { [sectionHeading]: [] },
          },
        ],
      });
      let lockOnPublish = true;
      let lockDatabase: Database | null = null;
      const surface: NoteSurface = {
        get profile() {
          return baseSurface.profile;
        },
        list: (options) => baseSurface.list(options),
        read: (id, section, options) => baseSurface.read(id, section, options),
        prepare: (input) => baseSurface.prepare(input),
        preflight: (prepared, signal) =>
          baseSurface.preflight(prepared, signal),
        publish: (prepared, run) => {
          if (lockOnPublish) {
            lockDatabase = new Database(storePath, { readwrite: true });
            lockDatabase.run("BEGIN IMMEDIATE");
          }
          return baseSurface.publish(prepared, run);
        },
        landed: (savedName) => baseSurface.landed(savedName),
        removeSavedFile: (savedName) => baseSurface.removeSavedFile(savedName),
      };
      const cli = fixtureWiki({
        environment: { XDG_STATE_HOME: stateHome },
        ingestion: true,
        commandOwnedSections: [sectionHeading],
        noteSurface: () => surface,
      });
      const access = cli.sectionAccessFor(wiki);
      const initialRead = await readSection(access, recordId, sectionHeading);
      expect(initialRead.kind).toBe("read");
      if (initialRead.kind !== "read") return;
      const prepared = publishSection(access, {
        base: initialRead.section,
        edit: [
          {
            kind: "put",
            block: {
              key: "Standing facts",
              plain: "### Standing facts\n- Checkpoint lock check.",
              appearance: { kind: "command", writtenOn: "2026-12-01" },
            },
          },
        ],
        headerFields: [],
        fields: {},
        privacy: "normal",
        commandIdentity: "fixture-wiki.fixture-block.put",
      });
      expect(prepared.kind).toBe("ready");
      if (prepared.kind !== "ready") return;

      try {
        const outcome = await prepared.publication.commit({
          operationId: "op-memory-checkpoint-busy",
          writtenAt: "2026-12-01T00:00:00Z",
        });
        expect(outcome.kind).toBe("unconfirmed");
        if (outcome.kind === "unconfirmed") {
          expect(outcome.repair).toContain("the store is busy");
          expect(outcome.repair).toContain("Repair:");
        }
        const afterLocked = await baseSurface.read(recordId, sectionHeading);
        expect(afterLocked.kind).toBe("read");
        if (afterLocked.kind === "read") {
          expect(afterLocked.note.blocks).toEqual([]);
        }
      } finally {
        if (lockDatabase !== null) {
          const db: Database = lockDatabase;
          if (db.inTransaction) db.run("ROLLBACK");
          db.close();
          lockDatabase = null;
        }
      }

      lockOnPublish = false;
      const retryRead = await readSection(access, recordId, sectionHeading);
      expect(retryRead.kind).toBe("read");
      if (retryRead.kind !== "read") return;
      const retryPrepared = publishSection(access, {
        base: retryRead.section,
        edit: [
          {
            kind: "put",
            block: {
              key: "Standing facts",
              plain: "### Standing facts\n- Checkpoint lock check.",
              appearance: { kind: "command", writtenOn: "2026-12-01" },
            },
          },
        ],
        headerFields: [],
        fields: {},
        privacy: "normal",
        commandIdentity: "fixture-wiki.fixture-block.put",
      });
      expect(retryPrepared.kind).toBe("ready");
      if (retryPrepared.kind !== "ready") return;
      const retryOutcome = await retryPrepared.publication.commit({
        operationId: "op-memory-checkpoint-retry",
        writtenAt: "2026-12-01T00:00:00Z",
      });
      expect(retryOutcome.kind).toBe("written");
    },
    testTimeoutForCommands(2),
  );
});

describe("paused child output truncation guard", () => {
  test("fails loudly when stdout or stderr is truncated instead of silently parsing", async () => {
    const validEnvelopeJson = JSON.stringify({
      message: "ok",
      result: {
        causeCode: "SUCCESS_COMPLETED",
        transactionState: "committed",
      },
    });
    const clean = parsePausedChildOutput({
      exitCode: 0,
      signalCode: null,
      stdout: { text: validEnvelopeJson, truncated: false },
      stderr: { text: "", truncated: false },
    });
    expect(clean).toEqual({
      exitCode: 0,
      causeCode: "SUCCESS_COMPLETED",
      transactionState: "committed",
      message: "ok",
    });

    const truncatedCases = [
      {
        stdoutTruncated: true,
        stderrTruncated: false,
        mustInclude: "stdout",
        mustExclude: "stderr",
      },
      {
        stdoutTruncated: false,
        stderrTruncated: true,
        mustInclude: "stderr",
        mustExclude: "stdout",
      },
      {
        stdoutTruncated: true,
        stderrTruncated: true,
        mustInclude: "stdout and stderr",
        mustExclude: null,
      },
    ] as const;

    for (const item of truncatedCases) {
      let thrown: unknown = null;
      try {
        parsePausedChildOutput({
          exitCode: 0,
          signalCode: null,
          stdout: { text: validEnvelopeJson, truncated: item.stdoutTruncated },
          stderr: {
            text: "paused before rename\n",
            truncated: item.stderrTruncated,
          },
        });
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(Error);
      const message = thrown instanceof Error ? thrown.message : "";
      expect(message).toContain(item.mustInclude);
      expect(message).toContain("Repair:");
      if (item.mustExclude !== null) {
        expect(message).not.toContain(item.mustExclude);
      }
    }

    const overCapStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(`${validEnvelopeJson}…`));
        controller.close();
      },
    });
    const capturedOverCap = await readCappedText(overCapStream, {
      maxBytes: Buffer.byteLength(validEnvelopeJson, "utf8"),
    });
    expect(capturedOverCap.truncated).toBe(true);
    expect(() =>
      parsePausedChildOutput({
        exitCode: 0,
        signalCode: null,
        stdout: capturedOverCap,
        stderr: { text: "", truncated: false },
      }),
    ).toThrow(/stdout/);
  });
});

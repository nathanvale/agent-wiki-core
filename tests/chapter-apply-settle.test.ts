import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { chmodSync, readFileSync, realpathSync } from "node:fs";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import type { NoteSurface } from "agent-wiki-core/notes";
import { stateReportPlainLines } from "../src/ingestion/plain.ts";
import {
  createChapterApplyCli,
  overwriteNoteFile,
  runChapterApplyInProcess,
  runChapterApplyRepairInProcess,
  setupCleanFirstChapterWiki,
} from "./support/chapter-apply.ts";
import {
  chapterApplyArgs,
  chapterRepairArgs,
  createSecondWikiInStateHome,
  familyCheckCount,
  readRawPendingAndEntries,
  readSingleUnfinishedEntry,
  runChapterApplyCrash,
  runChapterApplyProcess,
  runStateReportPlain,
  runWithHeldTransaction,
  startPausedChapterApply,
  stateHandleFor,
} from "./support/chapter-apply-settle.ts";
import {
  pushArguments,
  readSqlReceipts,
  runFixtureInProcess,
  runFixtureProcess,
  storePathIn,
  unfinishedCountIn,
} from "./support/ingestion-wiki.ts";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

describe("spec O check 7: wiki scope", () => {
  test(
    "records only wiki root in scope, does not hold on item-store lock, and handles SQLITE_BUSY cleanly",
    async () => {
      const fixture = await setupCleanFirstChapterWiki({
        includeStorySoFar: true,
      });
      const applied = await runChapterApplyInProcess(
        fixture.cli,
        fixture.wiki,
        fixture.draftPath,
      );
      expect(applied.exitCode, applied.envelope.message).toBe(0);
      expect(applied.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");

      const state = stateHandleFor(fixture.stateHome);
      const applyEntries = readRawPendingAndEntries(
        storePathIn(fixture.stateHome),
      ).blockEntries;
      const applyOperationId = applyEntries[0]?.operation_id ?? "";
      expect(applyOperationId).not.toBe("");
      const applyHistory = await state.history(applyOperationId);
      expect(applyHistory.ok).toBe(true);
      if (!applyHistory.ok) return;
      expect(
        applyHistory.history.scope.resources.map((entry) => ({
          resource: entry.resource,
          path: entry.path,
        })),
      ).toEqual([
        { resource: "wiki", path: realpathSync.native(fixture.wiki) },
      ]);

      const pushRun = await runFixtureInProcess(
        fixture.stateHome,
        pushArguments(
          fixture.wiki,
          chatBatch([chatItem("scope-check-item", { record: "person_ada" })], {
            records: ["person_ada"],
          }),
        ),
      );
      expect(pushRun.kind).toBe("envelope");
      if (pushRun.kind !== "envelope") return;
      expect(pushRun.exitCode, pushRun.envelope.message).toBe(0);
      const receipts = readSqlReceipts(storePathIn(fixture.stateHome));
      const pushOperationId = receipts.at(-1)?.operation_id ?? "";
      expect(pushOperationId).not.toBe("");
      const pushHistory = await state.history(pushOperationId);
      expect(pushHistory.ok).toBe(true);
      if (!pushHistory.ok) return;
      expect(
        pushHistory.history.scope.resources.some(
          (entry) => entry.resource === "item-store",
        ),
      ).toBe(true);

      const storeHeldOutcome = await runWithHeldTransaction(
        async (stateHandle) => {
          const pushWhileHolding = await runFixtureInProcess(
            fixture.stateHome,
            pushArguments(
              fixture.wiki,
              chatBatch(
                [chatItem("scope-hold-store", { record: "person_ada" })],
                { records: ["person_ada"] },
              ),
            ),
            { stateHandle },
          );
          expect(
            pushWhileHolding.kind === "envelope" &&
              pushWhileHolding.exitCode === 0,
          ).toBe(true);
        },
        () =>
          runChapterApplyInProcess(
            fixture.cli,
            fixture.wiki,
            fixture.draftPath,
          ),
      );
      expect(storeHeldOutcome.envelope.result.causeCode).toBe(
        "SUCCESS_COMPLETED",
      );

      const busyFixture = await setupCleanFirstChapterWiki({
        includeStorySoFar: true,
      });
      const storePath = storePathIn(busyFixture.stateHome);
      let lockDatabase: Database | null = null;
      const busyCli = createChapterApplyCli({
        stateHome: busyFixture.stateHome,
        noteSurface: (mount) => {
          const real = obsidianNoteSurface(mount);
          return {
            ...real,
            publish: async (prepared, run) => {
              const outcome = await real.publish(prepared, run);
              lockDatabase = new Database(storePath, { readwrite: true });
              lockDatabase.run("BEGIN EXCLUSIVE");
              return outcome;
            },
          };
        },
      });
      try {
        const busyRun = await runChapterApplyInProcess(
          busyCli,
          busyFixture.wiki,
          busyFixture.draftPath,
        );
        expect(busyRun.exitCode).toBe(3);
        expect(busyRun.envelope.result.causeCode).toBe(
          "DOMAIN_WIKI_WRITE_UNCONFIRMED",
        );
        expect(busyRun.envelope.result.transactionState).toBe("unknown");
      } finally {
        if (lockDatabase !== null) {
          const db: Database = lockDatabase;
          if (db.inTransaction) db.run("ROLLBACK");
          db.close();
        }
      }

      const settledRerun = await runChapterApplyInProcess(
        busyFixture.cli,
        busyFixture.wiki,
        busyFixture.draftPath,
      );
      expect(settledRerun.exitCode, settledRerun.envelope.message).toBe(0);
      expect(settledRerun.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
      const rawAfter = readRawPendingAndEntries(storePath);
      expect(rawAfter.pendingRows).toEqual([]);
      expect(rawAfter.blockEntries.length).toBeGreaterThan(0);
      expect(await unfinishedCountIn(busyFixture.stateHome)).toBe(0);
    },
    testTimeoutForCommands(4),
  );
});

describe("spec O check 7: interrupted settle", () => {
  test(
    "settles before-note-write and after-note-write crashes for --draft and --repair, and state report opens no store file",
    async () => {
      const draftCrashPoints = ["before-temp-file", "after-rename"] as const;
      for (const crashPoint of draftCrashPoints) {
        const fixture = await setupCleanFirstChapterWiki({
          includeStorySoFar: true,
        });
        const crashed = runChapterApplyCrash(
          fixture.stateHome,
          chapterApplyArgs(fixture.wiki, fixture.draftPath),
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
          const rerun = await runChapterApplyInProcess(
            fixture.cli,
            fixture.wiki,
            fixture.draftPath,
          );
          expect(rerun.exitCode, rerun.envelope.message).toBe(0);
          expect(rerun.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
          expect(rerun.envelope.result.superseded).toContain(crashedOpId);
          expect(await unfinishedCountIn(fixture.stateHome)).toBe(0);
          const rawStore = readRawPendingAndEntries(storePath);
          expect(rawStore.pendingRows).toEqual([]);
          expect(rawStore.blockEntries.length).toBeGreaterThanOrEqual(2);
          expect(await familyCheckCount(fixture.cli, fixture.wiki)).toBe(0);
        } finally {
          chmodSync(storePath, 0o600);
        }
      }

      const repairFixture = await setupCleanFirstChapterWiki({
        includeStorySoFar: true,
      });
      const seeded = await runChapterApplyInProcess(
        repairFixture.cli,
        repairFixture.wiki,
        repairFixture.draftPath,
      );
      expect(seeded.exitCode, seeded.envelope.message).toBe(0);
      const cleanText = readFileSync(repairFixture.notePath, "utf8");
      overwriteNoteFile(
        repairFixture.notePath,
        cleanText.replace(
          "We traded tomato seedlings on Saturday morning.",
          "We traded tomato seedlings on Saturday morninh.",
        ),
      );

      const repairCrash = runChapterApplyCrash(
        repairFixture.stateHome,
        chapterRepairArgs(repairFixture.wiki),
        "after-rename",
      );
      expect(repairCrash.killed).toBe(true);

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
      const rawRepairStore = readRawPendingAndEntries(
        storePathIn(repairFixture.stateHome),
      );
      expect(rawRepairStore.pendingRows).toEqual([]);
      expect(
        await familyCheckCount(repairFixture.cli, repairFixture.wiki),
      ).toBe(0);
    },
    testTimeoutForCommands(8),
  );

  test("classifies generated command identities across all four state report categories", () => {
    const prefixes = ["alpha-wiki", "beta", "my.tool", "fixture-wiki"];
    const cases = [
      {
        suffix: ".ingestion-batch.push",
        expectedNextStep:
          "Next step: push the same batch again to heal each unfinished push.",
        entryFields: { store: "fixture-state/store.sqlite" },
      },
      {
        suffix: ".chapter.apply",
        expectedNextStep:
          "Next step: run the same chapter apply command again with the same draft, or rerun chapter apply --repair.",
        entryFields: {
          store: null,
          resource: { kind: "wiki", path: "fixture-wiki" },
        },
      },
      {
        suffix: ".note.create",
        expectedNextStep: "Next step: check each listed note on disk by hand;",
        entryFields: {
          store: null,
          resource: { kind: "note", path: "fixture-wiki/n.md" },
        },
      },
      {
        suffix: ".note.file",
        expectedNextStep: "Next step: check each listed note on disk by hand;",
        entryFields: {
          store: null,
          resource: { kind: "note", path: "fixture-wiki/n.md" },
        },
      },
      {
        suffix: ".chapter.apply.extra",
        expectedNextStep:
          "Next step: inspect each listed resource by hand before retrying.",
        entryFields: {
          store: null,
          resource: { kind: "wiki", path: "fixture-wiki" },
        },
      },
    ];
    for (const prefix of prefixes) {
      for (const item of cases) {
        const lines = stateReportPlainLines({
          result: {
            data: {
              unfinished: [
                {
                  operationId: "op-1",
                  commandIdentity: `${prefix}${item.suffix}`,
                  effects: [],
                  ...item.entryFields,
                },
              ],
            },
          },
        });
        const nextSteps = lines.filter((line) => line.startsWith("Next step:"));
        expect(nextSteps).toHaveLength(1);
        expect(nextSteps[0]).toContain(item.expectedNextStep);
      }
    }
  });
});

describe("spec O check 7: preflight conflict", () => {
  test("refuses when note changes between read and preflight, and writes cleanly when untouched", async () => {
    const conflictFixture = await setupCleanFirstChapterWiki({
      includeStorySoFar: true,
    });
    const externalNoteText = `${readFileSync(conflictFixture.notePath, "utf8")}\nExternal edit line.\n`;
    const conflictCli = createChapterApplyCli({
      stateHome: conflictFixture.stateHome,
      noteSurface: (mount): NoteSurface => {
        const real = obsidianNoteSurface(mount);
        return {
          ...real,
          preflight: (prepared, signal) => {
            overwriteNoteFile(conflictFixture.notePath, externalNoteText);
            return real.preflight(prepared, signal);
          },
        };
      },
    });
    const refused = await runChapterApplyInProcess(
      conflictCli,
      conflictFixture.wiki,
      conflictFixture.draftPath,
    );
    expect(refused.exitCode).toBe(3);
    expect(refused.envelope.result.causeCode).toBe("DOMAIN_WIKI_WRITE_REFUSED");
    expect(refused.envelope.result.transactionState).toBe("unchanged");
    expect(readFileSync(conflictFixture.notePath, "utf8")).toBe(
      externalNoteText,
    );
    const rawConflict = readRawPendingAndEntries(
      storePathIn(conflictFixture.stateHome),
    );
    expect(rawConflict.blockEntries).toEqual([]);
    expect(rawConflict.pendingRows).toEqual([]);
    expect(await unfinishedCountIn(conflictFixture.stateHome)).toBe(0);

    const cleanFixture = await setupCleanFirstChapterWiki({
      includeStorySoFar: true,
    });
    const written = await runChapterApplyInProcess(
      cleanFixture.cli,
      cleanFixture.wiki,
      cleanFixture.draftPath,
    );
    expect(written.exitCode, written.envelope.message).toBe(0);
    expect(written.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
  });
});

describe("spec O check 7: concurrent apply", () => {
  test(
    "serializes same-wiki apply with DOMAIN_WIKI_WRITE_HELD while allowing another wiki concurrently",
    async () => {
      const wikiA = await setupCleanFirstChapterWiki({
        includeStorySoFar: true,
      });
      const wikiB = await createSecondWikiInStateHome(wikiA.stateHome);
      const pausedA = await startPausedChapterApply(
        wikiA.stateHome,
        wikiA.wiki,
        wikiA.draftPath,
      );
      try {
        const heldA = runChapterApplyProcess(
          wikiA.stateHome,
          chapterApplyArgs(wikiA.wiki, wikiA.draftPath),
        );
        expect(heldA.exitCode).toBe(3);
        expect(heldA.result["causeCode"]).toBe("DOMAIN_WIKI_WRITE_HELD");
        expect(heldA.result["transactionState"]).toBe("unchanged");

        const concurrentB = runChapterApplyProcess(
          wikiA.stateHome,
          chapterApplyArgs(wikiB.wiki, wikiB.draftPath),
        );
        expect(
          concurrentB.exitCode,
          String(concurrentB.envelope["message"]),
        ).toBe(0);
        expect(concurrentB.result["causeCode"]).toBe("SUCCESS_COMPLETED");

        const firstA = await pausedA.release();
        expect(firstA.exitCode, firstA.message).toBe(0);
        expect(firstA.causeCode).toBe("SUCCESS_COMPLETED");
      } finally {
        await pausedA.stop();
      }

      const retryA = runChapterApplyProcess(
        wikiA.stateHome,
        chapterApplyArgs(wikiA.wiki, wikiA.draftPath),
      );
      expect(retryA.exitCode, retryA.stderr).toBe(0);
      expect(retryA.result["causeCode"]).toBe("SUCCESS_COMPLETED");
      expect(retryA.result["causeCode"]).not.toBe(
        "DOMAIN_WIKI_WRITE_UNRESOLVED",
      );
      expect(await unfinishedCountIn(wikiA.stateHome)).toBe(0);
    },
    testTimeoutForCommands(6),
  );
});

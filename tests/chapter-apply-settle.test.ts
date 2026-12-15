import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { chmodSync, readFileSync, realpathSync } from "node:fs";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import type { NoteSurface } from "agent-wiki-core/notes";
import {
  createChapterApplyCli,
  overwriteNoteFile,
  runChapterApplyInProcess,
  setupCleanFirstChapterWiki,
} from "./support/chapter-apply.ts";
import {
  chapterApplyArgs,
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
  newStateHome,
  pushArguments,
  readSqlReceipts,
  runFixtureInProcess,
  runFixtureProcess,
  storePathIn,
  unfinishedCountIn,
} from "./support/ingestion-wiki.ts";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import { readObject } from "./support/json.ts";
import { runBunEvalAsync, testTimeoutForCommands } from "./support/wiki.ts";

describe("spec O check 7: wiki scope", () => {
  test(
    "records only wiki root in scope, does not hold on item-store lock, and handles SQLITE_BUSY cleanly",
    async () => {
      const fixture = await setupCleanFirstChapterWiki({
        includeStandingFacts: true,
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
          expect(pushWhileHolding).toMatchObject({
            kind: "envelope",
            exitCode: 0,
          });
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
        includeStandingFacts: true,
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
        expect(busyRun.exitCode, busyRun.envelope.message).toBe(3);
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
    "settles before-note-write and after-note-write crashes for --draft, and state report opens no store file",
    async () => {
      const draftCrashPoints = ["before-temp-file", "after-rename"] as const;
      for (const crashPoint of draftCrashPoints) {
        const fixture = await setupCleanFirstChapterWiki({
          includeStandingFacts: true,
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
          expect(
            summaryPositiveControl.exitCode,
            `${summaryPositiveControl.stderr}${summaryPositiveControl.stdout}`,
          ).not.toBe(0);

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
            "Next step: run the same chapter apply command again with the same draft, or rerun chapter apply --wiki <root> --record <id> --repair.",
          );

          chmodSync(storePath, 0o600);
          const rawBeforeRerun = readRawPendingAndEntries(storePath);
          expect(rawBeforeRerun.pendingRows).toHaveLength(1);
          expect(rawBeforeRerun.blockEntries).toEqual([]);

          const rerun = await runChapterApplyInProcess(
            fixture.cli,
            fixture.wiki,
            fixture.draftPath,
          );
          expect(rerun.exitCode, rerun.envelope.message).toBe(0);
          expect(rerun.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
          expect(rerun.envelope.result.superseded).toContain(crashedOpId);
          const rerunData = readObject(
            rerun.envelope.result.data,
            "chapter apply rerun data",
            (record) => record,
          );
          expect(rerunData["status"]).toBe(
            crashPoint === "after-rename" ? "unchanged" : "written",
          );
          expect(await unfinishedCountIn(fixture.stateHome)).toBe(0);
          const rawStore = readRawPendingAndEntries(storePath);
          expect(rawStore.pendingRows).toEqual([]);
          expect(rawStore.blockEntries.length).toBeGreaterThanOrEqual(2);
          expect(await familyCheckCount(fixture.cli, fixture.wiki)).toBe(0);
        } finally {
          chmodSync(storePath, 0o600);
        }
      }
    },
    testTimeoutForCommands(6),
  );

  test(
    "classifies generated command identities across all four state report categories via real state report CLI",
    async () => {
      const stateHome = newStateHome();
      const script = [
        'import { fixtureWiki } from "./tests/fixtures/consumer.ts";',
        'const stateHome = process.env["TEST_STATE_HOME"] ?? "";',
        'const suffix = process.env["TEST_SUFFIX"] ?? "";',
        'const resourceKind = process.env["TEST_RESOURCE_KIND"] ?? "";',
        'const resourcePath = process.env["TEST_RESOURCE_PATH"] ?? "";',
        'const prefixes = ["alpha-wiki", "beta", "my.tool", "fixture-wiki"];',
        "const unfinished = prefixes.map((prefix, index) => ({",
        '  operationId: "op-" + String(index),',
        "  commandIdentity: prefix + suffix,",
        "  effects: [],",
        '  startedAt: "2026-05-15T12:00:00.000Z",',
        "}));",
        "const cli = fixtureWiki({",
        "  environment: { XDG_STATE_HOME: stateHome },",
        "  ingestion: true,",
        "  stateHandle: (real) => ({",
        "    ...real,",
        "    report: () => ({ ok: true, unfinished }),",
        "    history: async (operationId) => ({",
        "      ok: true,",
        "      history: {",
        "        operationId,",
        '        commandIdentity: unfinished.find((entry) => entry.operationId === operationId)?.commandIdentity ?? "",',
        '        status: "started",',
        "        scope: { resources: [{ resource: resourceKind, path: resourcePath }] },",
        "        effects: [],",
        "        events: [],",
        "      },",
        "    }),",
        "  }),",
        "});",
        'process.exitCode = await cli.process(["state", "report"]);',
      ].join("\n");
      const cases = [
        {
          suffix: ".ingestion-batch.push",
          resourceKind: "item-store",
          resourcePath: "fixture-state/store.sqlite",
          expectedTarget: "store fixture-state/store.sqlite",
          expectedNextStep:
            "Next step: push the same batch again to heal each unfinished push.",
        },
        {
          suffix: ".chapter.apply",
          resourceKind: "wiki",
          resourcePath: "fixture-wiki",
          expectedTarget: "wiki fixture-wiki",
          expectedNextStep:
            "Next step: run the same chapter apply command again with the same draft, or rerun chapter apply --wiki <root> --record <id> --repair.",
        },
        {
          suffix: ".note.create",
          resourceKind: "note",
          resourcePath: "fixture-wiki/n.md",
          expectedTarget: "note fixture-wiki/n.md",
          expectedNextStep:
            "Next step: check each listed note on disk by hand;",
        },
        {
          suffix: ".note.file",
          resourceKind: "note",
          resourcePath: "fixture-wiki/n.md",
          expectedTarget: "note fixture-wiki/n.md",
          expectedNextStep:
            "Next step: check each listed note on disk by hand;",
        },
        {
          suffix: ".chapter.apply.extra",
          resourceKind: "wiki",
          resourcePath: "fixture-wiki",
          expectedTarget: "wiki fixture-wiki",
          expectedNextStep:
            "Next step: inspect each listed resource by hand before retrying.",
        },
      ] as const;
      for (const item of cases) {
        const ran = await runBunEvalAsync(script, {
          extraEnv: {
            TEST_STATE_HOME: stateHome,
            TEST_SUFFIX: item.suffix,
            TEST_RESOURCE_KIND: item.resourceKind,
            TEST_RESOURCE_PATH: item.resourcePath,
          },
        });
        expect(ran, ran.stderr).toMatchObject({ kind: "exited", exitCode: 0 });
        expect(ran.stderr).toBe("");
        const lines = ran.stdout.split(/\r?\n/);
        for (const opId of ["op-0", "op-1", "op-2", "op-3"]) {
          expect(lines).toContain(`  ${opId}: ${item.expectedTarget}`);
        }
        const nextSteps = lines.filter((line) => line.startsWith("Next step:"));
        expect(nextSteps).toHaveLength(1);
        expect(nextSteps[0]).toContain(item.expectedNextStep);
      }
    },
    testTimeoutForCommands(6),
  );
});

describe("spec O check 7: preflight conflict", () => {
  test("refuses when note changes between read and preflight, and writes cleanly when untouched", async () => {
    const conflictFixture = await setupCleanFirstChapterWiki({
      includeStandingFacts: true,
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
    expect(refused.exitCode, refused.envelope.message).toBe(3);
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
      includeStandingFacts: true,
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
        includeStandingFacts: true,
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
        expect(heldA.exitCode, `${heldA.stderr}${heldA.stdout}`).toBe(3);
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
      expect(retryA.exitCode, `${retryA.stderr}${retryA.stdout}`).toBe(0);
      expect(retryA.result["causeCode"]).toBe("SUCCESS_COMPLETED");
      expect(retryA.result["causeCode"]).not.toBe(
        "DOMAIN_WIKI_WRITE_UNRESOLVED",
      );
      expect(await unfinishedCountIn(wikiA.stateHome)).toBe(0);
    },
    testTimeoutForCommands(6),
  );
});

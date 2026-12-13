import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import { blockLinesWithMarkers } from "../src/block-marker/rules.ts";
import { commitBlockEntries } from "../src/shared/item-store/blocks.ts";
import {
  createChapterApplyCli,
  overwriteNoteFile,
} from "./support/chapter-apply.ts";
import {
  readRawReopenRows,
  runChapterReopenInProcess,
  setupApprovedChapterForReopen,
  writeReasonFile,
} from "./support/chapter-reopen.ts";
import {
  runFixtureCliProcess,
  startPausedFixtureProcess,
} from "./support/fixture-process.ts";
import { firstStoreId, storeSelectionIn } from "./support/ingestion-wiki.ts";
import { fictionalPhone } from "./support/ingestion.ts";
import { parseJsonRecord, readObject } from "./support/json.ts";
import { expectNoLeak, expectPlainCovers } from "./support/output-checks.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

function reopenProcessEnv(
  stateHome: string,
  extra: Readonly<Record<string, string>> = {},
): Readonly<Record<string, string>> {
  return {
    XDG_STATE_HOME: stateHome,
    FIXTURE_WIKI_INGESTION: "on",
    FIXTURE_WIKI_RELATIONSHIP: "on",
    FIXTURE_WIKI_TIME_ZONE: "Europe/Lisbon",
    ...extra,
  };
}

describe("spec W AC 2 & AC 8: real-process plain, preflight ordering, crash state report, pending settle, and contention", () => {
  test(
    "real-process plain output covers JSON data and leaks zero rejected secret bytes",
    async () => {
      const fixture = await setupApprovedChapterForReopen();
      const reasonPath = writeReasonFile(
        fixture.wiki,
        "Plain output verification reason.\n",
        "plain-reason.txt",
      );
      const env = reopenProcessEnv(fixture.stateHome);
      const plainRun = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv: [
          "chapter",
          "reopen",
          "--wiki",
          fixture.wiki,
          "--record",
          "person_ada",
          "--reference",
          fixture.chapterKey,
          "--because-file",
          reasonPath,
        ],
        env,
      });
      if (plainRun.kind !== "exited") {
        throw new Error(`Expected exited process, got ${plainRun.kind}`);
      }
      expect(plainRun.exitCode, plainRun.stderr).toBe(0);
      expectPlainCovers(
        {
          status: "opened",
          record: "person_ada",
          chapterKey: fixture.chapterKey,
          reason: "Plain output verification reason.",
          proposedLines: [],
        },
        plainRun.stdout,
        { context: "chapter reopen --because-file plain" },
      );

      const secretSentinel = "SECRET_PHONE_LEAK_7741";
      const badPath = join(fixture.wiki, "bad-plain.txt");
      writeFileSync(badPath, `Call ${fictionalPhone} ${secretSentinel}`);
      const badRun = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv: [
          "chapter",
          "reopen",
          "--wiki",
          fixture.wiki,
          "--record",
          "person_ada",
          "--reference",
          fixture.chapterKey,
          "--because-file",
          badPath,
        ],
        env,
      });
      if (badRun.kind !== "exited") {
        throw new Error(`Expected exited process, got ${badRun.kind}`);
      }
      expect(badRun.exitCode, badRun.stderr).toBe(3);
      expectNoLeak(`${badRun.stdout}${badRun.stderr}`, [
        secretSentinel,
        fictionalPhone,
      ]);
    },
    testTimeoutForCommands(3),
  );

  test("--from-edit runs preflight before recordProposedReopenLines and settles pending_publications on retry keeping proposed_lines", async () => {
    const fixture = await setupApprovedChapterForReopen();
    const addedLine = "Owner edit kept across crash.";
    const tampered = fixture.cleanNoteText.replace(
      "\n\n^c-",
      `\n> ${addedLine}\n\n^c-`,
    );
    overwriteNoteFile(fixture.notePath, tampered);

    const refusingPreflightCli = createChapterApplyCli({
      stateHome: fixture.stateHome,
      noteSurface: (mount) => {
        const real = obsidianNoteSurface(mount);
        return {
          ...real,
          preflight: () =>
            Promise.resolve({
              kind: "refused",
              fault: {
                kind: "unavailable",
                repair: "Simulated preflight refusal.",
              },
            }),
        };
      },
    });
    const preflightRefused = await runChapterReopenInProcess(
      refusingPreflightCli,
      [
        "--wiki",
        fixture.wiki,
        "--record",
        "person_ada",
        "--reference",
        fixture.chapterKey,
        "--from-edit",
      ],
    );
    expect(preflightRefused.exitCode, preflightRefused.envelope.message).toBe(
      3,
    );
    expect(preflightRefused.envelope.result.transactionState).toBe("unchanged");
    expect(readRawReopenRows(fixture.storePath)).toEqual([]);

    const cli = createChapterApplyCli({ stateHome: fixture.stateHome });
    const proposed = await runChapterReopenInProcess(cli, [
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      fixture.chapterKey,
      "--from-edit",
    ]);
    expect(proposed.exitCode, proposed.envelope.message).toBe(0);
    expect(
      Buffer.compare(readFileSync(fixture.notePath), fixture.cleanNoteBytes),
    ).toBe(0);

    const dbSeedPending = new Database(fixture.storePath, {
      create: false,
      readwrite: true,
    });
    try {
      dbSeedPending
        .query(
          "INSERT INTO pending_publications (record_id, section, intent_key, command_identity, operation_id, base_blocks, target_blocks, step_state) VALUES ('person_ada', 'Relationship', 'intent_settle_test', 'fixture-wiki.chapter.reopen', 'op_settle_prev', '[]', '[]', NULL)",
        )
        .run();
    } finally {
      dbSeedPending.close();
    }

    const settled = await runChapterReopenInProcess(cli, [
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      fixture.chapterKey,
      "--from-edit",
    ]);
    expect(settled.exitCode, settled.envelope.message).toBe(0);
    const dbCheck = new Database(fixture.storePath, { readonly: true });
    try {
      const pendingCount =
        dbCheck
          .query<{ c: number }, []>(
            "SELECT COUNT(*) AS c FROM pending_publications",
          )
          .get()?.c ?? -1;
      expect(pendingCount).toBe(0);
    } finally {
      dbCheck.close();
    }
    expect(readRawReopenRows(fixture.storePath)[0]?.proposed_lines).toContain(
      addedLine,
    );
  });

  test(
    "SIGKILL crash leaves unfinished chapter-reopen listed in state report without opening the store",
    async () => {
      const fixture = await setupApprovedChapterForReopen();
      const tampered = fixture.cleanNoteText.replace(
        "\n\n^c-",
        "\n> Crashed edit line.\n\n^c-",
      );
      overwriteNoteFile(fixture.notePath, tampered);

      const crash = await runFixtureCliProcess({
        script: "crash-consumer-cli.ts",
        argv: [
          "chapter",
          "reopen",
          "--wiki",
          fixture.wiki,
          "--record",
          "person_ada",
          "--reference",
          fixture.chapterKey,
          "--from-edit",
        ],
        env: reopenProcessEnv(fixture.stateHome, {
          FIXTURE_CRASH_AT: "after-rename",
        }),
      });
      expect(crash).toMatchObject({ kind: "signalled", signalCode: "SIGKILL" });

      chmodSync(fixture.storePath, 0o000);
      try {
        const summary = await runFixtureCliProcess({
          script: "consumer-cli.ts",
          argv: ["item-store", "summary", "--wiki", fixture.wiki, "--json"],
          env: reopenProcessEnv(fixture.stateHome),
        });
        expect(summary.kind).toBe("exited");
        if (summary.kind === "exited") {
          expect(summary.exitCode, summary.stderr).not.toBe(0);
        }

        const report = await runFixtureCliProcess({
          script: "consumer-cli.ts",
          argv: ["state", "report", "--json"],
          env: reopenProcessEnv(fixture.stateHome),
        });
        if (report.kind !== "exited") {
          throw new Error(`Expected exited report, got ${report.kind}`);
        }
        expect(report.exitCode, report.stderr).toBe(0);
        const envelope = parseJsonRecord(report.stdout, "state report json");
        const data = readObject(
          readObject(envelope["result"], "result", (v) => v)["data"],
          "data",
          (v) => v,
        );
        expect(data["unfinished"]).toEqual([
          expect.objectContaining({
            commandIdentity: "fixture-wiki.chapter.reopen",
            store: null,
            resource: {
              kind: "wiki",
              path: realpathSync.native(fixture.wiki),
            },
          }),
        ]);

        const plain = await runFixtureCliProcess({
          script: "consumer-cli.ts",
          argv: ["state", "report"],
          env: reopenProcessEnv(fixture.stateHome),
        });
        expect(plain.kind).toBe("exited");
        if (plain.kind === "exited") {
          expect(plain.exitCode, plain.stderr).toBe(0);
          expect(plain.stdout).toContain(
            "Next step: run the same command again.",
          );
        }
      } finally {
        chmodSync(fixture.storePath, 0o600);
      }
    },
    testTimeoutForCommands(4),
  );

  test(
    "concurrent chapter reopen refuses contender with DOMAIN_WIKI_WRITE_HELD and completes released holder",
    async () => {
      const fixture = await setupApprovedChapterForReopen();
      const reasonPath = writeReasonFile(
        fixture.wiki,
        "Concurrent reopen reason.",
        "concurrent.txt",
      );
      const paused = await startPausedFixtureProcess({
        script: "crash-consumer-cli.ts",
        argv: [
          "chapter",
          "reopen",
          "--wiki",
          fixture.wiki,
          "--record",
          "person_ada",
          "--reference",
          fixture.chapterKey,
          "--because-file",
          reasonPath,
          "--json",
        ],
        env: reopenProcessEnv(fixture.stateHome, {
          FIXTURE_PAUSE_AT: "in-transaction",
        }),
        barrier: "paused in transaction",
      });
      let released = false;
      try {
        const contender = await runFixtureCliProcess({
          script: "consumer-cli.ts",
          argv: [
            "chapter",
            "reopen",
            "--wiki",
            fixture.wiki,
            "--record",
            "person_ada",
            "--reference",
            fixture.chapterKey,
            "--because-file",
            reasonPath,
            "--json",
          ],
          env: reopenProcessEnv(fixture.stateHome),
        });
        expect(contender.kind).toBe("exited");
        if (contender.kind === "exited") {
          expect(contender.exitCode, contender.stderr).toBe(3);
          expect(contender.stdout).toContain("DOMAIN_WIKI_WRITE_HELD");
        }
        released = true;
        const holder = await paused.release();
        expect(holder.kind).toBe("exited");
        if (holder.kind === "exited") {
          expect(holder.exitCode, holder.stderr).toBe(0);
          expect(holder.stdout).toContain("SUCCESS_COMPLETED");
        }
      } finally {
        if (!released) await paused.stop();
      }
    },
    testTimeoutForCommands(4),
  );

  test("refuses opening a second chapter on the same record while one is open", async () => {
    const fixture = await setupApprovedChapterForReopen();
    const cli = createChapterApplyCli({ stateHome: fixture.stateHome });
    const reasonPath = writeReasonFile(
      fixture.wiki,
      "Opening first chapter.",
      "open-first.txt",
    );
    const opened = await runChapterReopenInProcess(cli, [
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      fixture.chapterKey,
      "--because-file",
      reasonPath,
    ]);
    expect(opened.exitCode, opened.envelope.message).toBe(0);

    const secondBlock =
      "> [!success]- 2025-10 October · Extra\n> Body.\n\n^c-2025-10";
    const realSeal = `v1:sha256:${createHash("sha256").update(secondBlock, "utf8").digest("hex")}`;
    const selection = storeSelectionIn(fixture.stateHome, firstStoreId);
    const blockEntry = commitBlockEntries(selection, {
      recordId: "person_ada",
      section: "Relationship",
      operationId: "op_second_chapter",
      route: "chapter apply",
      writtenAt: "2025-11-01T10:00:00.000Z",
      resolveLeftNoteKeys: () => [],
      puts: [
        {
          blockKey: "2025-10 October",
          seal: realSeal,
          fields: "approved 2025-11-01",
          adapterKey: "^c-2025-10",
          plainText: "### 2025-10 October · Extra\n\nBody.",
        },
      ],
    });
    expect(blockEntry.kind).toBe("ok");

    const markedSecondBlock = blockLinesWithMarkers(
      "2025-10 October",
      secondBlock.split("\n"),
    ).join("\n");
    const insertAt = fixture.cleanNoteText.indexOf("## My notes");
    const noteWithSecond =
      insertAt >= 0
        ? `${fixture.cleanNoteText.slice(0, insertAt)}\n${markedSecondBlock}\n\n${fixture.cleanNoteText.slice(insertAt)}`
        : `${fixture.cleanNoteText}\n${markedSecondBlock}\n`;
    overwriteNoteFile(fixture.notePath, noteWithSecond);

    const secondOpen = await runChapterReopenInProcess(cli, [
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      "2025-10",
      "--because-file",
      reasonPath,
    ]);
    expect(secondOpen.exitCode, secondOpen.envelope.message).toBe(3);
    expect(secondOpen.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(secondOpen.envelope.message).toContain(fixture.chapterKey);
  });
});

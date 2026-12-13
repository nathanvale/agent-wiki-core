import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import { blockLinesWithMarkers } from "../src/block-marker/rules.ts";
import { commitBlockEntries } from "../src/shared/item-store/blocks.ts";
import {
  createChapterApplyCli,
  overwriteNoteFile,
} from "./support/chapter-apply.ts";
import {
  assertUnfinishedReopenInStateReport,
  parseEnvelopeData,
  readPendingPublicationsCount,
  readRawReopenRows,
  reopenProcessEnv,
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
import { expectNoLeak, expectPlainCovers } from "./support/output-checks.ts";
import {
  commandTimeoutMilliseconds,
  testTimeoutForCommands,
} from "./support/wiki.ts";

describe("spec W AC 2 & AC 8: real-process plain, preflight ordering, crash state report, pending settle, and contention", () => {
  test(
    "real-process plain output covers parsed --json data including retained proposedLines and leaks zero rejected secret bytes",
    async () => {
      const proposedLine = "Retained plain proposal line.";
      const primeProposedFixture = async () => {
        const fixture = await setupApprovedChapterForReopen();
        const tampered = fixture.cleanNoteText.replace(
          "\n\n^c-",
          `\n> ${proposedLine}\n\n^c-`,
        );
        overwriteNoteFile(fixture.notePath, tampered);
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
        return fixture;
      };

      const plainFixture = await primeProposedFixture();
      const jsonFixture = await primeProposedFixture();
      const reasonText = "Plain output verification reason.\n";
      const plainReasonPath = writeReasonFile(
        plainFixture.wiki,
        reasonText,
        "plain-reason.txt",
      );
      const jsonReasonPath = writeReasonFile(
        jsonFixture.wiki,
        reasonText,
        "json-reason.txt",
      );

      const plainRun = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv: [
          "chapter",
          "reopen",
          "--wiki",
          plainFixture.wiki,
          "--record",
          "person_ada",
          "--reference",
          plainFixture.chapterKey,
          "--because-file",
          plainReasonPath,
        ],
        env: reopenProcessEnv(plainFixture.stateHome),
        timeoutMilliseconds: commandTimeoutMilliseconds,
      });
      if (plainRun.kind !== "exited") {
        throw new Error(`Expected exited plain process, got ${plainRun.kind}`);
      }
      expect(plainRun.exitCode, plainRun.stderr).toBe(0);
      expect(plainRun.stderr).toBe("");

      const jsonRun = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv: [
          "chapter",
          "reopen",
          "--wiki",
          jsonFixture.wiki,
          "--record",
          "person_ada",
          "--reference",
          jsonFixture.chapterKey,
          "--because-file",
          jsonReasonPath,
          "--json",
        ],
        env: reopenProcessEnv(jsonFixture.stateHome),
        timeoutMilliseconds: commandTimeoutMilliseconds,
      });
      if (jsonRun.kind !== "exited") {
        throw new Error(`Expected exited json process, got ${jsonRun.kind}`);
      }
      expect(jsonRun.exitCode, jsonRun.stderr).toBe(0);

      const jsonData = parseEnvelopeData(
        jsonRun.stdout,
        "chapter reopen --because-file --json",
      );
      expect(jsonData["proposedLines"]).toEqual([proposedLine]);
      expect(plainRun.stdout).toContain(proposedLine);
      expectPlainCovers(jsonData, plainRun.stdout, {
        context: "chapter reopen --because-file plain",
      });

      const secretSentinel = "SECRET_PHONE_LEAK_7741";
      const badPath = join(plainFixture.wiki, "bad-plain.txt");
      writeFileSync(badPath, `Call ${fictionalPhone} ${secretSentinel}`);
      const badRun = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv: [
          "chapter",
          "reopen",
          "--wiki",
          plainFixture.wiki,
          "--record",
          "person_ada",
          "--reference",
          plainFixture.chapterKey,
          "--because-file",
          badPath,
        ],
        env: reopenProcessEnv(plainFixture.stateHome),
        timeoutMilliseconds: commandTimeoutMilliseconds,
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
    testTimeoutForCommands(4),
  );

  test("--from-edit runs preflight before recordProposedReopenLines so preflight refusal leaves reopen_requests empty", async () => {
    const fixture = await setupApprovedChapterForReopen();
    const addedLine = "Owner edit gated on preflight.";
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
    expect(readRawReopenRows(fixture.storePath)[0]?.proposed_lines).toBe(
      addedLine,
    );
  });

  test(
    "SIGKILL at after-rename lists unfinished chapter-reopen in state report without opening the store and exact rerun replies unchanged settling pending_publications with proposed_lines intact",
    async () => {
      const fixture = await setupApprovedChapterForReopen();
      const crashedLine = "Crashed edit line.";
      const tampered = fixture.cleanNoteText.replace(
        "\n\n^c-",
        `\n> ${crashedLine}\n\n^c-`,
      );
      overwriteNoteFile(fixture.notePath, tampered);

      const reopenArgv = [
        "chapter",
        "reopen",
        "--wiki",
        fixture.wiki,
        "--record",
        "person_ada",
        "--reference",
        fixture.chapterKey,
        "--from-edit",
      ];
      const crash = await runFixtureCliProcess({
        script: "crash-consumer-cli.ts",
        argv: reopenArgv,
        env: reopenProcessEnv(fixture.stateHome, {
          FIXTURE_CRASH_AT: "after-rename",
        }),
        timeoutMilliseconds: commandTimeoutMilliseconds,
      });
      expect(crash).toMatchObject({ kind: "signalled", signalCode: "SIGKILL" });
      expect(readPendingPublicationsCount(fixture.storePath)).toBe(1);
      expect(readRawReopenRows(fixture.storePath)[0]?.proposed_lines).toBe(
        crashedLine,
      );

      await assertUnfinishedReopenInStateReport(fixture, {
        includePlainAndSummaryChecks: true,
      });

      const rerun = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv: [...reopenArgv, "--json"],
        env: reopenProcessEnv(fixture.stateHome),
        timeoutMilliseconds: commandTimeoutMilliseconds,
      });
      if (rerun.kind !== "exited") {
        throw new Error(`Expected exited rerun, got ${rerun.kind}`);
      }
      expect(rerun.exitCode, rerun.stderr).toBe(0);
      const rerunData = parseEnvelopeData(rerun.stdout, "after-rename rerun");
      expect(rerunData["status"]).toBe("unchanged");
      expect(readRawReopenRows(fixture.storePath)[0]?.proposed_lines).toBe(
        crashedLine,
      );
      expect(readPendingPublicationsCount(fixture.storePath)).toBe(0);
      expect(
        Buffer.compare(readFileSync(fixture.notePath), fixture.cleanNoteBytes),
      ).toBe(0);
    },
    testTimeoutForCommands(6),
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
        timeoutMilliseconds: testTimeoutForCommands(2),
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
          timeoutMilliseconds: commandTimeoutMilliseconds,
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
    testTimeoutForCommands(5),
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

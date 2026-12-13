import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fixtureWiki } from "./fixtures/consumer.ts";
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
import { runFixtureCliProcess } from "./support/fixture-process.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import {
  commandTimeoutMilliseconds,
  testTimeoutForCommands,
} from "./support/wiki.ts";

async function runReopenJsonRetry(
  stateHome: string,
  argv: readonly string[],
  label: string,
): Promise<Record<string, unknown>> {
  const retry = await runFixtureCliProcess({
    script: "consumer-cli.ts",
    argv: [...argv, "--json"],
    env: reopenProcessEnv(stateHome),
    timeoutMilliseconds: commandTimeoutMilliseconds,
  });
  if (retry.kind !== "exited") {
    throw new Error(`Expected exited ${label}, got ${retry.kind}`);
  }
  expect(retry.exitCode, retry.stderr).toBe(0);
  return parseEnvelopeData(retry.stdout, label);
}

describe("spec W AC 2 & AC 8: SIGKILL crash-and-retry convergence across all chapter reopen modes", () => {
  test(
    "--from-edit SIGKILL between recordProposedReopenLines and note restore converges on retry without duplicating proposed_lines",
    async () => {
      const fixture = await setupApprovedChapterForReopen();
      const addedLine = "Pre-publish crash line.";
      const tampered = fixture.cleanNoteText.replace(
        "\n\n^c-",
        `\n> ${addedLine}\n\n^c-`,
      );
      overwriteNoteFile(fixture.notePath, tampered);

      const argv = [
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
        argv,
        env: reopenProcessEnv(fixture.stateHome, {
          FIXTURE_CRASH_AT: "before-temp-file",
        }),
        timeoutMilliseconds: commandTimeoutMilliseconds,
      });
      expect(crash).toMatchObject({ kind: "signalled", signalCode: "SIGKILL" });
      expect(readRawReopenRows(fixture.storePath)).toHaveLength(1);
      expect(readRawReopenRows(fixture.storePath)[0]?.proposed_lines).toBe(
        addedLine,
      );
      expect(readPendingPublicationsCount(fixture.storePath)).toBe(1);
      expect(
        Buffer.compare(readFileSync(fixture.notePath), fixture.cleanNoteBytes),
      ).not.toBe(0);

      await assertUnfinishedReopenInStateReport(fixture);

      const retryData = await runReopenJsonRetry(
        fixture.stateHome,
        argv,
        "before-temp-file retry",
      );
      expect(retryData["status"]).toBe("proposed");
      expect(retryData["proposedLines"]).toEqual([addedLine]);
      expect(readRawReopenRows(fixture.storePath)).toHaveLength(1);
      expect(readRawReopenRows(fixture.storePath)[0]?.proposed_lines).toBe(
        addedLine,
      );
      expect(readPendingPublicationsCount(fixture.storePath)).toBe(0);
      expect(
        Buffer.compare(readFileSync(fixture.notePath), fixture.cleanNoteBytes),
      ).toBe(0);

      const secondRetry = await runReopenJsonRetry(
        fixture.stateHome,
        argv,
        "before-temp-file second retry",
      );
      expect(secondRetry["status"]).toBe("unchanged");
      expect(readRawReopenRows(fixture.storePath)[0]?.proposed_lines).toBe(
        addedLine,
      );
    },
    testTimeoutForCommands(6),
  );

  test(
    "--from-edit SIGKILL at saved-not-confirmed lists wiki root in state report and exact rerun replies unchanged keeping proposed_lines",
    async () => {
      const fixture = await setupApprovedChapterForReopen();
      const addedLine = "Saved before kernel confirm.";
      const tampered = fixture.cleanNoteText.replace(
        "\n\n^c-",
        `\n> ${addedLine}\n\n^c-`,
      );
      overwriteNoteFile(fixture.notePath, tampered);

      const argv = [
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
        argv,
        env: reopenProcessEnv(fixture.stateHome, {
          FIXTURE_CRASH_AT: "saved-not-confirmed",
        }),
        timeoutMilliseconds: commandTimeoutMilliseconds,
      });
      expect(crash).toMatchObject({ kind: "signalled", signalCode: "SIGKILL" });

      await assertUnfinishedReopenInStateReport(fixture);

      const retryData = await runReopenJsonRetry(
        fixture.stateHome,
        argv,
        "from-edit saved-not-confirmed retry",
      );
      expect(retryData["status"]).toBe("unchanged");
      expect(readRawReopenRows(fixture.storePath)).toHaveLength(1);
      expect(readRawReopenRows(fixture.storePath)[0]?.proposed_lines).toBe(
        addedLine,
      );
      expect(readPendingPublicationsCount(fixture.storePath)).toBe(0);
      expect(
        Buffer.compare(readFileSync(fixture.notePath), fixture.cleanNoteBytes),
      ).toBe(0);
    },
    testTimeoutForCommands(5),
  );

  test(
    "--because-file SIGKILL at saved-not-confirmed lists wiki root in state report and exact rerun replies unchanged with open request in SQLite",
    async () => {
      const fixture = await setupApprovedChapterForReopen();
      const reasonText = "Reason saved before kernel confirm.";
      const reasonPath = writeReasonFile(
        fixture.wiki,
        `${reasonText}\n`,
        "saved-not-confirmed-open.txt",
      );

      const argv = [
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
      ];
      const crash = await runFixtureCliProcess({
        script: "crash-consumer-cli.ts",
        argv,
        env: reopenProcessEnv(fixture.stateHome, {
          FIXTURE_CRASH_AT: "saved-not-confirmed",
        }),
        timeoutMilliseconds: commandTimeoutMilliseconds,
      });
      expect(crash).toMatchObject({ kind: "signalled", signalCode: "SIGKILL" });

      await assertUnfinishedReopenInStateReport(fixture);

      const retryData = await runReopenJsonRetry(
        fixture.stateHome,
        argv,
        "because-file saved-not-confirmed retry",
      );
      expect(retryData["status"]).toBe("unchanged");
      const rows = readRawReopenRows(fixture.storePath);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        record_id: "person_ada",
        chapter_key: fixture.chapterKey,
        state: "open",
        reason: reasonText,
      });
    },
    testTimeoutForCommands(5),
  );

  test(
    "--dismiss SIGKILL at saved-not-confirmed lists wiki root in state report and exact rerun replies unchanged with closed request in SQLite",
    async () => {
      const fixture = await setupApprovedChapterForReopen();
      const cli = createChapterApplyCli({ stateHome: fixture.stateHome });
      const reasonPath = writeReasonFile(
        fixture.wiki,
        "Open before dismiss crash.\n",
        "before-dismiss-crash.txt",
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

      const argv = [
        "chapter",
        "reopen",
        "--wiki",
        fixture.wiki,
        "--record",
        "person_ada",
        "--reference",
        fixture.chapterKey,
        "--dismiss",
      ];
      const crash = await runFixtureCliProcess({
        script: "crash-consumer-cli.ts",
        argv,
        env: reopenProcessEnv(fixture.stateHome, {
          FIXTURE_CRASH_AT: "saved-not-confirmed",
        }),
        timeoutMilliseconds: commandTimeoutMilliseconds,
      });
      expect(crash).toMatchObject({ kind: "signalled", signalCode: "SIGKILL" });

      await assertUnfinishedReopenInStateReport(fixture);

      const retryData = await runReopenJsonRetry(
        fixture.stateHome,
        argv,
        "dismiss saved-not-confirmed retry",
      );
      expect(retryData["status"]).toBe("unchanged");
      const rows = readRawReopenRows(fixture.storePath);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.state).toBe("closed");
      expect(rows[0]?.closed_at).not.toBeNull();
    },
    testTimeoutForCommands(5),
  );

  test(
    "refused --dismiss for another chapter does not supersede an interrupted --from-edit unresolved case",
    async () => {
      const fixture = await setupApprovedChapterForReopen();
      const crashedLine = "Crashed edit preserved past refused dismiss.";
      const tampered = fixture.cleanNoteText.replace(
        "\n\n^c-",
        `\n> ${crashedLine}\n\n^c-`,
      );
      overwriteNoteFile(fixture.notePath, tampered);

      const fromEditArgv = [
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
        argv: fromEditArgv,
        env: reopenProcessEnv(fixture.stateHome, {
          FIXTURE_CRASH_AT: "after-rename",
        }),
        timeoutMilliseconds: commandTimeoutMilliseconds,
      });
      expect(crash).toMatchObject({ kind: "signalled", signalCode: "SIGKILL" });

      const otherChapterKey =
        fixture.chapterKey === "2024-01" ? "2024-02" : "2024-01";
      const refusedDismiss = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv: [
          "chapter",
          "reopen",
          "--wiki",
          fixture.wiki,
          "--record",
          "person_ada",
          "--reference",
          otherChapterKey,
          "--dismiss",
          "--json",
        ],
        env: reopenProcessEnv(fixture.stateHome),
        timeoutMilliseconds: commandTimeoutMilliseconds,
      });
      if (refusedDismiss.kind !== "exited") {
        throw new Error(
          `Expected exited refused dismiss, got ${refusedDismiss.kind}`,
        );
      }
      expect(refusedDismiss.exitCode, refusedDismiss.stderr).toBe(3);
      expect(refusedDismiss.stdout).toContain("DOMAIN_PRECONDITION_UNMET");

      await assertUnfinishedReopenInStateReport(fixture);

      const retryData = await runReopenJsonRetry(
        fixture.stateHome,
        fromEditArgv,
        "from-edit settle after refused dismiss",
      );
      expect(retryData["status"]).toBe("unchanged");
      expect(readRawReopenRows(fixture.storePath)).toHaveLength(1);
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

  test("samples calendar clock inside the serialized transaction and preserves state-addon unavailable detail and repairAction", async () => {
    const fixture = await setupApprovedChapterForReopen();
    const reasonPath = writeReasonFile(
      fixture.wiki,
      "Clock sampled inside lock.",
      "clock-in-lock.txt",
    );
    let currentIso = "2026-05-02T10:00:00.000Z";
    const clockCli = fixtureWiki({
      environment: { XDG_STATE_HOME: fixture.stateHome },
      ingestion: true,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        clock: () => new Date(currentIso),
      },
      stateHandle: (state) => ({
        descriptor: state.descriptor,
        report: state.report,
        history: state.history,
        transaction: (context, declaration, work) => {
          currentIso = "2026-05-02T10:05:00.000Z";
          return state.transaction(context, declaration, work);
        },
      }),
    });
    const opened = await runChapterReopenInProcess(clockCli, [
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
    expect(readRawReopenRows(fixture.storePath)[0]?.opened_at).toBe(
      "2026-05-02T10:05:00.000Z",
    );

    const unavailableCli = createChapterApplyCli({
      stateHome: fixture.stateHome,
      stateHandle: (state) => ({
        descriptor: state.descriptor,
        report: state.report,
        history: state.history,
        transaction: async (context, declaration) => {
          const real = await state.transaction(context, declaration, () =>
            Promise.resolve(),
          );
          return {
            kind: "unavailable",
            reason: "supersede-filesystem-unsupported",
            detail: "os linux, mock filesystem unsupported",
            repairAction: "Move the state folder to a local disk.",
            proof: real.proof,
          };
        },
      }),
    });
    const refused = await runChapterReopenInProcess(unavailableCli, [
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      fixture.chapterKey,
      "--dismiss",
    ]);
    expect(refused.exitCode, refused.envelope.message).toBe(3);
    expect(refused.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_UNAVAILABLE",
    );
    expect(refused.envelope.message).toContain(
      "supersede-filesystem-unsupported",
    );
    expect(refused.envelope.message).toContain(
      "os linux, mock filesystem unsupported",
    );
    expect(refused.envelope.message).toContain(
      "Move the state folder to a local disk.",
    );
  });
});

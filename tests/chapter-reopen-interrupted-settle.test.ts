import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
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
});

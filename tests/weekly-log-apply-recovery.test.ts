import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { wikiStateFolders } from "agent-wiki-core/commands";
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import { stateHandleFor } from "./support/chapter-apply-settle.ts";
import { exitCodeOf } from "./support/fixture-process.ts";
import { readObject, readString } from "./support/json.ts";
import {
  cleanDraftRow,
  consumerCliPath,
  crashProcessEnv,
  createWeeklyLogApplyCli,
  readWeeklyLogProcessResult,
  seedWeeklyLogApplyWiki,
  spawnCrashProcess,
  writeWeeklyLogDraft,
} from "./support/weekly-log-apply.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const processTimeout = testTimeoutForCommands(8);

describe("spec P ticket 2 AC 7: idempotency and negative guards", () => {
  test("identical multi-row re-send replies unchanged with effect completed and 0 bytes changed", async () => {
    const { wiki, cli } = await seedWeeklyLogApplyWiki();
    const row1 = cleanDraftRow({
      id: "L1",
      what: "Walked together.",
      evidence: "chat:c1",
    });
    const row2 = cleanDraftRow({
      id: "L2",
      date: "2026-05-12",
      week: "2026-W20",
      what: "Shared lunch.",
      evidence: "chat:c2",
    });
    const draftPath = writeWeeklyLogDraft([row1, row2]);

    const first = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      draftPath,
    ]);
    expect(first.kind).toBe("envelope");
    const logPath = join(wiki, "weekly-log", "2026.tsv");
    const bytesAfterFirst = readFileSync(logPath);

    const second = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      draftPath,
    ]);
    expect(second.kind).toBe("envelope");
    if (second.kind !== "envelope") return;
    expect(second.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(second.envelope.result.effects.completed).toEqual([
      "weekly-log.append",
    ]);
    expect(second.envelope.result.data).toEqual({
      status: "unchanged",
      file: "weekly-log/2026.tsv",
    });
    expect(readFileSync(logPath).equals(bytesAfterFirst)).toBe(true);
  });

  test("negative guards: trailing hand-kept row, non-trailing match, swapped order, and partial mismatch do not reply unchanged", async () => {
    const { wiki, cli } = await seedWeeklyLogApplyWiki();
    const logDir = join(wiki, "weekly-log");
    mkdirSync(logDir, { recursive: true });
    const handKeptRow = cleanDraftRow({ id: "L1", what: "Hand kept row." });
    writeFileSync(
      join(logDir, "2026.tsv"),
      `${weeklyLogHeader}\n${handKeptRow}\n`,
      "utf8",
    );
    const handKeptResend = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      writeWeeklyLogDraft([handKeptRow]),
    ]);
    expect(handKeptResend.kind).toBe("envelope");
    if (handKeptResend.kind === "envelope") {
      expect(handKeptResend.envelope.result.causeCode).toBe(
        "DOMAIN_WIKI_WRITE_REFUSED",
      );
    }

    const row2 = cleanDraftRow({
      id: "L2",
      date: "2026-05-11",
      week: "2026-W20",
      what: "Sealed row two.",
      evidence: "chat:c1",
    });
    const row3 = cleanDraftRow({
      id: "L3",
      date: "2026-05-12",
      week: "2026-W20",
      what: "Sealed row three.",
      evidence: "chat:c2",
    });
    const writeRun = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      writeWeeklyLogDraft([row2, row3]),
    ]);
    expect(writeRun.kind).toBe("envelope");

    for (const badResend of [
      [row2],
      [row3, row2],
      [
        row2,
        cleanDraftRow({
          id: "L3",
          date: "2026-05-12",
          week: "2026-W20",
          what: "Different text.",
          evidence: "chat:c2",
        }),
      ],
    ]) {
      const outcome = await cli.inProcess([
        "weekly-log",
        "apply",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
        "--draft",
        writeWeeklyLogDraft(badResend),
      ]);
      expect(outcome.kind).toBe("envelope");
      if (outcome.kind === "envelope") {
        expect(outcome.envelope.result.causeCode).toBe(
          "DOMAIN_WIKI_WRITE_REFUSED",
        );
      }
    }
  });
});

describe("spec P ticket 2 AC 7: real-process crash recovery and stale temp sweep", () => {
  test(
    "before-rename SIGKILL leaves old file and real .tmp; retry writes cleanly with zero .tmp; also covers stale .tmp on unchanged, cross-year sweep, and symlink .tmp refusal",
    async () => {
      const { wiki, stateHome, cli } = await seedWeeklyLogApplyWiki();
      const logDir = join(wiki, "weekly-log");
      mkdirSync(logDir, { recursive: true });
      const logPath = join(logDir, "2026.tsv");
      const initialContent = `${weeklyLogHeader}\n${cleanDraftRow({ id: "L1", what: "Original row." })}\n`;
      writeFileSync(logPath, initialContent, "utf8");
      const oldBytes = readFileSync(logPath);

      const draftPath = writeWeeklyLogDraft([
        cleanDraftRow({
          id: "L2",
          date: "2026-05-12",
          week: "2026-W20",
          what: "Appended row.",
          evidence: "chat:c2",
        }),
      ]);
      const crash = await spawnCrashProcess({
        argv: [
          "weekly-log",
          "apply",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--draft",
          draftPath,
        ],
        env: crashProcessEnv(stateHome, { FIXTURE_CRASH_AT: "before-rename" }),
      });
      expect(crash).toMatchObject({ kind: "signalled", signalCode: "SIGKILL" });
      expect(readFileSync(logPath).equals(oldBytes)).toBe(true);
      expect(existsSync(join(logDir, ".2026.tsv.tmp"))).toBe(true);

      const retry = await spawnCrashProcess({
        cliPath: consumerCliPath,
        argv: [
          "weekly-log",
          "apply",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--draft",
          draftPath,
          "--json",
        ],
        env: crashProcessEnv(stateHome),
      });
      expect(retry).toMatchObject({ kind: "exited", exitCode: 0 });
      const retryEnv = readWeeklyLogProcessResult(retry);
      expect(retryEnv.causeCode).toBe("SUCCESS_COMPLETED");
      expect(
        readdirSync(logDir).filter((name) => name.endsWith(".tmp")),
      ).toEqual([]);

      writeFileSync(join(logDir, ".2026.tsv.tmp"), "stale temp\n", "utf8");
      const unchangedRetry = await cli.inProcess([
        "weekly-log",
        "apply",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
        "--draft",
        draftPath,
      ]);
      expect(unchangedRetry.kind).toBe("envelope");
      if (unchangedRetry.kind === "envelope") {
        expect(unchangedRetry.envelope.result.causeCode).toBe(
          "SUCCESS_COMPLETED",
        );
        expect(unchangedRetry.envelope.result.data).toEqual({
          status: "unchanged",
          file: "weekly-log/2026.tsv",
        });
      }
      expect(existsSync(join(logDir, ".2026.tsv.tmp"))).toBe(false);

      writeFileSync(
        join(logDir, ".2026.tsv.tmp"),
        "cross-year stale\n",
        "utf8",
      );
      const cli2027 = createWeeklyLogApplyCli({
        stateHome,
        clockIso: "2027-01-05T12:00:00Z",
      });
      const draft2027 = writeWeeklyLogDraft([
        cleanDraftRow({
          id: "L3",
          date: "2026-05-12",
          week: "2026-W20",
          what: "New year row.",
          evidence: "chat:c2",
        }),
      ]);
      const run2027 = await cli2027.inProcess([
        "weekly-log",
        "apply",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
        "--draft",
        draft2027,
      ]);
      expect(run2027.kind).toBe("envelope");
      if (run2027.kind === "envelope") {
        expect(run2027.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
      }
      expect(existsSync(join(logDir, ".2026.tsv.tmp"))).toBe(false);

      symlinkSync(logPath, join(logDir, ".2027.tsv.tmp"));
      const symlinkRun = await cli2027.inProcess([
        "weekly-log",
        "apply",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
        "--draft",
        draft2027,
      ]);
      expect(symlinkRun.kind).toBe("envelope");
      if (symlinkRun.kind === "envelope") {
        expect(symlinkRun.envelope.result.causeCode).toBe(
          "DOMAIN_WIKI_WRITE_UNAVAILABLE",
        );
      }
    },
    processTimeout,
  );

  test(
    "after-rename SIGKILL leaves unfinished case listed by state report without opening the store; retry supersedes and replies unchanged",
    async () => {
      const { wiki, stateHome } = await seedWeeklyLogApplyWiki();
      const draftPath = writeWeeklyLogDraft([cleanDraftRow()]);
      const crash = await spawnCrashProcess({
        argv: [
          "weekly-log",
          "apply",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--draft",
          draftPath,
        ],
        env: crashProcessEnv(stateHome, { FIXTURE_CRASH_AT: "after-rename" }),
      });
      expect(crash).toMatchObject({ kind: "signalled", signalCode: "SIGKILL" });

      const folders = wikiStateFolders("fixture-wiki", {
        XDG_STATE_HOME: stateHome,
      });
      const storeIdJson = readObject(
        JSON.parse(readFileSync(join(wiki, "item-store-id.json"), "utf8")),
        "item-store-id.json",
        (r, p) => ({ storeId: readString(r["storeId"], `${p}.storeId`) }),
      );
      const storePath = join(
        folders.itemStore,
        `${storeIdJson.storeId}.sqlite`,
      );
      chmodSync(storePath, 0o000);
      try {
        const summaryFail = await spawnCrashProcess({
          cliPath: consumerCliPath,
          argv: ["item-store", "summary", "--wiki", wiki, "--json"],
          env: crashProcessEnv(stateHome),
        });
        expect(
          exitCodeOf(summaryFail, "item-store summary on an unreadable store"),
          `${summaryFail.stderr}${summaryFail.stdout}`,
        ).not.toBe(0);

        const reportPlain = await spawnCrashProcess({
          cliPath: consumerCliPath,
          argv: ["state", "report"],
          env: crashProcessEnv(stateHome),
        });
        expect(reportPlain).toMatchObject({ kind: "exited", exitCode: 0 });
        expect(reportPlain.stdout).toContain(`wiki ${realpathSync(wiki)}`);
        expect(reportPlain.stdout).toContain(
          "Next step: run the same weekly-log apply command again with the same draft.",
        );
      } finally {
        chmodSync(storePath, 0o600);
      }

      const retry = await spawnCrashProcess({
        cliPath: consumerCliPath,
        argv: [
          "weekly-log",
          "apply",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--draft",
          draftPath,
          "--json",
        ],
        env: crashProcessEnv(stateHome),
      });
      expect(retry).toMatchObject({ kind: "exited", exitCode: 0 });
      const retryEnv = readWeeklyLogProcessResult(retry);
      expect(retryEnv.causeCode).toBe("SUCCESS_COMPLETED");
      expect(retryEnv.data).toEqual({
        status: "unchanged",
        file: "weekly-log/2026.tsv",
      });
      const afterReport = stateHandleFor(stateHome).report();
      expect(afterReport.ok ? afterReport.unfinished.length : -1).toBe(0);
    },
    processTimeout,
  );
});

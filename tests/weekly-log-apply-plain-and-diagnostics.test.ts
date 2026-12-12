import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  findLeakedCanaries,
  readInProcessDiagnostics,
} from "./support/note-write-diagnostics.ts";
import { expectNoLeak, expectPlainCovers } from "./support/output-checks.ts";
import {
  cleanDraftRow,
  consumerCliPath,
  crashProcessEnv,
  createWeeklyLogApplyCli,
  seedWeeklyLogApplyWiki,
  writeWeeklyLogDraft,
} from "./support/weekly-log-apply.ts";
import { spawnCliPlain, testTimeoutForCommands } from "./support/wiki.ts";

const realProcessTimeout = testTimeoutForCommands(6);
const secretCanary = "PRIVATE_CANARY_HARBOUR_NOTE_9871";

describe("spec P ticket 2: diagnostics and plain human output", () => {
  test("records operational diagnostics on written, unchanged, refused, and unconfirmed with zero canary leaks", async () => {
    const { wiki, stateHome, cli } = await seedWeeklyLogApplyWiki();
    const goodDraft = writeWeeklyLogDraft([
      cleanDraftRow({ what: `Walked with ${secretCanary}.` }),
    ]);

    const written = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      goodDraft,
    ]);
    expect(written.kind).toBe("envelope");
    if (written.kind !== "envelope") return;
    expect(written.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    const writtenDiag = readInProcessDiagnostics(
      written.envelope.diagnostics,
      stateHome,
    );
    expect(
      writtenDiag.records.some(
        (r) => r["event"] === "weekly-log.apply.completed",
      ),
    ).toBe(true);
    expect(findLeakedCanaries(writtenDiag.rawText, [secretCanary])).toEqual([]);

    const unchanged = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      goodDraft,
    ]);
    expect(unchanged.kind).toBe("envelope");
    if (unchanged.kind !== "envelope") return;
    const unchangedDiag = readInProcessDiagnostics(
      unchanged.envelope.diagnostics,
      stateHome,
    );
    expect(
      unchangedDiag.records.some(
        (r) => r["event"] === "weekly-log.apply.unchanged",
      ),
    ).toBe(true);
    expect(findLeakedCanaries(unchangedDiag.rawText, [secretCanary])).toEqual(
      [],
    );

    const badDraft = writeWeeklyLogDraft([
      cleanDraftRow({
        id: "L9",
        what: `Refused ${secretCanary}.`,
        evidence: "chat:missing",
      }),
    ]);
    const refused = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      badDraft,
    ]);
    expect(refused.kind).toBe("envelope");
    if (refused.kind !== "envelope") return;
    const refusedDiag = readInProcessDiagnostics(
      refused.envelope.diagnostics,
      stateHome,
    );
    expect(
      refusedDiag.records.some(
        (r) => r["event"] === "weekly-log.apply.refused",
      ),
    ).toBe(true);
    expect(findLeakedCanaries(refusedDiag.rawText, [secretCanary])).toEqual([]);

    const logPath = join(wiki, "weekly-log", "2026.tsv");
    const unconfirmedCli = createWeeklyLogApplyCli({
      stateHome,
      weeklyLogApplyFileSeam: {
        fsyncFile: () => {
          writeFileSync(
            logPath,
            `${readFileSync(logPath, "utf8")}${cleanDraftRow({ id: "L2", what: "Mid-write edit." })}\n`,
            "utf8",
          );
        },
      },
    });
    const unconfirmed = await unconfirmedCli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      writeWeeklyLogDraft([
        cleanDraftRow({
          id: "L2",
          date: "2026-05-12",
          week: "2026-W20",
          what: `Unconfirmed ${secretCanary}.`,
          evidence: "chat:c2",
        }),
      ]),
    ]);
    expect(unconfirmed.kind).toBe("envelope");
    if (unconfirmed.kind !== "envelope") return;
    const unconfirmedDiag = readInProcessDiagnostics(
      unconfirmed.envelope.diagnostics,
      stateHome,
    );
    expect(
      unconfirmedDiag.records.some(
        (r) => r["event"] === "weekly-log.apply.unconfirmed",
      ),
    ).toBe(true);
    expect(findLeakedCanaries(unconfirmedDiag.rawText, [secretCanary])).toEqual(
      [],
    );
  });

  test(
    "plain output via spawnCliPlain covers written, unchanged, and draft/seal refusals without leaking private row text",
    async () => {
      const { wiki, stateHome } = await seedWeeklyLogApplyWiki();
      const draftPath = writeWeeklyLogDraft([
        cleanDraftRow({
          id: "L1",
          what: `Private ${secretCanary}.`,
          evidence: "chat:c1",
        }),
        cleanDraftRow({
          id: "L2",
          date: "2026-05-12",
          week: "2026-W20",
          what: "Second row.",
          evidence: "chat:c2",
        }),
      ]);
      const env = crashProcessEnv(stateHome);

      const writtenPlain = spawnCliPlain(
        consumerCliPath,
        [
          "weekly-log",
          "apply",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--draft",
          draftPath,
        ],
        { timeoutMilliseconds: realProcessTimeout, extraEnv: env },
      );
      expect(writtenPlain.exitCode, writtenPlain.stderr).toBe(0);
      expect(writtenPlain.stderr).toBe("");
      const writtenBodyLines = writtenPlain.stdout
        .trimEnd()
        .split("\n")
        .slice(1)
        .filter((line) => !line.startsWith("Diagnostics: "))
        .join("\n");
      expectPlainCovers(
        {
          status: "written",
          file: "weekly-log/2026.tsv",
          rowIds: ["L1", "L2"],
        },
        writtenBodyLines,
        { omit: ["status"] },
      );
      expectNoLeak(writtenPlain.stdout + writtenPlain.stderr, [secretCanary]);

      const unchangedPlain = spawnCliPlain(
        consumerCliPath,
        [
          "weekly-log",
          "apply",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--draft",
          draftPath,
        ],
        { timeoutMilliseconds: realProcessTimeout, extraEnv: env },
      );
      expect(unchangedPlain.exitCode, unchangedPlain.stderr).toBe(0);
      expect(unchangedPlain.stdout).toContain(
        "No changes written (weekly-log/2026.tsv).",
      );
      expectNoLeak(unchangedPlain.stdout + unchangedPlain.stderr, [
        secretCanary,
      ]);

      const badDraft = writeWeeklyLogDraft([
        cleanDraftRow({
          id: "L9",
          what: `Bad ${secretCanary}.`,
          evidence: "chat:missing",
        }),
      ]);
      const draftRefusalPlain = spawnCliPlain(
        consumerCliPath,
        [
          "weekly-log",
          "apply",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--draft",
          badDraft,
        ],
        { timeoutMilliseconds: realProcessTimeout, extraEnv: env },
      );
      expect(draftRefusalPlain.exitCode, draftRefusalPlain.stderr).not.toBe(0);
      expect(draftRefusalPlain.stdout + draftRefusalPlain.stderr).toContain(
        "line 1 (draft-audit/row-id-gap)",
      );
      expectNoLeak(draftRefusalPlain.stdout + draftRefusalPlain.stderr, [
        secretCanary,
      ]);

      const logPath = join(wiki, "weekly-log", "2026.tsv");
      writeFileSync(
        logPath,
        readFileSync(logPath, "utf8").replace("Second row.", "Edited row."),
        "utf8",
      );
      const sealRefusalPlain = spawnCliPlain(
        consumerCliPath,
        [
          "weekly-log",
          "apply",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--draft",
          draftPath,
        ],
        { timeoutMilliseconds: realProcessTimeout, extraEnv: env },
      );
      expect(sealRefusalPlain.exitCode, sealRefusalPlain.stderr).not.toBe(0);
      expect(sealRefusalPlain.stdout + sealRefusalPlain.stderr).toContain(
        "weekly-log/2026.tsv:3 (seal/seal-broken)",
      );
    },
    realProcessTimeout,
  );
});

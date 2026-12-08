import { describe, expect, test } from "bun:test";
import {
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  weeklyLogFileLimitBytes,
  weeklyLogHeader,
} from "../src/relationship/weekly-log/rules.ts";
import { checkExpectedRootedFile } from "../src/shared/wiki-write-expected.ts";
import {
  WikiWriteRefusal,
  writeRootedBytes,
} from "../src/shared/wiki-write.ts";
import { stateHandleFor } from "./support/chapter-apply-settle.ts";
import { testFolder } from "./support/test-folder.ts";
import {
  cleanDraftRow,
  createWeeklyLogApplyCli,
  seedWeeklyLogApplyWiki,
  writeWeeklyLogDraft,
} from "./support/weekly-log-apply.ts";

function buildExactLimitBaseLog(
  nextRowSealedByteLength: number,
  targetTotalBytes: number,
): { readonly content: string; readonly nextIdNumber: number } {
  const headerBytes = Buffer.byteLength(`${weeklyLogHeader}\n`, "utf8");
  const budgetForExisting = targetTotalBytes - nextRowSealedByteLength;
  const lines: string[] = [weeklyLogHeader];
  let currentBytes = headerBytes;
  let idNumber = 1;
  while (currentBytes < budgetForExisting) {
    const remaining = budgetForExisting - currentBytes;
    const prefix = `L${String(idNumber)}\t2026-05-10\t2026-W19\tperson_ada\tinteraction\t`;
    const suffix = "\t-\tchat:c1\t-\t-\tnormal\t-\n";
    const overhead = Buffer.byteLength(prefix + suffix, "utf8");
    const maxWhat = Math.min(200, remaining - overhead);
    if (maxWhat < 1) break;
    const what =
      remaining - overhead <= 200
        ? "a".repeat(maxWhat)
        : "a".repeat(Math.min(200, remaining - overhead - overhead - 5));
    const line = `${prefix}${what}${suffix}`;
    lines.push(line.slice(0, -1));
    currentBytes += Buffer.byteLength(line, "utf8");
    idNumber += 1;
  }
  return { content: `${lines.join("\n")}\n`, nextIdNumber: idNumber };
}

describe("spec P ticket 2: two-stage target check unit tests", () => {
  test("checkExpectedRootedFile handles absent, matching bytes, same-length diff, +1 over-limit, -1, deleted, and security refusals", () => {
    const root = testFolder("target-check-unit-");
    const rel = "weekly-log/2026.tsv";
    const full = join(root, rel);

    expect(checkExpectedRootedFile(root, rel, { kind: "absent" })).toEqual({
      kind: "matches",
    });

    mkdirSync(join(root, "weekly-log"), { recursive: true });
    writeFileSync(full, "abcd", "utf8");
    expect(checkExpectedRootedFile(root, rel, { kind: "absent" })).toEqual({
      kind: "target-changed",
    });

    const expected = Buffer.from("abcd", "utf8");
    expect(
      checkExpectedRootedFile(root, rel, { kind: "bytes", bytes: expected }),
    ).toEqual({ kind: "matches" });

    writeFileSync(full, "abce", "utf8");
    expect(
      checkExpectedRootedFile(root, rel, { kind: "bytes", bytes: expected }),
    ).toEqual({ kind: "target-changed" });

    writeFileSync(full, "abcde", "utf8");
    expect(
      checkExpectedRootedFile(root, rel, { kind: "bytes", bytes: expected }),
    ).toEqual({ kind: "target-changed" });

    writeFileSync(full, "abc", "utf8");
    expect(
      checkExpectedRootedFile(root, rel, { kind: "bytes", bytes: expected }),
    ).toEqual({ kind: "target-changed" });

    unlinkSync(full);
    expect(
      checkExpectedRootedFile(root, rel, { kind: "bytes", bytes: expected }),
    ).toEqual({ kind: "target-changed" });

    writeFileSync(join(root, "other.txt"), "x", "utf8");
    symlinkSync(join(root, "other.txt"), full);
    const symOutcome = checkExpectedRootedFile(root, rel, {
      kind: "bytes",
      bytes: expected,
    });
    expect(symOutcome.kind).toBe("refused");
    if (symOutcome.kind === "refused") {
      expect(symOutcome.reason).toBe("symbolic-link");
    }

    unlinkSync(full);
    linkSync(join(root, "other.txt"), full);
    const hardOutcome = checkExpectedRootedFile(root, rel, {
      kind: "bytes",
      bytes: expected,
    });
    expect(hardOutcome.kind).toBe("refused");
    if (hardOutcome.kind === "refused") {
      expect(hardOutcome.reason).toBe("hard-link");
    }

    const parentStep = checkExpectedRootedFile(root, "../escape.tsv", {
      kind: "absent",
    });
    expect(parentStep.kind).toBe("refused");
    if (parentStep.kind === "refused") {
      expect(parentStep.reason).toBe("parent-step");
    }
  });

  test("writeRootedBytes refuses before mkdir on mismatch and unlinks .tmp without renaming on Stage 2 mismatch", () => {
    const root = testFolder("target-check-write-");
    const rel = "weekly-log/2026.tsv";
    const tmpRel = "weekly-log/.2026.tsv.tmp";

    let threwPreMkdir = false;
    try {
      writeRootedBytes(root, rel, Buffer.from("new", "utf8"), {
        tempRelativePath: tmpRel,
        createParents: true,
        expectedTarget: { kind: "bytes", bytes: Buffer.from("old", "utf8") },
      });
    } catch (error) {
      threwPreMkdir =
        error instanceof WikiWriteRefusal && error.reason === "target-changed";
    }
    expect(threwPreMkdir).toBe(true);
    expect(existsSync(join(root, "weekly-log"))).toBe(false);

    mkdirSync(join(root, "weekly-log"), { recursive: true });
    const full = join(root, rel);
    writeFileSync(full, "old", "utf8");
    let renameCalled = false;
    let threwStage2 = false;
    try {
      writeRootedBytes(root, rel, Buffer.from("new", "utf8"), {
        tempRelativePath: tmpRel,
        expectedTarget: { kind: "bytes", bytes: Buffer.from("old", "utf8") },
        fileSeam: {
          fsyncFile: () => {
            writeFileSync(full, "changed-mid-write", "utf8");
          },
          rename: () => {
            renameCalled = true;
          },
        },
      });
    } catch (error) {
      threwStage2 =
        error instanceof WikiWriteRefusal && error.reason === "target-changed";
    }
    expect(threwStage2).toBe(true);
    expect(renameCalled).toBe(false);
    expect(existsSync(join(root, tmpRel))).toBe(false);
    expect(readFileSync(full, "utf8")).toBe("changed-mid-write");
  });

  test("writeRootedBytes refuses Stage 2 when expectedTarget is absent and target appears mid-write", () => {
    const root = testFolder("target-check-absent-stage2-");
    const rel = "weekly-log/2027.tsv";
    const tmpRel = "weekly-log/.2027.tsv.tmp";
    const full = join(root, rel);
    let renameCalled = false;
    let threwStage2 = false;
    try {
      writeRootedBytes(root, rel, Buffer.from("new", "utf8"), {
        tempRelativePath: tmpRel,
        createParents: true,
        expectedTarget: { kind: "absent" },
        fileSeam: {
          fsyncFile: () => {
            writeFileSync(full, "created-mid-write", "utf8");
          },
          rename: (from, to) => {
            renameCalled = true;
            renameSync(from, to);
          },
        },
      });
    } catch (error) {
      threwStage2 =
        error instanceof WikiWriteRefusal && error.reason === "target-changed";
    }
    expect(threwStage2).toBe(true);
    expect(renameCalled).toBe(false);
    expect(existsSync(join(root, tmpRel))).toBe(false);
    expect(readFileSync(full, "utf8")).toBe("created-mid-write");
  });
});

describe("spec P ticket 2: Stage 1, Stage 2, and 4 MiB boundary through weekly-log apply", () => {
  test("Stage 1 target change refuses with DOMAIN_WIKI_WRITE_REFUSED and 0 unfinished cases, including previous-year mutation on rollover", async () => {
    const { wiki, stateHome } = await seedWeeklyLogApplyWiki();
    const logDir = join(wiki, "weekly-log");
    mkdirSync(logDir, { recursive: true });
    const log2026 = join(logDir, "2026.tsv");
    writeFileSync(
      log2026,
      `${weeklyLogHeader}\n${cleanDraftRow({ id: "L1", date: "2026-12-28", week: "2026-W53" })}\n`,
      "utf8",
    );

    const rolloverCli = createWeeklyLogApplyCli({
      stateHome,
      clockIso: "2027-01-05T12:00:00Z",
      stateHandle: (state) => ({
        descriptor: state.descriptor,
        report: state.report,
        history: state.history,
        transaction: (context, declaration, work) =>
          state.transaction(context, declaration, async (tx, published) => {
            writeFileSync(
              log2026,
              `${readFileSync(log2026, "utf8")}${cleanDraftRow({ id: "L99", date: "2026-12-29", week: "2026-W53" })}\n`,
              "utf8",
            );
            await work(tx, published);
          }),
      }),
    });
    const run = await rolloverCli.inProcess([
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
          date: "2026-12-30",
          week: "2026-W53",
          evidence: "chat:c2",
        }),
      ]),
    ]);
    expect(run.kind).toBe("envelope");
    if (run.kind === "envelope") {
      expect(run.envelope.result.causeCode).toBe("DOMAIN_WIKI_WRITE_REFUSED");
    }
    expect(existsSync(join(logDir, "2027.tsv"))).toBe(false);
    const report = stateHandleFor(stateHome).report();
    expect(report.ok ? report.unfinished.length : -1).toBe(0);
  });

  test("Stage 2 target change mid-write returns DOMAIN_WIKI_WRITE_UNCONFIRMED with transactionState unknown", async () => {
    const { wiki, stateHome } = await seedWeeklyLogApplyWiki();
    const logDir = join(wiki, "weekly-log");
    mkdirSync(logDir, { recursive: true });
    const logPath = join(logDir, "2026.tsv");
    writeFileSync(
      logPath,
      `${weeklyLogHeader}\n${cleanDraftRow({ id: "L1" })}\n`,
      "utf8",
    );

    const cli = createWeeklyLogApplyCli({
      stateHome,
      weeklyLogApplyFileSeam: {
        fsyncFile: () => {
          writeFileSync(
            logPath,
            `${readFileSync(logPath, "utf8")}${cleanDraftRow({ id: "L2", what: "Concurrent hand edit." })}\n`,
            "utf8",
          );
        },
      },
    });
    const run = await cli.inProcess([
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
          what: "Appended row.",
          evidence: "chat:c2",
        }),
      ]),
    ]);
    expect(run.kind).toBe("envelope");
    if (run.kind === "envelope") {
      expect(run.envelope.result.causeCode).toBe(
        "DOMAIN_WIKI_WRITE_UNCONFIRMED",
      );
      expect(run.envelope.result.transactionState).toBe("unknown");
    }
  });

  test("Stage 2 previous-year mutation during ISO-year rollover skips rename, unlinks tmp, leaves new year absent, and preserves prior-year edit", async () => {
    const { wiki, stateHome } = await seedWeeklyLogApplyWiki();
    const logDir = join(wiki, "weekly-log");
    mkdirSync(logDir, { recursive: true });
    const log2026 = join(logDir, "2026.tsv");
    writeFileSync(
      log2026,
      `${weeklyLogHeader}\n${cleanDraftRow({ id: "L1", date: "2026-12-28", week: "2026-W53" })}\n`,
      "utf8",
    );

    let renameCalled = false;
    const cli = createWeeklyLogApplyCli({
      stateHome,
      clockIso: "2027-01-05T12:00:00Z",
      weeklyLogApplyFileSeam: {
        fsyncFile: () => {
          writeFileSync(
            log2026,
            `${readFileSync(log2026, "utf8")}${cleanDraftRow({ id: "L99", date: "2026-12-29", week: "2026-W53", what: "Concurrent prior-year edit." })}\n`,
            "utf8",
          );
        },
        rename: (from, to) => {
          renameCalled = true;
          renameSync(from, to);
        },
      },
    });
    const run = await cli.inProcess([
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
          date: "2027-01-05",
          week: "2027-W01",
          evidence: "chat:c2",
        }),
      ]),
    ]);
    expect(run.kind).toBe("envelope");
    if (run.kind === "envelope") {
      expect(run.envelope.result.causeCode).toBe(
        "DOMAIN_WIKI_WRITE_UNCONFIRMED",
      );
      expect(run.envelope.result.transactionState).toBe("unknown");
      expect(run.envelope.message).toContain(
        "weekly-log/2026.tsv changed on disk before write",
      );
    }
    expect(renameCalled).toBe(false);
    expect(existsSync(join(logDir, ".2027.tsv.tmp"))).toBe(false);
    expect(existsSync(join(logDir, "2027.tsv"))).toBe(false);
    expect(readFileSync(log2026, "utf8")).toContain(
      "Concurrent prior-year edit.",
    );
  });

  test("4 MiB cap allows exact weeklyLogFileLimitBytes UTF-8 bytes and refuses +1 byte (ASCII and multibyte UTF-8) with zero disk change", async () => {
    const { wiki, cli } = await seedWeeklyLogApplyWiki();
    const logDir = join(wiki, "weekly-log");
    mkdirSync(logDir, { recursive: true });
    const logPath = join(logDir, "2026.tsv");

    const sealedSuffixLength = "v1:sha256:".length + 64;
    const probePrefix =
      "L20000\t2026-05-12\t2026-W20\tperson_ada\tinteraction\t";
    const probeSuffix = "\t-\tchat:c2\t-\t-\tnormal\t";
    const probeWhat = "Exact limit row.";
    const approxNextBytes =
      Buffer.byteLength(probePrefix + probeWhat + probeSuffix, "utf8") +
      sealedSuffixLength +
      1;
    const base = buildExactLimitBaseLog(
      approxNextBytes,
      weeklyLogFileLimitBytes,
    );
    const idText = `L${String(base.nextIdNumber)}`;
    const baseBytes = Buffer.byteLength(base.content, "utf8");
    const fixedRowPart = `${idText}\t2026-05-12\t2026-W20\tperson_ada\tinteraction\t\t-\tchat:c2\t-\t-\tnormal\t`;
    const neededWhatBytes =
      weeklyLogFileLimitBytes -
      baseBytes -
      Buffer.byteLength(fixedRowPart, "utf8") -
      sealedSuffixLength -
      1;
    expect(neededWhatBytes).toBeGreaterThanOrEqual(4);
    expect(neededWhatBytes).toBeLessThanOrEqual(200);

    writeFileSync(logPath, base.content, "utf8");
    const baseBuffer = readFileSync(logPath);

    const plusOneAsciiDraft = writeWeeklyLogDraft([
      cleanDraftRow({
        id: idText,
        date: "2026-05-12",
        week: "2026-W20",
        what: "x".repeat(neededWhatBytes + 1),
        evidence: "chat:c2",
      }),
    ]);
    const overAscii = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      plusOneAsciiDraft,
    ]);
    expect(overAscii.kind).toBe("envelope");
    if (overAscii.kind === "envelope") {
      expect(overAscii.envelope.result.causeCode).toBe(
        "DOMAIN_WIKI_WRITE_REFUSED",
      );
    }
    expect(readFileSync(logPath).equals(baseBuffer)).toBe(true);

    const multibyteWhat = `${"x".repeat(neededWhatBytes - 1)}\u00E9`;
    const overUtf8Draft = writeWeeklyLogDraft([
      cleanDraftRow({
        id: idText,
        date: "2026-05-12",
        week: "2026-W20",
        what: multibyteWhat,
        evidence: "chat:c2",
      }),
    ]);
    const overUtf8 = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      overUtf8Draft,
    ]);
    expect(overUtf8.kind).toBe("envelope");
    if (overUtf8.kind === "envelope") {
      expect(overUtf8.envelope.result.causeCode).toBe(
        "DOMAIN_WIKI_WRITE_REFUSED",
      );
    }
    expect(readFileSync(logPath).equals(baseBuffer)).toBe(true);

    const exactDraft = writeWeeklyLogDraft([
      cleanDraftRow({
        id: idText,
        date: "2026-05-12",
        week: "2026-W20",
        what: "x".repeat(neededWhatBytes),
        evidence: "chat:c2",
      }),
    ]);
    const exactRun = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      exactDraft,
    ]);
    expect(exactRun.kind).toBe("envelope");
    if (exactRun.kind === "envelope") {
      expect(exactRun.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    }
    expect(readFileSync(logPath).byteLength).toBe(weeklyLogFileLimitBytes);
  });
});

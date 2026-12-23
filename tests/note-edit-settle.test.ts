import { describe, expect, test } from "bun:test";
import { fsyncSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  exitCodeOf,
  runFixtureCliProcess,
  startPausedFixtureProcess,
} from "./support/fixture-process.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  readProcessEnvelope,
  readUnfinishedCases,
} from "./support/note-create.ts";
import {
  defaultNoteEditClockIso,
  makeNoteEditCli,
  makeNoteEditWiki,
  personSeedNote,
  projectSeedNote,
  readPlanFingerprints,
  runAfterRenameCrashAndRecordRetry,
  writeEditFile,
} from "./support/note-edit-cli.ts";
import { root, spawnCliPlain } from "./support/wiki.ts";

const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");

describe("note edit crash recovery, staleness, and TOCTOU guards (S3c)", () => {
  test("pre-lock stale refusal preserves an earlier unresolved case in state report", async () => {
    const wiki = makeNoteEditWiki();
    const stateHome = newStateHome();
    const cli = makeNoteEditCli({ stateHome });
    const editFile = writeEditFile({
      headerWrites: [{ name: "serves", value: "Community" }],
    });
    const planRun = await cli.inProcess([
      "note",
      "edit",
      "plan",
      "--wiki",
      wiki,
      "--note",
      "wiki/people/ada-mercer.md",
      "--edit-file",
      editFile,
    ]);
    expect(planRun.kind).toBe("envelope");
    if (planRun.kind !== "envelope") return;
    const planFields = readPlanFingerprints(planRun.envelope.result.data);

    const crashed = await runFixtureCliProcess({
      script: "crash-consumer-cli.ts",
      argv: [
        "note",
        "edit",
        "apply",
        "--wiki",
        wiki,
        "--note",
        "wiki/people/ada-mercer.md",
        "--edit-file",
        editFile,
        "--base-fingerprint",
        planFields.baseFingerprint,
        "--after-fingerprint",
        planFields.afterFingerprint,
      ],
      env: {
        XDG_STATE_HOME: stateHome,
        FIXTURE_CRASH_AT: "before-rename",
        FIXTURE_WIKI_FAMILY_CLOCK: defaultNoteEditClockIso,
      },
    });
    expect(crashed.kind).toBe("signalled");
    expect(await readUnfinishedCases(cli)).toEqual([
      "fixture-wiki.note.edit.apply",
    ]);

    const mutated = `${personSeedNote}- Concurrent external edit.\n`;
    writeFileSync(join(wiki, "wiki/people/ada-mercer.md"), mutated, "utf8");

    const staleRetry = await cli.inProcess([
      "note",
      "edit",
      "apply",
      "--wiki",
      wiki,
      "--note",
      "wiki/people/ada-mercer.md",
      "--edit-file",
      editFile,
      "--base-fingerprint",
      planFields.baseFingerprint,
      "--after-fingerprint",
      planFields.afterFingerprint,
    ]);
    expect(staleRetry.kind).toBe("envelope");
    if (staleRetry.kind !== "envelope") return;
    expect(staleRetry.exitCode, staleRetry.envelope.message).toBe(3);
    expect(staleRetry.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(readFileSync(join(wiki, "wiki/people/ada-mercer.md"), "utf8")).toBe(
      mutated,
    );
    expect(await readUnfinishedCases(cli)).toEqual([
      "fixture-wiki.note.edit.apply",
    ]);
  });

  test("barrier-controlled in-lock TOCTOU change refuses with DOMAIN_PRECONDITION_UNMET and leaves no unresolved case", async () => {
    const wiki = makeNoteEditWiki();
    const stateHome = newStateHome();
    const cli = makeNoteEditCli({ stateHome });
    const editFile = writeEditFile({
      headerWrites: [{ name: "serves", value: "Operations" }],
    });
    const planRun = await cli.inProcess([
      "note",
      "edit",
      "plan",
      "--wiki",
      wiki,
      "--note",
      "wiki/projects/garden-shed.md",
      "--edit-file",
      editFile,
    ]);
    expect(planRun.kind).toBe("envelope");
    if (planRun.kind !== "envelope") return;
    const planFields = readPlanFingerprints(planRun.envelope.result.data);

    const paused = await startPausedFixtureProcess({
      script: "crash-consumer-cli.ts",
      argv: [
        "note",
        "edit",
        "apply",
        "--json",
        "--wiki",
        wiki,
        "--note",
        "wiki/projects/garden-shed.md",
        "--edit-file",
        editFile,
        "--base-fingerprint",
        planFields.baseFingerprint,
        "--after-fingerprint",
        planFields.afterFingerprint,
      ],
      env: {
        XDG_STATE_HOME: stateHome,
        FIXTURE_PAUSE_AT: "in-transaction",
        FIXTURE_WIKI_FAMILY_CLOCK: defaultNoteEditClockIso,
      },
      barrier: "paused in transaction",
    });

    const mutated = `${projectSeedNote}- External edit during lock window.\n`;
    writeFileSync(join(wiki, "wiki/projects/garden-shed.md"), mutated, "utf8");

    const finished = await paused.release();
    expect(
      exitCodeOf(finished, "in-transaction TOCTOU apply"),
      `${finished.stderr}${finished.stdout}`,
    ).toBe(3);
    const parsed = readProcessEnvelope(finished.stdout);
    expect(parsed.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(parsed.message).toContain("changed on disk before write");
    expect(
      readFileSync(join(wiki, "wiki/projects/garden-shed.md"), "utf8"),
    ).toBe(mutated);
    expect(await readUnfinishedCases(cli)).toEqual([]);
  });

  test("mid-write target-changed maps to DOMAIN_NOTE_EDIT_UNCONFIRMED and records an unfinished case", async () => {
    const wiki = makeNoteEditWiki();
    const stateHome = newStateHome();
    const targetPath = join(wiki, "wiki/projects/garden-shed.md");
    const mutated = `${projectSeedNote}- Mid-write concurrent mutation.\n`;
    const cli = makeNoteEditCli({
      stateHome,
      noteEditFileSeam: {
        fsyncFile: (fd) => {
          fsyncSync(fd);
          writeFileSync(targetPath, mutated, "utf8");
        },
      },
    });
    const editFile = writeEditFile({
      headerWrites: [{ name: "serves", value: "Operations" }],
    });
    const planRun = await cli.inProcess([
      "note",
      "edit",
      "plan",
      "--wiki",
      wiki,
      "--note",
      "wiki/projects/garden-shed.md",
      "--edit-file",
      editFile,
    ]);
    expect(planRun.kind).toBe("envelope");
    if (planRun.kind !== "envelope") return;
    const planFields = readPlanFingerprints(planRun.envelope.result.data);

    const applied = await cli.inProcess([
      "note",
      "edit",
      "apply",
      "--wiki",
      wiki,
      "--note",
      "wiki/projects/garden-shed.md",
      "--edit-file",
      editFile,
      "--base-fingerprint",
      planFields.baseFingerprint,
      "--after-fingerprint",
      planFields.afterFingerprint,
    ]);
    expect(applied.kind).toBe("envelope");
    if (applied.kind !== "envelope") return;
    expect(applied.exitCode, applied.envelope.message).toBe(3);
    expect(applied.envelope.result.causeCode).toBe(
      "DOMAIN_NOTE_EDIT_UNCONFIRMED",
    );
    expect(readFileSync(targetPath, "utf8")).toBe(mutated);
    expect(await readUnfinishedCases(cli)).toEqual([
      "fixture-wiki.note.edit.apply",
    ]);
  });

  test("before-rename SIGKILL shows note edit apply guidance in state report and retry under --record updates and clears state report", async () => {
    const wiki = makeNoteEditWiki();
    const stateHome = newStateHome();
    const cli = makeNoteEditCli({ stateHome });
    const editFile = writeEditFile({
      headerWrites: [{ name: "serves", value: "Community" }],
    });
    const planRun = await cli.inProcess([
      "note",
      "edit",
      "plan",
      "--wiki",
      wiki,
      "--note",
      "wiki/people/ada-mercer.md",
      "--edit-file",
      editFile,
    ]);
    expect(planRun.kind).toBe("envelope");
    if (planRun.kind !== "envelope") return;
    const planFields = readPlanFingerprints(planRun.envelope.result.data);

    const crashed = await runFixtureCliProcess({
      script: "crash-consumer-cli.ts",
      argv: [
        "note",
        "edit",
        "apply",
        "--wiki",
        wiki,
        "--note",
        "wiki/people/ada-mercer.md",
        "--edit-file",
        editFile,
        "--base-fingerprint",
        planFields.baseFingerprint,
        "--after-fingerprint",
        planFields.afterFingerprint,
      ],
      env: {
        XDG_STATE_HOME: stateHome,
        FIXTURE_CRASH_AT: "before-rename",
        FIXTURE_WIKI_FAMILY_CLOCK: defaultNoteEditClockIso,
      },
    });
    expect(crashed.kind).toBe("signalled");
    expect(await readUnfinishedCases(cli)).toEqual([
      "fixture-wiki.note.edit.apply",
    ]);

    const plainReport = spawnCliPlain(consumerCliPath, ["state", "report"], {
      extraEnv: { XDG_STATE_HOME: stateHome, FIXTURE_WIKI_INGESTION: "on" },
    });
    expect(plainReport.exitCode, plainReport.stderr).toBe(0);
    expect(plainReport.stdout).toContain(
      "Run note edit apply again with the same --edit-file and fingerprints, or restore the note from git, then run state report.",
    );

    const retry = await cli.inProcess([
      "note",
      "edit",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada_mercer",
      "--edit-file",
      editFile,
      "--base-fingerprint",
      planFields.baseFingerprint,
      "--after-fingerprint",
      planFields.afterFingerprint,
    ]);
    expect(retry.kind).toBe("envelope");
    if (retry.kind !== "envelope") return;
    expect(retry.exitCode, retry.envelope.message).toBe(0);
    expect(retry.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(readPlanFingerprints(retry.envelope.result.data).status).toBe(
      "updated",
    );
    expect(await readUnfinishedCases(cli)).toEqual([]);
    expect(
      readFileSync(join(wiki, "wiki/people/ada-mercer.md"), "utf8"),
    ).toContain("serves: Community");
  });

  test("after-rename SIGKILL recovers via --record retry with status unchanged across remove, replace, append, and header-only", async () => {
    const cases: readonly {
      readonly editBody: Record<string, unknown>;
      readonly expectedAfterContains: string;
    }[] = [
      {
        editBody: {
          sectionLineEdits: [
            {
              kind: "remove",
              section: "My notes",
              matchLine: "- Removable line.",
            },
          ],
        },
        expectedAfterContains: "- Replaceable line.",
      },
      {
        editBody: {
          sectionLineEdits: [
            {
              kind: "replace",
              section: "My notes",
              matchLine: "- Replaceable line.",
              nextLine: "- Replaced line.",
            },
          ],
        },
        expectedAfterContains: "- Replaced line.",
      },
      {
        editBody: {
          sectionLineEdits: [
            {
              kind: "append",
              section: "My notes",
              line: "- Appended after crash.",
            },
          ],
        },
        expectedAfterContains: "- Appended after crash.",
      },
      {
        editBody: {
          headerWrites: [{ name: "serves", value: "Community" }],
        },
        expectedAfterContains: "serves: Community",
      },
    ];

    const summary = [];
    for (const item of cases) {
      summary.push(await runAfterRenameCrashAndRecordRetry(item));
    }

    expect(summary.map((item) => item.crashed.kind)).toEqual([
      "signalled",
      "signalled",
      "signalled",
      "signalled",
    ]);
    expect(summary.map((item) => item.unfinishedAfterCrash)).toEqual([
      ["fixture-wiki.note.edit.apply"],
      ["fixture-wiki.note.edit.apply"],
      ["fixture-wiki.note.edit.apply"],
      ["fixture-wiki.note.edit.apply"],
    ]);
    expect(
      summary.map((item) =>
        item.retry.kind === "envelope"
          ? {
              exitCode: item.retry.exitCode,
              causeCode: item.retry.envelope.result.causeCode,
              status: readPlanFingerprints(item.retry.envelope.result.data)
                .status,
            }
          : item.retry.kind,
      ),
    ).toEqual([
      {
        exitCode: 0,
        causeCode: "SUCCESS_COMPLETED",
        status: "unchanged",
      },
      {
        exitCode: 0,
        causeCode: "SUCCESS_COMPLETED",
        status: "unchanged",
      },
      {
        exitCode: 0,
        causeCode: "SUCCESS_COMPLETED",
        status: "unchanged",
      },
      {
        exitCode: 0,
        causeCode: "SUCCESS_COMPLETED",
        status: "unchanged",
      },
    ]);
    expect(summary.map((item) => item.unfinishedAfterRetry)).toEqual([
      [],
      [],
      [],
      [],
    ]);
    expect(
      summary.every((item) => item.onDisk.includes(item.expectedAfterContains)),
    ).toBe(true);
    expect(summary[0]?.onDisk).toBeDefined();
    expect(summary[0]?.onDisk).not.toContain("- Removable line.");
  });
});

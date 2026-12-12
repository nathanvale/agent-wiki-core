import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  createWikiTable,
  noteCreateArgs,
  noteFileArgs,
  runNoteFileWithSeam,
  unconfirmedNoteCli,
} from "./support/note-create.ts";
import {
  assertCleanDiagnostics,
  findLeakedCanaries,
  parseDiagnosticsEnvelope,
  readInProcessDiagnostics,
} from "./support/note-write-diagnostics.ts";
import { testFolder } from "./support/test-folder.ts";
import { spawnCoreCliJson } from "./support/wiki.ts";

describe("note create diagnostics and privacy", () => {
  test("completed real CLI run writes structured note.create.completed diagnostics", () => {
    const wiki = familyWikiFixture({ table: createWikiTable });
    const stateHome = newStateHome();

    const run = spawnCoreCliJson(
      [
        "note",
        "create",
        "--wiki",
        wiki,
        "--family",
        "study",
        "--variant",
        "field",
        "--title",
        "River Survey",
      ],
      { extraEnv: { XDG_STATE_HOME: stateHome } },
    );

    expect(run.exitCode, `${run.stderr}${run.stdout}`).toBe(0);
    const envelope = parseDiagnosticsEnvelope(run.stdout);
    expect(envelope.causeCode).toBe("SUCCESS_COMPLETED");
    const { records } = assertCleanDiagnostics(envelope, stateHome);
    const completed = records.find(
      (entry) => entry["event"] === "note.create.completed",
    );
    expect(completed).toBeDefined();
    expect(completed?.["level"]).toBe("info");
    expect(completed?.["facts"]).toEqual({
      command: "note create",
      outcome: "completed",
      causeCode: "SUCCESS_COMPLETED",
      family: "study",
      variant: "field",
      hasRecordId: false,
    });
  });

  test("refused real CLI runs write structured note.create.refused diagnostics", () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: { "wiki/projects/existing-note.md": "# Existing Note\n" },
    });

    const oversizedStateHome = newStateHome();
    const oversizedRun = spawnCoreCliJson(
      noteCreateArgs(wiki, "project", "a".repeat(260)),
      { extraEnv: { XDG_STATE_HOME: oversizedStateHome } },
    );
    expect(
      oversizedRun.exitCode,
      `${oversizedRun.stderr}${oversizedRun.stdout}`,
    ).toBe(3);
    const oversizedEnvelope = parseDiagnosticsEnvelope(oversizedRun.stdout);
    expect(oversizedEnvelope.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    const oversizedRecords = assertCleanDiagnostics(
      oversizedEnvelope,
      oversizedStateHome,
    ).records;
    const oversizedRefused = oversizedRecords.find(
      (entry) => entry["event"] === "note.create.refused",
    );
    expect(oversizedRefused?.["level"]).toBe("info");
    expect(oversizedRefused?.["facts"]).toEqual({
      command: "note create",
      outcome: "refused",
      causeCode: "DOMAIN_PRECONDITION_UNMET",
      reason: "precondition",
    });

    const existingStateHome = newStateHome();
    const existingRun = spawnCoreCliJson(
      noteCreateArgs(wiki, "project", "Existing Note"),
      { extraEnv: { XDG_STATE_HOME: existingStateHome } },
    );
    expect(
      existingRun.exitCode,
      `${existingRun.stderr}${existingRun.stdout}`,
    ).toBe(3);
    const existingEnvelope = parseDiagnosticsEnvelope(existingRun.stdout);
    expect(existingEnvelope.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    const existingRecords = assertCleanDiagnostics(
      existingEnvelope,
      existingStateHome,
    ).records;
    const existingRefused = existingRecords.find(
      (entry) => entry["event"] === "note.create.refused",
    );
    expect(existingRefused?.["level"]).toBe("info");
    expect(existingRefused?.["facts"]).toEqual({
      command: "note create",
      outcome: "refused",
      causeCode: "DOMAIN_PRECONDITION_UNMET",
      reason: "precondition",
    });

    const missingWikiCanary = "SecretCreateMissingWikiCanary618";
    const missingWikiPath = join(
      testFolder("missing-wiki-"),
      missingWikiCanary,
    );
    const missingWikiStateHome = newStateHome();
    const missingWikiRun = spawnCoreCliJson(
      noteCreateArgs(missingWikiPath, "project", "X"),
      { extraEnv: { XDG_STATE_HOME: missingWikiStateHome } },
    );
    expect(
      missingWikiRun.exitCode,
      `${missingWikiRun.stderr}${missingWikiRun.stdout}`,
    ).toBe(3);
    const missingWikiEnvelope = parseDiagnosticsEnvelope(missingWikiRun.stdout);
    expect(missingWikiEnvelope.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    const missingWikiDiag = assertCleanDiagnostics(
      missingWikiEnvelope,
      missingWikiStateHome,
    );
    const missingWikiRefused = missingWikiDiag.records.find(
      (entry) => entry["event"] === "note.create.refused",
    );
    expect(missingWikiRefused?.["level"]).toBe("info");
    expect(missingWikiRefused?.["facts"]).toEqual({
      command: "note create",
      outcome: "refused",
      causeCode: "DOMAIN_PRECONDITION_UNMET",
      reason: "wiki-root",
    });
    expect(
      findLeakedCanaries(missingWikiDiag.rawText, [
        missingWikiCanary,
        missingWikiPath,
      ]),
    ).toEqual([]);
  });

  test("unconfirmed note create writes structured note.create.unconfirmed diagnostics without leaking canaries", async () => {
    const titleCanary = "UnconfirmedCreateCanaryTitle901";
    const wiki = familyWikiFixture({ table: createWikiTable });
    const stateHome = newStateHome();
    const run = await unconfirmedNoteCli(stateHome).inProcess(
      noteCreateArgs(wiki, "project", titleCanary),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe(
      "DOMAIN_NOTE_CREATE_UNCONFIRMED",
    );
    const { rawText, records } = readInProcessDiagnostics(
      run.envelope.diagnostics,
      stateHome,
    );
    const unconfirmed = records.find(
      (entry) => entry["event"] === "note.create.unconfirmed",
    );
    expect(unconfirmed).toBeDefined();
    expect(unconfirmed?.["level"]).toBe("error");
    expect(unconfirmed?.["facts"]).toEqual({
      command: "note create",
      outcome: "unconfirmed",
      causeCode: "DOMAIN_NOTE_CREATE_UNCONFIRMED",
      family: "project",
      hasRecordId: false,
      transactionState: "unknown",
    });
    expect(
      findLeakedCanaries(rawText, [
        titleCanary,
        "unconfirmedcreatecanarytitle901",
      ]),
    ).toEqual([]);
  });
});

describe("note file diagnostics and privacy", () => {
  test("completed real CLI run writes structured note.file.completed diagnostics", () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/ada-draft.md":
          "# Ada Lovelace\n\n## My notes\n\nPrivate body text.\n",
      },
    });
    const stateHome = newStateHome();

    const run = spawnCoreCliJson(
      noteFileArgs(wiki, "wiki/inbox/ada-draft.md", "person"),
      { extraEnv: { XDG_STATE_HOME: stateHome } },
    );

    expect(run.exitCode, `${run.stderr}${run.stdout}`).toBe(0);
    const envelope = parseDiagnosticsEnvelope(run.stdout);
    expect(envelope.causeCode).toBe("SUCCESS_COMPLETED");
    const { records } = assertCleanDiagnostics(envelope, stateHome);
    const completed = records.find(
      (entry) => entry["event"] === "note.file.completed",
    );
    expect(completed).toBeDefined();
    expect(completed?.["level"]).toBe("info");
    expect(completed?.["facts"]).toEqual({
      command: "note file",
      outcome: "completed",
      causeCode: "SUCCESS_COMPLETED",
      family: "person",
      hasRecordId: true,
    });
  });

  test("refused real CLI runs write structured note.file.refused diagnostics", () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/oversized.md": `# ${"z".repeat(260)}\n\n## Notes\n\nBody.\n`,
        "wiki/inbox/conflict.md": "# Conflict Note\n\n## Notes\n\nBody.\n",
        "wiki/projects/conflict-note.md": "# Conflict Note\n",
      },
    });

    const oversizedStateHome = newStateHome();
    const oversizedRun = spawnCoreCliJson(
      noteFileArgs(wiki, "wiki/inbox/oversized.md", "project"),
      { extraEnv: { XDG_STATE_HOME: oversizedStateHome } },
    );
    expect(
      oversizedRun.exitCode,
      `${oversizedRun.stderr}${oversizedRun.stdout}`,
    ).toBe(3);
    const oversizedEnvelope = parseDiagnosticsEnvelope(oversizedRun.stdout);
    expect(oversizedEnvelope.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    const oversizedRecords = assertCleanDiagnostics(
      oversizedEnvelope,
      oversizedStateHome,
    ).records;
    const oversizedRefused = oversizedRecords.find(
      (entry) => entry["event"] === "note.file.refused",
    );
    expect(oversizedRefused?.["level"]).toBe("info");
    expect(oversizedRefused?.["facts"]).toEqual({
      command: "note file",
      outcome: "refused",
      causeCode: "DOMAIN_PRECONDITION_UNMET",
      reason: "precondition",
    });

    const conflictStateHome = newStateHome();
    const conflictRun = spawnCoreCliJson(
      noteFileArgs(wiki, "wiki/inbox/conflict.md", "project"),
      { extraEnv: { XDG_STATE_HOME: conflictStateHome } },
    );
    expect(
      conflictRun.exitCode,
      `${conflictRun.stderr}${conflictRun.stdout}`,
    ).toBe(3);
    const conflictEnvelope = parseDiagnosticsEnvelope(conflictRun.stdout);
    expect(conflictEnvelope.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    const conflictRecords = assertCleanDiagnostics(
      conflictEnvelope,
      conflictStateHome,
    ).records;
    const conflictRefused = conflictRecords.find(
      (entry) => entry["event"] === "note.file.refused",
    );
    expect(conflictRefused?.["level"]).toBe("info");
    expect(conflictRefused?.["facts"]).toEqual({
      command: "note file",
      outcome: "refused",
      causeCode: "DOMAIN_PRECONDITION_UNMET",
      reason: "precondition",
    });
  });

  test("unconfirmed note file fault seam writes structured note.file.unconfirmed diagnostics without leaking canaries", async () => {
    const titleCanary = "UnconfirmedFileCanaryTitle902";
    const bodyCanary = "UnconfirmedFileCanaryBodySecret903";
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/fault-diag.md": `# ${titleCanary}\n\n## Notes\n\n${bodyCanary}\n`,
      },
    });
    const stateHome = newStateHome();
    const run = await runNoteFileWithSeam({
      stateHome,
      argv: noteFileArgs(wiki, "wiki/inbox/fault-diag.md", "project"),
      fileSeam: {
        unlink: () => {
          throw new Error("simulated crash before remove");
        },
      },
    });

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_NOTE_FILE_UNCONFIRMED");
    const { rawText, records } = readInProcessDiagnostics(
      run.envelope.diagnostics,
      stateHome,
    );
    const unconfirmed = records.find(
      (entry) => entry["event"] === "note.file.unconfirmed",
    );
    expect(unconfirmed).toBeDefined();
    expect(unconfirmed?.["level"]).toBe("error");
    expect(unconfirmed?.["facts"]).toEqual({
      command: "note file",
      outcome: "unconfirmed",
      causeCode: "DOMAIN_NOTE_FILE_UNCONFIRMED",
      family: "project",
      hasRecordId: false,
      transactionState: "unknown",
    });
    expect(
      findLeakedCanaries(rawText, [
        titleCanary,
        "unconfirmedfilecanarytitle902",
        bodyCanary,
      ]),
    ).toEqual([]);
  });
});

describe("note write diagnostics canary privacy check", () => {
  test("canary titles and bodies never appear in diagnostics JSONL on completed or refused runs, with positive and negative controls", () => {
    const createTitleCanary = "CanaryCreateTitleZeta991";
    const fileTitleCanary = "CanaryFileTitleOmega882";
    const fileBodyCanary = "CanaryFileBodySecretSigma773";
    const allCanaries = [
      createTitleCanary,
      "canarycreatetitlezeta991",
      fileTitleCanary,
      "canaryfiletitleomega882",
      fileBodyCanary,
    ];

    expect(
      findLeakedCanaries(
        `{"facts":{"leaked":"${createTitleCanary}"}}`,
        allCanaries,
      ),
    ).toContain(createTitleCanary);

    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/canary-source.md": `# ${fileTitleCanary}\n\n## My notes\n\n${fileBodyCanary}\n`,
        "wiki/inbox/canary-conflict.md": `# ${fileTitleCanary}\n\n## My notes\n\n${fileBodyCanary} differing conflict body\n`,
      },
    });

    const createCompletedState = newStateHome();
    const createCompleted = spawnCoreCliJson(
      noteCreateArgs(wiki, "person", createTitleCanary),
      { extraEnv: { XDG_STATE_HOME: createCompletedState } },
    );
    expect(
      createCompleted.exitCode,
      `${createCompleted.stderr}${createCompleted.stdout}`,
    ).toBe(0);
    const createCompletedLog = assertCleanDiagnostics(
      parseDiagnosticsEnvelope(createCompleted.stdout),
      createCompletedState,
    );
    expect(findLeakedCanaries(createCompletedLog.rawText, allCanaries)).toEqual(
      [],
    );

    const createRefusedState = newStateHome();
    const createRefused = spawnCoreCliJson(
      noteCreateArgs(wiki, "person", createTitleCanary),
      { extraEnv: { XDG_STATE_HOME: createRefusedState } },
    );
    expect(
      createRefused.exitCode,
      `${createRefused.stderr}${createRefused.stdout}`,
    ).toBe(3);
    const createRefusedLog = assertCleanDiagnostics(
      parseDiagnosticsEnvelope(createRefused.stdout),
      createRefusedState,
    );
    expect(findLeakedCanaries(createRefusedLog.rawText, allCanaries)).toEqual(
      [],
    );

    const fileCompletedState = newStateHome();
    const fileCompleted = spawnCoreCliJson(
      noteFileArgs(wiki, "wiki/inbox/canary-source.md", "person"),
      { extraEnv: { XDG_STATE_HOME: fileCompletedState } },
    );
    expect(
      fileCompleted.exitCode,
      `${fileCompleted.stderr}${fileCompleted.stdout}`,
    ).toBe(0);
    const fileCompletedLog = assertCleanDiagnostics(
      parseDiagnosticsEnvelope(fileCompleted.stdout),
      fileCompletedState,
    );
    expect(findLeakedCanaries(fileCompletedLog.rawText, allCanaries)).toEqual(
      [],
    );

    const fileRefusedState = newStateHome();
    const fileRefused = spawnCoreCliJson(
      noteFileArgs(wiki, "wiki/inbox/canary-conflict.md", "person"),
      { extraEnv: { XDG_STATE_HOME: fileRefusedState } },
    );
    expect(
      fileRefused.exitCode,
      `${fileRefused.stderr}${fileRefused.stdout}`,
    ).toBe(3);
    const fileRefusedLog = assertCleanDiagnostics(
      parseDiagnosticsEnvelope(fileRefused.stdout),
      fileRefusedState,
    );
    expect(findLeakedCanaries(fileRefusedLog.rawText, allCanaries)).toEqual([]);
  });
});

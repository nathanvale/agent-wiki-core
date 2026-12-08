import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { parseJsonRecord, readObject, readString } from "./support/json.ts";
import {
  createWikiTable,
  noteCreateArgs,
  noteFileArgs,
  runNoteFileWithSeam,
  unconfirmedNoteCli,
} from "./support/note-create.ts";
import { testFolder } from "./support/test-folder.ts";
import { spawnCoreCliJson } from "./support/wiki.ts";

type DiagnosticsEnvelope = {
  readonly causeCode: string;
  readonly diagnosticsFile: string;
  readonly status: string;
  readonly closed: boolean;
  readonly droppedRecords: number;
};

function parseDiagnosticsEnvelope(stdout: string): DiagnosticsEnvelope {
  const envelope = parseJsonRecord(stdout, "envelope");
  const result = readObject(
    envelope["result"],
    "envelope.result",
    (record, recordPath) => ({
      causeCode: readString(record["causeCode"], `${recordPath}.causeCode`),
    }),
  );
  const diagnostics = readObject(
    envelope["diagnostics"],
    "envelope.diagnostics",
    (record, recordPath) => ({
      status: readString(record["status"], `${recordPath}.status`),
      file: readString(record["file"], `${recordPath}.file`),
      closed: record["closed"] === true,
      droppedRecords:
        typeof record["droppedRecords"] === "number"
          ? record["droppedRecords"]
          : -1,
    }),
  );
  return {
    causeCode: result.causeCode,
    diagnosticsFile: diagnostics.file,
    status: diagnostics.status,
    closed: diagnostics.closed,
    droppedRecords: diagnostics.droppedRecords,
  };
}

function readDiagnosticRecords(filePath: string): {
  readonly rawText: string;
  readonly records: readonly Record<string, unknown>[];
} {
  const rawText = readFileSync(filePath, "utf8");
  const records = rawText
    .trim()
    .split("\n")
    .filter((line) => line !== "")
    .map((line, index) => parseJsonRecord(line, `diagnostics[${index}]`));
  return { rawText, records };
}

function findLeakedCanaries(
  rawText: string,
  canaries: readonly string[],
): readonly string[] {
  const lower = rawText.toLowerCase();
  return canaries.filter((canary) => lower.includes(canary.toLowerCase()));
}

function assertCleanDiagnostics(
  envelope: DiagnosticsEnvelope,
  stateHome: string,
): {
  readonly rawText: string;
  readonly records: readonly Record<string, unknown>[];
} {
  expect(envelope.status).toBe("available");
  expect(envelope.closed).toBe(true);
  expect(envelope.droppedRecords).toBe(0);
  expect(envelope.diagnosticsFile.startsWith(stateHome)).toBe(true);
  expect(envelope.diagnosticsFile.endsWith(".jsonl")).toBe(true);
  const parsed = readDiagnosticRecords(envelope.diagnosticsFile);
  expect(parsed.records.length).toBeGreaterThan(0);
  return parsed;
}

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

    expect(run.exitCode).toBe(0);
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
    expect(oversizedRun.exitCode).toBe(3);
    const oversizedEnvelope = parseDiagnosticsEnvelope(oversizedRun.stdout);
    expect(oversizedEnvelope.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    const oversizedRecords = assertCleanDiagnostics(
      oversizedEnvelope,
      oversizedStateHome,
    ).records;
    expect(
      oversizedRecords.find(
        (entry) => entry["event"] === "note.create.refused",
      ),
    ).toMatchObject({
      level: "info",
      facts: {
        command: "note create",
        outcome: "refused",
        causeCode: "DOMAIN_PRECONDITION_UNMET",
        reason: "precondition",
      },
    });

    const existingStateHome = newStateHome();
    const existingRun = spawnCoreCliJson(
      noteCreateArgs(wiki, "project", "Existing Note"),
      { extraEnv: { XDG_STATE_HOME: existingStateHome } },
    );
    expect(existingRun.exitCode).toBe(3);
    const existingEnvelope = parseDiagnosticsEnvelope(existingRun.stdout);
    expect(existingEnvelope.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    const existingRecords = assertCleanDiagnostics(
      existingEnvelope,
      existingStateHome,
    ).records;
    expect(
      existingRecords.find((entry) => entry["event"] === "note.create.refused"),
    ).toMatchObject({
      level: "info",
      facts: {
        command: "note create",
        outcome: "refused",
        causeCode: "DOMAIN_PRECONDITION_UNMET",
        reason: "precondition",
      },
    });

    const missingWikiStateHome = newStateHome();
    const missingWikiRun = spawnCoreCliJson(
      noteCreateArgs(
        join(testFolder("missing-wiki-"), "absent"),
        "project",
        "X",
      ),
      { extraEnv: { XDG_STATE_HOME: missingWikiStateHome } },
    );
    expect(missingWikiRun.exitCode).toBe(3);
    const missingWikiEnvelope = parseDiagnosticsEnvelope(missingWikiRun.stdout);
    expect(missingWikiEnvelope.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    const missingWikiRecords = assertCleanDiagnostics(
      missingWikiEnvelope,
      missingWikiStateHome,
    ).records;
    expect(
      missingWikiRecords.find(
        (entry) => entry["event"] === "note.create.refused",
      ),
    ).toMatchObject({
      level: "info",
      facts: {
        command: "note create",
        outcome: "refused",
        causeCode: "DOMAIN_PRECONDITION_UNMET",
        reason: "wiki-root",
      },
    });
  });

  test("unconfirmed note create writes structured note.create.unconfirmed diagnostics", async () => {
    const wiki = familyWikiFixture({ table: createWikiTable });
    const stateHome = newStateHome();
    const run = await unconfirmedNoteCli(stateHome).inProcess(
      noteCreateArgs(wiki, "project", "Unconfirmed Target"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode).toBe(3);
    expect(run.envelope.result.causeCode).toBe(
      "DOMAIN_NOTE_CREATE_UNCONFIRMED",
    );
    const diagnostics = run.envelope.diagnostics;
    expect(diagnostics?.status).toBe("available");
    if (diagnostics?.status !== "available" || diagnostics.file === null) {
      throw new Error("Expected diagnostics file on unconfirmed note create.");
    }
    const { records } = readDiagnosticRecords(diagnostics.file);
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

    expect(run.exitCode).toBe(0);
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
    expect(oversizedRun.exitCode).toBe(3);
    const oversizedEnvelope = parseDiagnosticsEnvelope(oversizedRun.stdout);
    expect(oversizedEnvelope.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    const oversizedRecords = assertCleanDiagnostics(
      oversizedEnvelope,
      oversizedStateHome,
    ).records;
    expect(
      oversizedRecords.find((entry) => entry["event"] === "note.file.refused"),
    ).toMatchObject({
      level: "info",
      facts: {
        command: "note file",
        outcome: "refused",
        causeCode: "DOMAIN_PRECONDITION_UNMET",
        reason: "precondition",
      },
    });

    const conflictStateHome = newStateHome();
    const conflictRun = spawnCoreCliJson(
      noteFileArgs(wiki, "wiki/inbox/conflict.md", "project"),
      { extraEnv: { XDG_STATE_HOME: conflictStateHome } },
    );
    expect(conflictRun.exitCode).toBe(3);
    const conflictEnvelope = parseDiagnosticsEnvelope(conflictRun.stdout);
    expect(conflictEnvelope.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    const conflictRecords = assertCleanDiagnostics(
      conflictEnvelope,
      conflictStateHome,
    ).records;
    expect(
      conflictRecords.find((entry) => entry["event"] === "note.file.refused"),
    ).toMatchObject({
      level: "info",
      facts: {
        command: "note file",
        outcome: "refused",
        causeCode: "DOMAIN_PRECONDITION_UNMET",
        reason: "precondition",
      },
    });
  });

  test("unconfirmed note file fault seam writes structured note.file.unconfirmed diagnostics", async () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/fault-diag.md":
          "# Fault Diagnostics\n\n## Notes\n\nStopped before unlink.\n",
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
    expect(run.exitCode).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_NOTE_FILE_UNCONFIRMED");
    const diagnostics = run.envelope.diagnostics;
    expect(diagnostics?.status).toBe("available");
    if (diagnostics?.status !== "available" || diagnostics.file === null) {
      throw new Error("Expected diagnostics file on unconfirmed note file.");
    }
    const { records } = readDiagnosticRecords(diagnostics.file);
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
    expect(createCompleted.exitCode).toBe(0);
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
    expect(createRefused.exitCode).toBe(3);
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
    expect(fileCompleted.exitCode).toBe(0);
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
    expect(fileRefused.exitCode).toBe(3);
    const fileRefusedLog = assertCleanDiagnostics(
      parseDiagnosticsEnvelope(fileRefused.stdout),
      fileRefusedState,
    );
    expect(findLeakedCanaries(fileRefusedLog.rawText, allCanaries)).toEqual([]);
  });
});

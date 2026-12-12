import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  createWikiTable,
  noteCreateArgs,
  noteFileArgs,
} from "./support/note-create.ts";
import {
  assertCleanDiagnostics,
  findLeakedCanaries,
  parseDiagnosticsEnvelope,
  readInProcessDiagnostics,
} from "./support/note-write-diagnostics.ts";
import { fixedTestDay } from "./support/seal-check.ts";
import { testFolder } from "./support/test-folder.ts";
import { spawnCoreCliJson } from "./support/wiki.ts";

const fixedClock = (): Date => new Date(`${fixedTestDay}T12:00:00Z`);

function remoteSurface(wikiRoot: string) {
  return memoryNoteSurface({
    wikiRoot,
    adapterKeys: true,
    profile: {
      surface: "remote-memory",
      notes: "remote",
      publication: "recoverable-steps",
      folding: "available",
      history: "store-only",
    },
    records: [],
  });
}

describe("note write diagnostics thrown error coverage", () => {
  test("note create records note.create.failed without leaking error message canaries when transaction throws", async () => {
    const wiki = familyWikiFixture({ table: createWikiTable });
    const stateHome = newStateHome();
    const titleCanary = "SecretThrownCreateTitleAlpha411";
    const errorPathCanary = "wiki/projects/secret-thrown-create-path-412.md";
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      familyClock: fixedClock,
      stateHandle: (state) => ({
        ...state,
        transaction: () => {
          throw new Error(
            `boom while saving ${titleCanary} at ${errorPathCanary}`,
          );
        },
      }),
    });

    const run = await cli.inProcess(
      noteCreateArgs(wiki, "project", titleCanary),
    );
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(1);
    expect(run.envelope.result.causeCode).toBe("INTERNAL_RESULT_UNKNOWN");

    const { rawText, records } = readInProcessDiagnostics(
      run.envelope.diagnostics,
      stateHome,
    );
    const failed = records.find(
      (entry) => entry["event"] === "note.create.failed",
    );
    expect(failed).toBeDefined();
    expect(failed?.["level"]).toBe("error");
    expect(failed?.["facts"]).toEqual({
      command: "note create",
      outcome: "failed",
      causeCode: "INTERNAL_RESULT_UNKNOWN",
      errorKind: "Error",
    });
    expect(
      findLeakedCanaries(rawText, [
        titleCanary,
        "secretthrowncreatetitlealpha411",
        errorPathCanary,
        "boom while saving",
      ]),
    ).toEqual([]);
  });

  test("note file records note.file.failed without leaking error message canaries when transaction throws", async () => {
    const titleCanary = "SecretThrownFileTitleBeta521";
    const bodyCanary = "SecretThrownFileBodyBeta522";
    const errorPathCanary = "wiki/inbox/secret-thrown-file-path-523.md";
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/thrown-source.md": `# ${titleCanary}\n\n## Notes\n\n${bodyCanary}\n`,
      },
    });
    const stateHome = newStateHome();
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      familyClock: fixedClock,
      stateHandle: (state) => ({
        ...state,
        transaction: () => {
          throw new Error(`disk fault on ${titleCanary} at ${errorPathCanary}`);
        },
      }),
    });

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/thrown-source.md", "project"),
    );
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(1);
    expect(run.envelope.result.causeCode).toBe("INTERNAL_RESULT_UNKNOWN");

    const { rawText, records } = readInProcessDiagnostics(
      run.envelope.diagnostics,
      stateHome,
    );
    const failed = records.find(
      (entry) => entry["event"] === "note.file.failed",
    );
    expect(failed).toBeDefined();
    expect(failed?.["level"]).toBe("error");
    expect(failed?.["facts"]).toEqual({
      command: "note file",
      outcome: "failed",
      causeCode: "INTERNAL_RESULT_UNKNOWN",
      errorKind: "Error",
    });
    expect(
      findLeakedCanaries(rawText, [
        titleCanary,
        bodyCanary,
        errorPathCanary,
        "disk fault on",
      ]),
    ).toEqual([]);
  });

  test("note create maps custom error.name to custom-error without leaking error.name canaries", async () => {
    const wiki = familyWikiFixture({ table: createWikiTable });
    const stateHome = newStateHome();
    const errorNameCanary = "CanaryErrorNamePrivateTitle619";
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      familyClock: fixedClock,
      stateHandle: (state) => ({
        ...state,
        transaction: () => {
          const customError = new Error("unexpected write failure");
          customError.name = errorNameCanary;
          throw customError;
        },
      }),
    });

    const run = await cli.inProcess(
      noteCreateArgs(wiki, "project", "Custom Error Name Project"),
    );
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(1);
    expect(run.envelope.result.causeCode).toBe("INTERNAL_RESULT_UNKNOWN");

    const { rawText, records } = readInProcessDiagnostics(
      run.envelope.diagnostics,
      stateHome,
    );
    const failed = records.find(
      (entry) => entry["event"] === "note.create.failed",
    );
    expect(failed?.["level"]).toBe("error");
    expect(failed?.["facts"]).toEqual({
      command: "note create",
      outcome: "failed",
      causeCode: "INTERNAL_RESULT_UNKNOWN",
      errorKind: "custom-error",
    });
    expect(
      findLeakedCanaries(rawText, [
        errorNameCanary,
        "canaryerrornameprivatetitle619",
      ]),
    ).toEqual([]);
  });
});

describe("note write diagnostics refusal branch coverage", () => {
  test("non-file-surface refusal records exact facts for note create and note file", async () => {
    const wiki = familyWikiFixture({ table: createWikiTable });
    rmSync(join(wiki, "wiki"), { recursive: true, force: true });
    rmSync(join(wiki, "templates"), { recursive: true, force: true });

    const createStateHome = newStateHome();
    const createCli = fixtureWiki({
      environment: { XDG_STATE_HOME: createStateHome },
      ingestion: true,
      familyClock: fixedClock,
      noteSurface: () => remoteSurface(wiki),
    });
    const createRun = await createCli.inProcess(
      noteCreateArgs(wiki, "project", "Remote Surface Canary"),
    );
    expect(createRun.kind).toBe("envelope");
    if (createRun.kind !== "envelope") return;
    expect(createRun.exitCode, createRun.envelope.message).toBe(3);
    expect(createRun.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    const createDiag = readInProcessDiagnostics(
      createRun.envelope.diagnostics,
      createStateHome,
    );
    const createRefused = createDiag.records.find(
      (entry) => entry["event"] === "note.create.refused",
    );
    expect(createRefused?.["level"]).toBe("info");
    expect(createRefused?.["facts"]).toEqual({
      command: "note create",
      outcome: "refused",
      causeCode: "DOMAIN_PRECONDITION_UNMET",
      reason: "non-file-surface",
    });

    const fileStateHome = newStateHome();
    const fileCli = fixtureWiki({
      environment: { XDG_STATE_HOME: fileStateHome },
      ingestion: true,
      familyClock: fixedClock,
      noteSurface: () => remoteSurface(wiki),
    });
    const fileRun = await fileCli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/remote-source.md", "project"),
    );
    expect(fileRun.kind).toBe("envelope");
    if (fileRun.kind !== "envelope") return;
    expect(fileRun.exitCode, fileRun.envelope.message).toBe(3);
    expect(fileRun.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    const fileDiag = readInProcessDiagnostics(
      fileRun.envelope.diagnostics,
      fileStateHome,
    );
    const fileRefused = fileDiag.records.find(
      (entry) => entry["event"] === "note.file.refused",
    );
    expect(fileRefused?.["level"]).toBe("info");
    expect(fileRefused?.["facts"]).toEqual({
      command: "note file",
      outcome: "refused",
      causeCode: "DOMAIN_PRECONDITION_UNMET",
      reason: "non-file-surface",
    });
  });

  test("held lock refusal records warning level and exact facts for note create and note file", async () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/held-source.md": "# Held File Note\n\n## Notes\n\nBody.\n",
      },
    });

    const createStateHome = newStateHome();
    const createArgs = noteCreateArgs(wiki, "project", "Held Create Note");
    const createContender = fixtureWiki({
      environment: { XDG_STATE_HOME: createStateHome },
      ingestion: true,
      familyClock: fixedClock,
    });
    let heldCreateRun:
      | Awaited<ReturnType<typeof createContender.inProcess>>
      | undefined;
    const createHolder = fixtureWiki({
      environment: { XDG_STATE_HOME: createStateHome },
      ingestion: true,
      familyClock: fixedClock,
      stateHandle: (state) => ({
        ...state,
        transaction: (context, declaration, work) =>
          state.transaction(context, declaration, async (tx, published) => {
            heldCreateRun = await createContender.inProcess(createArgs);
            await work(tx, published);
          }),
      }),
    });
    await createHolder.inProcess(createArgs);
    expect(heldCreateRun?.kind).toBe("envelope");
    if (heldCreateRun?.kind !== "envelope") return;
    expect(heldCreateRun.exitCode, heldCreateRun.envelope.message).toBe(3);
    expect(heldCreateRun.envelope.result.causeCode).toBe(
      "DOMAIN_NOTE_CREATE_HELD",
    );
    const createDiag = readInProcessDiagnostics(
      heldCreateRun.envelope.diagnostics,
      createStateHome,
    );
    const createRefused = createDiag.records.find(
      (entry) => entry["event"] === "note.create.refused",
    );
    expect(createRefused?.["level"]).toBe("warning");
    expect(createRefused?.["facts"]).toEqual({
      command: "note create",
      outcome: "refused",
      causeCode: "DOMAIN_NOTE_CREATE_HELD",
      reason: "held",
    });

    const fileStateHome = newStateHome();
    const fileArgs = noteFileArgs(wiki, "wiki/inbox/held-source.md", "project");
    const fileContender = fixtureWiki({
      environment: { XDG_STATE_HOME: fileStateHome },
      ingestion: true,
      familyClock: fixedClock,
    });
    let heldFileRun:
      | Awaited<ReturnType<typeof fileContender.inProcess>>
      | undefined;
    const fileHolder = fixtureWiki({
      environment: { XDG_STATE_HOME: fileStateHome },
      ingestion: true,
      familyClock: fixedClock,
      stateHandle: (state) => ({
        ...state,
        transaction: (context, declaration, work) =>
          state.transaction(context, declaration, async (tx, published) => {
            heldFileRun = await fileContender.inProcess(fileArgs);
            await work(tx, published);
          }),
      }),
    });
    await fileHolder.inProcess(fileArgs);
    expect(heldFileRun?.kind).toBe("envelope");
    if (heldFileRun?.kind !== "envelope") return;
    expect(heldFileRun.exitCode, heldFileRun.envelope.message).toBe(3);
    expect(heldFileRun.envelope.result.causeCode).toBe("DOMAIN_NOTE_FILE_HELD");
    const fileDiag = readInProcessDiagnostics(
      heldFileRun.envelope.diagnostics,
      fileStateHome,
    );
    const fileRefused = fileDiag.records.find(
      (entry) => entry["event"] === "note.file.refused",
    );
    expect(fileRefused?.["level"]).toBe("warning");
    expect(fileRefused?.["facts"]).toEqual({
      command: "note file",
      outcome: "refused",
      causeCode: "DOMAIN_NOTE_FILE_HELD",
      reason: "held",
    });
  });

  test("transaction-precondition refusal records exact facts when target appears between preflight and work", async () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/race-source.md": "# Race File Note\n\n## Notes\n\nBody.\n",
      },
    });

    const createStateHome = newStateHome();
    const createCli = fixtureWiki({
      environment: { XDG_STATE_HOME: createStateHome },
      ingestion: true,
      familyClock: fixedClock,
      stateHandle: (state) => ({
        ...state,
        transaction: (context, declaration, work) => {
          mkdirSync(join(wiki, "wiki/projects"), { recursive: true });
          writeFileSync(
            join(wiki, "wiki/projects/race-create-note.md"),
            "# Competing Create\n",
            "utf8",
          );
          return state.transaction(context, declaration, work);
        },
      }),
    });
    const createRun = await createCli.inProcess(
      noteCreateArgs(wiki, "project", "Race Create Note"),
    );
    expect(createRun.kind).toBe("envelope");
    if (createRun.kind !== "envelope") return;
    expect(createRun.exitCode, createRun.envelope.message).toBe(3);
    expect(createRun.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    const createDiag = readInProcessDiagnostics(
      createRun.envelope.diagnostics,
      createStateHome,
    );
    const createRefused = createDiag.records.find(
      (entry) => entry["event"] === "note.create.refused",
    );
    expect(createRefused?.["level"]).toBe("info");
    expect(createRefused?.["facts"]).toEqual({
      command: "note create",
      outcome: "refused",
      causeCode: "DOMAIN_PRECONDITION_UNMET",
      reason: "transaction-precondition",
    });

    const fileStateHome = newStateHome();
    const fileCli = fixtureWiki({
      environment: { XDG_STATE_HOME: fileStateHome },
      ingestion: true,
      familyClock: fixedClock,
      stateHandle: (state) => ({
        ...state,
        transaction: (context, declaration, work) => {
          mkdirSync(join(wiki, "wiki/projects"), { recursive: true });
          writeFileSync(
            join(wiki, "wiki/projects/race-file-note.md"),
            "# Competing File\n",
            "utf8",
          );
          return state.transaction(context, declaration, work);
        },
      }),
    });
    const fileRun = await fileCli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/race-source.md", "project"),
    );
    expect(fileRun.kind).toBe("envelope");
    if (fileRun.kind !== "envelope") return;
    expect(fileRun.exitCode, fileRun.envelope.message).toBe(3);
    expect(fileRun.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    const fileDiag = readInProcessDiagnostics(
      fileRun.envelope.diagnostics,
      fileStateHome,
    );
    const fileRefused = fileDiag.records.find(
      (entry) => entry["event"] === "note.file.refused",
    );
    expect(fileRefused?.["level"]).toBe("info");
    expect(fileRefused?.["facts"]).toEqual({
      command: "note file",
      outcome: "refused",
      causeCode: "DOMAIN_PRECONDITION_UNMET",
      reason: "transaction-precondition",
    });
  });

  test("wiki-root refusal for note file records exact facts and never leaks missing wiki path canary", () => {
    const missingFolderCanary = "SecretMissingWikiCanary739";
    const missingWiki = join(testFolder("missing-wiki-"), missingFolderCanary);
    const stateHome = newStateHome();

    const run = spawnCoreCliJson(
      noteFileArgs(missingWiki, "wiki/inbox/draft.md", "project"),
      { extraEnv: { XDG_STATE_HOME: stateHome } },
    );
    expect(run.exitCode, `${run.stderr}${run.stdout}`).toBe(3);
    const envelope = parseDiagnosticsEnvelope(run.stdout);
    expect(envelope.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    const { rawText, records } = assertCleanDiagnostics(envelope, stateHome);
    const refused = records.find(
      (entry) => entry["event"] === "note.file.refused",
    );
    expect(refused?.["level"]).toBe("info");
    expect(refused?.["facts"]).toEqual({
      command: "note file",
      outcome: "refused",
      causeCode: "DOMAIN_PRECONDITION_UNMET",
      reason: "wiki-root",
    });
    expect(
      findLeakedCanaries(rawText, [missingFolderCanary, missingWiki]),
    ).toEqual([]);
  });
});

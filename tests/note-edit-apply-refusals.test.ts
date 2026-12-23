import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import type { NoteSurface } from "agent-wiki-core/notes";
import { createObsidianNoteSurface } from "../src/note-surface/obsidian.ts";
import { startPausedFixtureProcess } from "./support/fixture-process.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  readUnfinishedCases,
  snapshotWikiFiles,
} from "./support/note-create.ts";
import {
  defaultNoteEditClockIso,
  makeNoteEditCli,
  makeNoteEditWiki,
  projectSeedNote,
  readPlanFingerprints,
  sha256HexOf,
  writeEditFile,
} from "./support/note-edit-cli.ts";
import { forwardedSurface } from "./support/obsidian-note-surface.ts";
import { testFolder } from "./support/test-folder.ts";

describe("note edit CLI single-condition refusals (S3b)", () => {
  test("refuses both --note and --record together, and refuses neither", async () => {
    const wiki = makeNoteEditWiki();
    const cli = makeNoteEditCli();
    const editFile = writeEditFile({
      headerWrites: [{ name: "serves", value: "Operations" }],
    });

    const both = await cli.inProcess([
      "note",
      "edit",
      "plan",
      "--wiki",
      wiki,
      "--note",
      "wiki/people/ada-mercer.md",
      "--record",
      "person_ada_mercer",
      "--edit-file",
      editFile,
    ]);
    expect(both.kind).toBe("envelope");
    if (both.kind !== "envelope") return;
    expect(both.exitCode, both.envelope.message).toBe(2);
    expect(both.envelope.result.causeCode).toBe("USAGE_INVALID_INVOCATION");

    const neither = await cli.inProcess([
      "note",
      "edit",
      "plan",
      "--wiki",
      wiki,
      "--edit-file",
      editFile,
    ]);
    expect(neither.kind).toBe("envelope");
    if (neither.kind !== "envelope") return;
    expect(neither.exitCode, neither.envelope.message).toBe(3);
    expect(neither.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(neither.envelope.message).toContain("Repair:");
  });

  test("refuses unfiledFolder, familyFreeFolders, path traversal, symlinks, and missing notes", async () => {
    const wiki = makeNoteEditWiki({
      "wiki/inbox/draft.md": projectSeedNote,
      "wiki/free/loose.md": projectSeedNote,
    });
    const outsideFile = join(testFolder("note-edit-outside-"), "outside.md");
    writeFileSync(outsideFile, projectSeedNote, "utf8");
    symlinkSync(outsideFile, join(wiki, "wiki/projects/linked.md"));
    const cli = makeNoteEditCli();
    const editFile = writeEditFile({
      headerWrites: [{ name: "serves", value: "Operations" }],
    });
    const cases: readonly {
      readonly notePath: string;
      readonly expectedSubstring: string;
    }[] = [
      { notePath: "wiki/inbox/draft.md", expectedSubstring: "unfiled folder" },
      { notePath: "wiki/free/loose.md", expectedSubstring: "family-free" },
      {
        notePath: "wiki/projects/../../outside.md",
        expectedSubstring: "Repair:",
      },
      { notePath: "wiki/projects/linked.md", expectedSubstring: "Repair:" },
      {
        notePath: "wiki/projects/does-not-exist.md",
        expectedSubstring: "does not exist",
      },
    ];

    for (const item of cases) {
      const run = await cli.inProcess([
        "note",
        "edit",
        "plan",
        "--wiki",
        wiki,
        "--note",
        item.notePath,
        "--edit-file",
        editFile,
      ]);
      expect(run.kind).toBe("envelope");
      if (run.kind !== "envelope") return;
      expect(run.exitCode, run.envelope.message).toBe(3);
      expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
      expect(run.envelope.message).toContain(item.expectedSubstring);
    }
  });

  test("refuses profile.notes === 'remote' surfaces on both plan and apply", async () => {
    const wiki = makeNoteEditWiki();
    const remoteSurface = () =>
      memoryNoteSurface({ profile: { notes: "remote" } });
    const cli = makeNoteEditCli({ noteSurface: remoteSurface });
    const editFile = writeEditFile({
      headerWrites: [{ name: "serves", value: "Operations" }],
    });
    const baseHex = sha256HexOf(projectSeedNote);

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
    expect(planRun.exitCode, planRun.envelope.message).toBe(3);
    expect(planRun.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(planRun.envelope.message).toContain("whose notes are not files");

    const applyRun = await cli.inProcess([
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
      baseHex,
      "--after-fingerprint",
      baseHex,
    ]);
    expect(applyRun.kind).toBe("envelope");
    if (applyRun.kind !== "envelope") return;
    expect(applyRun.exitCode, applyRun.envelope.message).toBe(3);
    expect(applyRun.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(applyRun.envelope.message).toContain("whose notes are not files");
  });

  test("refuses missing, directory, unreadable, over-limit, invalid UTF-8, BOM, malformed JSON, and invalid schema --edit-file", async () => {
    const wiki = makeNoteEditWiki();
    const cli = makeNoteEditCli();
    const folder = testFolder("note-edit-bad-files-");
    const dirPath = join(folder, "a-directory");
    mkdirSync(dirPath);
    const unreadablePath = join(folder, "unreadable.json");
    writeFileSync(unreadablePath, "{}", "utf8");
    chmodSync(unreadablePath, 0o000);
    const overLimitPath = join(folder, "over-limit.json");
    writeFileSync(
      overLimitPath,
      JSON.stringify({
        headerWrites: [{ name: "serves", value: "a".repeat(256 * 1024 + 10) }],
      }),
      "utf8",
    );
    const invalidUtf8Path = join(folder, "bad-utf8.json");
    writeFileSync(invalidUtf8Path, Uint8Array.from([0xff, 0xfe, 0x00]));
    const bomPath = writeEditFile(
      { headerWrites: [{ name: "serves", value: "Operations" }] },
      { bom: true },
    );
    const malformedJsonPath = writeEditFile("{ not json");
    const emptySchemaPath = writeEditFile({});

    try {
      const badFiles: readonly {
        readonly path: string;
        readonly expectedText: string;
      }[] = [
        { path: join(folder, "missing.json"), expectedText: "missing" },
        { path: dirPath, expectedText: "not-regular" },
        { path: unreadablePath, expectedText: "--edit-file" },
        { path: overLimitPath, expectedText: "over-limit" },
        { path: invalidUtf8Path, expectedText: "invalid-utf8" },
        { path: bomPath, expectedText: "UTF-8 BOM" },
        { path: malformedJsonPath, expectedText: "not valid JSON" },
        { path: emptySchemaPath, expectedText: "neither headerWrites" },
      ];

      for (const item of badFiles) {
        const run = await cli.inProcess([
          "note",
          "edit",
          "plan",
          "--wiki",
          wiki,
          "--note",
          "wiki/projects/garden-shed.md",
          "--edit-file",
          item.path,
        ]);
        expect(run.kind).toBe("envelope");
        if (run.kind !== "envelope") return;
        expect(run.exitCode, run.envelope.message).toBe(3);
        expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
        expect(run.envelope.message).toContain(item.expectedText);
      }
    } finally {
      chmodSync(unreadablePath, 0o600);
    }
  });

  test("refuses invalid archetypes.json when present on disk", async () => {
    const wiki = makeNoteEditWiki();
    writeFileSync(join(wiki, "archetypes.json"), "{ invalid json", "utf8");
    const cli = makeNoteEditCli();
    const editFile = writeEditFile({
      headerWrites: [{ name: "serves", value: "Operations" }],
    });

    const run = await cli.inProcess([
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
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toContain("archetypes.json");
  });

  test("refuses --unattended and WIKI_UNATTENDED before withWikiRootAsync and state.transaction, while WIKI_UNATTENDED='' succeeds", async () => {
    const missingWiki = join(testFolder("note-edit-missing-wiki-"), "absent");
    const editFile = writeEditFile({
      headerWrites: [{ name: "serves", value: "Operations" }],
    });
    const dummyHash = "0".repeat(64);

    const cliFlag = makeNoteEditCli();
    const flagRun = await cliFlag.inProcess([
      "note",
      "edit",
      "apply",
      "--wiki",
      missingWiki,
      "--note",
      "wiki/projects/garden-shed.md",
      "--edit-file",
      editFile,
      "--base-fingerprint",
      dummyHash,
      "--after-fingerprint",
      dummyHash,
      "--unattended",
    ]);
    expect(flagRun.kind).toBe("envelope");
    if (flagRun.kind !== "envelope") return;
    expect(flagRun.exitCode, flagRun.envelope.message).toBe(3);
    expect(flagRun.envelope.result.causeCode).toBe("DOMAIN_OWNER_REQUIRED");

    const cliEnv = makeNoteEditCli({ extraEnv: { WIKI_UNATTENDED: "1" } });
    const envRun = await cliEnv.inProcess([
      "note",
      "edit",
      "apply",
      "--wiki",
      missingWiki,
      "--note",
      "wiki/projects/garden-shed.md",
      "--edit-file",
      editFile,
      "--base-fingerprint",
      dummyHash,
      "--after-fingerprint",
      dummyHash,
    ]);
    expect(envRun.kind).toBe("envelope");
    if (envRun.kind !== "envelope") return;
    expect(envRun.exitCode, envRun.envelope.message).toBe(3);
    expect(envRun.envelope.result.causeCode).toBe("DOMAIN_OWNER_REQUIRED");

    const wiki = makeNoteEditWiki();
    const emptyEnvCli = makeNoteEditCli({ extraEnv: { WIKI_UNATTENDED: "" } });
    const planRun = await emptyEnvCli.inProcess([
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
    const applyRun = await emptyEnvCli.inProcess([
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
    expect(applyRun.kind).toBe("envelope");
    if (applyRun.kind !== "envelope") return;
    expect(applyRun.exitCode, applyRun.envelope.message).toBe(0);
    expect(applyRun.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
  });

  test("forwards AbortSignal to --record resolution and stops cleanly on SIGTERM before transaction without mutating disk or leaving unfinished cases", async () => {
    const wiki = makeNoteEditWiki();
    const stateHome = newStateHome();
    const seenSignals: (AbortSignal | undefined)[] = [];
    const cli = makeNoteEditCli({
      stateHome,
      noteSurface: (mount): NoteSurface => {
        const real = createObsidianNoteSurface(mount);
        return {
          ...forwardedSurface(real),
          list: (options) => {
            seenSignals.push(options?.signal);
            return real.list(options);
          },
        };
      },
    });
    const editFile = writeEditFile({
      headerWrites: [{ name: "serves", value: "Community" }],
    });

    const planRun = await cli.inProcess([
      "note",
      "edit",
      "plan",
      "--wiki",
      wiki,
      "--record",
      "person_ada_mercer",
      "--edit-file",
      editFile,
    ]);
    expect(planRun.kind).toBe("envelope");
    if (planRun.kind !== "envelope") return;
    expect(planRun.exitCode, planRun.envelope.message).toBe(0);
    expect(seenSignals.length).toBe(1);
    expect(seenSignals[0]).toBeInstanceOf(AbortSignal);
    const planFields = readPlanFingerprints(planRun.envelope.result.data);

    const before = snapshotWikiFiles(wiki);
    const paused = await startPausedFixtureProcess({
      script: "crash-consumer-cli.ts",
      argv: [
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
      ],
      env: {
        XDG_STATE_HOME: stateHome,
        FIXTURE_PAUSE_AT: "before-transaction",
        FIXTURE_WIKI_FAMILY_CLOCK: defaultNoteEditClockIso,
      },
      barrier: "paused before transaction",
    });
    await paused.stop();

    expect(snapshotWikiFiles(wiki)).toEqual(before);
    expect(await readUnfinishedCases(cli)).toEqual([]);
  });

  test("refuses malformed fingerprints and mismatched --after-fingerprint without modifying disk", async () => {
    const wiki = makeNoteEditWiki();
    const cli = makeNoteEditCli();
    const editFile = writeEditFile({
      headerWrites: [{ name: "serves", value: "Operations" }],
    });
    const baseHex = sha256HexOf(projectSeedNote);
    const before = snapshotWikiFiles(wiki);

    const badFormat = await cli.inProcess([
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
      "not-a-sha256",
      "--after-fingerprint",
      baseHex,
    ]);
    expect(badFormat.kind).toBe("envelope");
    if (badFormat.kind !== "envelope") return;
    expect(badFormat.exitCode, badFormat.envelope.message).toBe(3);
    expect(badFormat.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(badFormat.envelope.message).toContain("64-character lowercase hex");

    const mismatchedAfter = await cli.inProcess([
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
      baseHex,
      "--after-fingerprint",
      "f".repeat(64),
    ]);
    expect(mismatchedAfter.kind).toBe("envelope");
    if (mismatchedAfter.kind !== "envelope") return;
    expect(mismatchedAfter.exitCode, mismatchedAfter.envelope.message).toBe(3);
    expect(mismatchedAfter.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(mismatchedAfter.envelope.message).toContain(
      "does not match --after-fingerprint",
    );
    expect(snapshotWikiFiles(wiki)).toEqual(before);
  });
});

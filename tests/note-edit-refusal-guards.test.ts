import { describe, expect, test } from "bun:test";
import { chmodSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { NoteSurface } from "agent-wiki-core/notes";
import { createObsidianNoteSurface } from "../src/note-surface/obsidian.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  readUnfinishedCases,
  snapshotWikiFiles,
} from "./support/note-create.ts";
import {
  makeNoteEditCli,
  makeNoteEditWiki,
  readPlanFingerprints,
  writeEditFile,
} from "./support/note-edit-cli.ts";
import { forwardedSurface } from "./support/obsidian-note-surface.ts";
import { testFolder } from "./support/test-folder.ts";

describe("note edit unreadable table files and abort-before-transaction refusals", () => {
  test("refuses unreadable archetypes.json with DOMAIN_PRECONDITION_UNMET and Repair on plan and apply", async () => {
    const wiki = makeNoteEditWiki();
    const archetypesPath = join(wiki, "archetypes.json");
    writeFileSync(
      archetypesPath,
      JSON.stringify({ formatVersion: 1, archetypes: {} }),
      "utf8",
    );
    const stateHome = newStateHome();
    const cli = makeNoteEditCli({ stateHome });
    const editFile = writeEditFile({
      headerWrites: [{ name: "serves", value: "Operations" }],
    });

    const readablePlan = await cli.inProcess([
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
    expect(readablePlan.kind).toBe("envelope");
    if (readablePlan.kind !== "envelope") return;
    expect(readablePlan.exitCode, readablePlan.envelope.message).toBe(0);
    const planFields = readPlanFingerprints(readablePlan.envelope.result.data);
    const before = snapshotWikiFiles(wiki);

    chmodSync(archetypesPath, 0o000);
    try {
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
      expect(planRun.envelope.result.causeCode).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );
      expect(planRun.envelope.message).toContain("archetypes.json");
      expect(planRun.envelope.message).toContain("Repair:");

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
        planFields.baseFingerprint,
        "--after-fingerprint",
        planFields.afterFingerprint,
      ]);
      expect(applyRun.kind).toBe("envelope");
      if (applyRun.kind !== "envelope") return;
      expect(applyRun.exitCode, applyRun.envelope.message).toBe(3);
      expect(applyRun.envelope.result.causeCode).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );
      expect(applyRun.envelope.message).toContain("archetypes.json");
      expect(applyRun.envelope.message).toContain("Repair:");
    } finally {
      chmodSync(archetypesPath, 0o644);
    }

    expect(snapshotWikiFiles(wiki)).toEqual(before);
    expect(await readUnfinishedCases(cli)).toEqual([]);
  });

  test("refuses unreadable family-table.json with DOMAIN_PRECONDITION_UNMET and Repair on plan and apply", async () => {
    const wiki = makeNoteEditWiki();
    const familyTablePath = join(wiki, "family-table.json");
    const stateHome = newStateHome();
    const cli = makeNoteEditCli({ stateHome });
    const editFile = writeEditFile({
      headerWrites: [{ name: "serves", value: "Operations" }],
    });

    const readablePlan = await cli.inProcess([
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
    expect(readablePlan.kind).toBe("envelope");
    if (readablePlan.kind !== "envelope") return;
    expect(readablePlan.exitCode, readablePlan.envelope.message).toBe(0);
    const planFields = readPlanFingerprints(readablePlan.envelope.result.data);
    const before = snapshotWikiFiles(wiki);

    chmodSync(familyTablePath, 0o000);
    try {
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
      expect(planRun.envelope.result.causeCode).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );
      expect(planRun.envelope.message).toContain("family-table.json");
      expect(planRun.envelope.message).toContain("Repair:");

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
        planFields.baseFingerprint,
        "--after-fingerprint",
        planFields.afterFingerprint,
      ]);
      expect(applyRun.kind).toBe("envelope");
      if (applyRun.kind !== "envelope") return;
      expect(applyRun.exitCode, applyRun.envelope.message).toBe(3);
      expect(applyRun.envelope.result.causeCode).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );
      expect(applyRun.envelope.message).toContain("family-table.json");
      expect(applyRun.envelope.message).toContain("Repair:");
    } finally {
      chmodSync(familyTablePath, 0o644);
    }

    expect(snapshotWikiFiles(wiki)).toEqual(before);
    expect(await readUnfinishedCases(cli)).toEqual([]);
  });

  test("refuses invalid UTF-8 and symlink archetypes.json with DOMAIN_PRECONDITION_UNMET and Repair", async () => {
    const cli = makeNoteEditCli();
    const editFile = writeEditFile({
      headerWrites: [{ name: "serves", value: "Operations" }],
    });

    const badUtf8Wiki = makeNoteEditWiki();
    writeFileSync(
      join(badUtf8Wiki, "archetypes.json"),
      Uint8Array.from([0xff, 0xfe, 0x00]),
    );
    const badUtf8Run = await cli.inProcess([
      "note",
      "edit",
      "plan",
      "--wiki",
      badUtf8Wiki,
      "--note",
      "wiki/projects/garden-shed.md",
      "--edit-file",
      editFile,
    ]);
    expect(badUtf8Run.kind).toBe("envelope");
    if (badUtf8Run.kind !== "envelope") return;
    expect(badUtf8Run.exitCode, badUtf8Run.envelope.message).toBe(3);
    expect(badUtf8Run.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(badUtf8Run.envelope.message).toContain("not valid UTF-8");
    expect(badUtf8Run.envelope.message).toContain("Repair:");

    const linkedWiki = makeNoteEditWiki();
    const outsideTable = join(testFolder("note-edit-outside-table-"), "a.json");
    writeFileSync(
      outsideTable,
      JSON.stringify({ formatVersion: 1, archetypes: {} }),
      "utf8",
    );
    symlinkSync(outsideTable, join(linkedWiki, "archetypes.json"));
    const linkedRun = await cli.inProcess([
      "note",
      "edit",
      "plan",
      "--wiki",
      linkedWiki,
      "--note",
      "wiki/projects/garden-shed.md",
      "--edit-file",
      editFile,
    ]);
    expect(linkedRun.kind).toBe("envelope");
    if (linkedRun.kind !== "envelope") return;
    expect(linkedRun.exitCode, linkedRun.envelope.message).toBe(3);
    expect(linkedRun.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(linkedRun.envelope.message).toContain("Repair:");
  });

  test("refuses note edit apply with DOMAIN_PRECONDITION_UNMET when AbortSignal aborts before starting the transaction", async () => {
    const wiki = makeNoteEditWiki();
    const stateHome = newStateHome();
    const controller = new AbortController();
    let abortAfterList = false;
    const cli = makeNoteEditCli({
      stateHome,
      noteSurface: (mount): NoteSurface => {
        const real = createObsidianNoteSurface(mount);
        return {
          ...forwardedSurface(real),
          list: async function* listAndAbort(options) {
            for await (const entry of real.list(options)) {
              yield entry;
            }
            if (abortAfterList) {
              controller.abort();
            }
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
    const planFields = readPlanFingerprints(planRun.envelope.result.data);
    const before = snapshotWikiFiles(wiki);

    abortAfterList = true;
    const aborted = await cli.executeWithSignal({
      identity: "fixture-wiki.note.edit.apply",
      argv: [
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
      signal: controller.signal,
    });
    expect(aborted.ok).toBe(true);
    if (!aborted.ok) return;
    expect(aborted.value.result.exitCode, aborted.value.message).toBe(3);
    expect(aborted.value.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(aborted.value.message).toContain(
      "aborted before starting the transaction",
    );
    expect(aborted.value.message).toContain("Repair:");
    expect(snapshotWikiFiles(wiki)).toEqual(before);
    expect(await readUnfinishedCases(cli)).toEqual([]);
  });

  test("refuses note edit apply with DOMAIN_PRECONDITION_UNMET when given an already-aborted AbortSignal", async () => {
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
    const before = snapshotWikiFiles(wiki);

    const controller = new AbortController();
    controller.abort();
    const aborted = await cli.executeWithSignal({
      identity: "fixture-wiki.note.edit.apply",
      argv: [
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
      signal: controller.signal,
    });
    expect(aborted.ok).toBe(true);
    if (!aborted.ok) return;
    expect(aborted.value.result.exitCode, aborted.value.message).toBe(3);
    expect(aborted.value.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(aborted.value.message).toContain("aborted");
    expect(aborted.value.message).toContain("Repair:");
    expect(snapshotWikiFiles(wiki)).toEqual(before);
    expect(await readUnfinishedCases(cli)).toEqual([]);
  });

  test("validates --edit-file before returning already-landed unchanged on note edit apply", async () => {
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
    expect(planRun.exitCode, planRun.envelope.message).toBe(0);
    const planFields = readPlanFingerprints(planRun.envelope.result.data);

    const firstApply = await cli.inProcess([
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
    expect(firstApply.kind).toBe("envelope");
    if (firstApply.kind !== "envelope") return;
    expect(firstApply.exitCode, firstApply.envelope.message).toBe(0);
    const afterLanded = snapshotWikiFiles(wiki);

    const positiveApply = await cli.inProcess([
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
    expect(positiveApply.kind).toBe("envelope");
    if (positiveApply.kind !== "envelope") return;
    expect(positiveApply.exitCode, positiveApply.envelope.message).toBe(0);
    expect({
      causeCode: positiveApply.envelope.result.causeCode,
      status: readPlanFingerprints(positiveApply.envelope.result.data).status,
    }).toEqual({
      causeCode: "SUCCESS_COMPLETED",
      status: "unchanged",
    });

    const missingEditFile = join(
      testFolder("note-edit-already-landed-missing-"),
      "missing.json",
    );
    const missingRun = await cli.inProcess([
      "note",
      "edit",
      "apply",
      "--wiki",
      wiki,
      "--note",
      "wiki/projects/garden-shed.md",
      "--edit-file",
      missingEditFile,
      "--base-fingerprint",
      planFields.baseFingerprint,
      "--after-fingerprint",
      planFields.afterFingerprint,
    ]);
    expect(missingRun.kind).toBe("envelope");
    if (missingRun.kind !== "envelope") return;
    expect(missingRun.exitCode, missingRun.envelope.message).toBe(3);
    expect(missingRun.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(missingRun.envelope.message).toContain("missing");
    expect(missingRun.envelope.message).toContain("Repair:");

    const malformedEditFile = writeEditFile("{ not json");
    const malformedRun = await cli.inProcess([
      "note",
      "edit",
      "apply",
      "--wiki",
      wiki,
      "--note",
      "wiki/projects/garden-shed.md",
      "--edit-file",
      malformedEditFile,
      "--base-fingerprint",
      planFields.baseFingerprint,
      "--after-fingerprint",
      planFields.afterFingerprint,
    ]);
    expect(malformedRun.kind).toBe("envelope");
    if (malformedRun.kind !== "envelope") return;
    expect(malformedRun.exitCode, malformedRun.envelope.message).toBe(3);
    expect(malformedRun.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(malformedRun.envelope.message).toContain("not valid JSON");
    expect(malformedRun.envelope.message).toContain("Repair:");

    expect(snapshotWikiFiles(wiki)).toEqual(afterLanded);
    expect(await readUnfinishedCases(cli)).toEqual([]);
  });
});

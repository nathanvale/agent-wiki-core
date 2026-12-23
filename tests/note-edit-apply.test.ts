import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { expectCleanWikiChecks } from "./support/note-create.ts";
import {
  makeNoteEditCli,
  makeNoteEditWiki,
  personSeedNote,
  projectSeedNote,
  readPlanFingerprints,
  sha256HexOf,
  writeEditFile,
} from "./support/note-edit-cli.ts";
import {
  findLeakedCanaries,
  readInProcessDiagnostics,
} from "./support/note-write-diagnostics.ts";
import { expectNoLeak, expectPlainCovers } from "./support/output-checks.ts";
import { root, spawnCliPlain } from "./support/wiki.ts";

const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");

describe("note edit plan and apply happy paths (S3a)", () => {
  test("plans and applies combined header + section edits via --note, passes family check, and writes clean diagnostics", async () => {
    const fixedClockIso = "2026-12-14T12:00:00.000Z";
    const wiki = makeNoteEditWiki();
    const stateHome = newStateHome();
    const cli = makeNoteEditCli({
      stateHome,
      calendar: { timeZone: "UTC", clock: () => new Date(fixedClockIso) },
    });
    const editFile = writeEditFile({
      headerWrites: [
        { name: "serves", value: "Operations" },
        { name: "area", value: true },
        { name: "active_project_limit", value: 5 },
        { name: "updated", value: "2026-12-14" },
      ],
      sectionLineEdits: [
        {
          kind: "append",
          section: "Links",
          line: "- [Cedar Lumber](./garden-shed.md)",
          createIfMissing: true,
        },
        {
          kind: "replace",
          section: "Overview",
          matchLine: "- Old line to replace.",
          nextLine: "- Replacement framing step.",
        },
        {
          kind: "remove",
          section: "Overview",
          matchLine: "- Old line to remove.",
        },
      ],
    });
    const expectedText = [
      "---",
      "family: project",
      'title: "Garden Shed"',
      'summary: "Build a cedar garden shed."',
      'created: "2026-10-01"',
      "tags: [example-wiki]",
      "status: seed",
      "updated: 2026-12-14",
      "serves: Operations",
      "area: true",
      "active_project_limit: 5",
      "---",
      "",
      "## Overview",
      "",
      "- Frame the cedar roof.",
      "- Replacement framing step.",
      "",
      "## Links",
      "",
      "- [Cedar Lumber](./garden-shed.md)",
      "",
      "## Notes",
      "",
      "- Untouched PRIVATE_CANARY_BODY_ALPHA note.",
      "",
    ].join("\n");
    const expectedBase = sha256HexOf(projectSeedNote);
    const expectedAfter = sha256HexOf(expectedText);

    const planned = await cli.inProcess([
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
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    expect(planned.exitCode, planned.envelope.message).toBe(0);
    expect(planned.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
    const planFields = readPlanFingerprints(planned.envelope.result.data);
    expect(planFields).toEqual({
      notePath: "wiki/projects/garden-shed.md",
      status: "ready",
      baseFingerprint: expectedBase,
      afterFingerprint: expectedAfter,
    });
    expect(
      readFileSync(join(wiki, "wiki/projects/garden-shed.md"), "utf8"),
    ).toBe(projectSeedNote);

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
    expect(applied.exitCode, applied.envelope.message).toBe(0);
    expect(applied.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(readPlanFingerprints(applied.envelope.result.data)).toEqual({
      notePath: "wiki/projects/garden-shed.md",
      status: "updated",
      baseFingerprint: expectedBase,
      afterFingerprint: expectedAfter,
    });
    expect(
      readFileSync(join(wiki, "wiki/projects/garden-shed.md"), "utf8"),
    ).toBe(expectedText);

    const diag = readInProcessDiagnostics(
      applied.envelope.diagnostics,
      stateHome,
    );
    expect(
      findLeakedCanaries(diag.rawText, [
        "PRIVATE_CANARY_BODY_ALPHA",
        "Cedar Lumber",
        "Replacement framing step",
      ]),
    ).toEqual([]);
    await expectCleanWikiChecks(cli, wiki);
  });

  test("plans and applies edits via --record, resolves canonical path, and passes family check", async () => {
    const wiki = makeNoteEditWiki();
    const cli = makeNoteEditCli();
    const editFile = writeEditFile({
      headerWrites: [
        { name: "serves", value: "Community" },
        { name: "updated", value: "2026-12-14" },
      ],
      sectionLineEdits: [
        {
          kind: "append",
          section: "My notes",
          line: "- Shared spare saw blades.",
        },
      ],
    });
    const expectedText = [
      "---",
      "family: person",
      'summary: "Ada coordinates the tool shed."',
      'created: "2026-10-01"',
      "tags: [example-wiki]",
      "record_id: person_ada_mercer",
      "status: active",
      "updated: 2026-12-14",
      "serves: Community",
      "---",
      "",
      "## Relationship",
      "",
      "## My notes",
      "",
      "- Met at the shed workshop.",
      "- Untouched PRIVATE_CANARY_PERSON_BETA note.",
      "- Shared spare saw blades.",
      "",
    ].join("\n");
    const expectedBase = sha256HexOf(personSeedNote);
    const expectedAfter = sha256HexOf(expectedText);

    const planned = await cli.inProcess([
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
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    expect(planned.exitCode, planned.envelope.message).toBe(0);
    const planFields = readPlanFingerprints(planned.envelope.result.data);
    expect(planFields).toEqual({
      notePath: "wiki/people/ada-mercer.md",
      status: "ready",
      baseFingerprint: expectedBase,
      afterFingerprint: expectedAfter,
    });

    const applied = await cli.inProcess([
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
      expectedBase,
      "--after-fingerprint",
      expectedAfter,
    ]);
    expect(applied.kind).toBe("envelope");
    if (applied.kind !== "envelope") return;
    expect(applied.exitCode, applied.envelope.message).toBe(0);
    expect(applied.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(readFileSync(join(wiki, "wiki/people/ada-mercer.md"), "utf8")).toBe(
      expectedText,
    );
    await expectCleanWikiChecks(cli, wiki);
  });

  test("returns afterFingerprint equal to baseFingerprint on unchanged plan and applies idempotently", async () => {
    const wiki = makeNoteEditWiki();
    const cli = makeNoteEditCli();
    const editFile = writeEditFile({
      headerWrites: [{ name: "status", value: "seed" }],
    });
    const baseHex = sha256HexOf(projectSeedNote);

    const planned = await cli.inProcess([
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
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    expect(planned.exitCode, planned.envelope.message).toBe(0);
    expect(planned.envelope.result.data).toEqual({
      notePath: "wiki/projects/garden-shed.md",
      status: "unchanged",
      baseFingerprint: baseHex,
      afterFingerprint: baseHex,
      headerChanges: [],
      sectionChanges: [],
    });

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
      baseHex,
      "--after-fingerprint",
      baseHex,
    ]);
    expect(applied.kind).toBe("envelope");
    if (applied.kind !== "envelope") return;
    expect(applied.exitCode, applied.envelope.message).toBe(0);
    expect(applied.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(applied.envelope.result.data).toEqual({
      notePath: "wiki/projects/garden-shed.md",
      status: "unchanged",
      baseFingerprint: baseHex,
      afterFingerprint: baseHex,
      headerChanges: [],
      sectionChanges: [],
    });
    expect(
      readFileSync(join(wiki, "wiki/projects/garden-shed.md"), "utf8"),
    ).toBe(projectSeedNote);
  });

  test("real-process plain output covers plan and apply JSON fields and leaks no untouched PRIVATE_CANARY secrets", async () => {
    const fixedClockIso = "2026-12-14T12:00:00.000Z";
    const wiki = makeNoteEditWiki();
    const stateHome = newStateHome();
    const cli = makeNoteEditCli({
      stateHome,
      calendar: { timeZone: "UTC", clock: () => new Date(fixedClockIso) },
    });
    const editFile = writeEditFile({
      headerWrites: [{ name: "serves", value: "Garden" }],
      sectionLineEdits: [
        {
          kind: "append",
          section: "Overview",
          line: "- Paint the door.",
        },
      ],
    });
    const planArgs = [
      "note",
      "edit",
      "plan",
      "--wiki",
      wiki,
      "--note",
      "wiki/projects/garden-shed.md",
      "--edit-file",
      editFile,
    ];
    const planJson = await cli.inProcess(planArgs);
    expect(planJson.kind).toBe("envelope");
    if (planJson.kind !== "envelope") return;
    expect(planJson.exitCode, planJson.envelope.message).toBe(0);
    const planFields = readPlanFingerprints(planJson.envelope.result.data);

    const planPlain = spawnCliPlain(consumerCliPath, planArgs, {
      extraEnv: {
        XDG_STATE_HOME: stateHome,
        FIXTURE_WIKI_INGESTION: "on",
        FIXTURE_WIKI_FAMILY_CLOCK: fixedClockIso,
      },
    });
    expect(planPlain.exitCode, planPlain.stderr).toBe(0);
    expectPlainCovers(planJson.envelope.result.data, planPlain.stdout, {
      omit: ["sectionChanges[].createdSection"],
      allowPlainLines: [/^Diagnostics: .+\.jsonl$/],
      context: "note edit plan plain",
    });
    expectNoLeak(
      planPlain.stdout,
      ["PRIVATE_CANARY_BODY_ALPHA", "PRIVATE_CANARY_PERSON_BETA"],
      { context: "note edit plan plain" },
    );

    const applyArgs = [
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
    ];
    const applyPlain = spawnCliPlain(consumerCliPath, applyArgs, {
      extraEnv: {
        XDG_STATE_HOME: stateHome,
        FIXTURE_WIKI_INGESTION: "on",
        FIXTURE_WIKI_FAMILY_CLOCK: fixedClockIso,
      },
    });
    expect(applyPlain.exitCode, applyPlain.stderr).toBe(0);
    expectPlainCovers(
      {
        notePath: "wiki/projects/garden-shed.md",
        status: "updated",
        baseFingerprint: planFields.baseFingerprint,
        afterFingerprint: planFields.afterFingerprint,
        headerChanges: [
          { kind: "add", name: "serves", after: "Garden" },
          {
            kind: "update",
            name: "updated",
            before: "2026-10-01",
            after: "2026-12-14",
          },
        ],
        sectionChanges: [
          {
            kind: "append",
            section: "Overview",
            line: "- Paint the door.",
            createdSection: false,
          },
        ],
      },
      applyPlain.stdout,
      {
        omit: ["sectionChanges[].createdSection"],
        allowPlainLines: [/^Diagnostics: .+\.jsonl$/],
        context: "note edit apply plain",
      },
    );
    expectNoLeak(
      applyPlain.stdout,
      ["PRIVATE_CANARY_BODY_ALPHA", "PRIVATE_CANARY_PERSON_BETA"],
      { context: "note edit apply plain" },
    );
  });
});

import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseFrontmatterBlock } from "./support/family-render-fixtures.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  createNoteCli,
  createWikiTable,
  expectCleanWikiChecks,
  noteFileArgs,
  snapshotWikiFiles,
} from "./support/note-create.ts";
import { fixedTestDay } from "./support/seal-check.ts";

const plannedProjectInInbox = [
  "---",
  "family: project",
  'title: "Field Guide"',
  'summary: "Field Guide"',
  `created: "${fixedTestDay}"`,
  "tags: [example-wiki]",
  "status: seed",
  `updated: "${fixedTestDay}"`,
  "---",
  "",
  "## Purpose",
  "",
  "Already filed bytes sitting in the unfiled folder.",
  "",
].join("\n");

describe("note file target-equals-source refusal", () => {
  test("refuses filing a note onto its own source path when family folder matches unfiledFolder and leaves all files unchanged", async () => {
    const sameFolderTable = {
      ...createWikiTable,
      families: createWikiTable.families.map((entry) =>
        entry.family === "project"
          ? { ...entry, folder: "wiki/inbox/" }
          : entry,
      ),
    };
    const wiki = familyWikiFixture({
      table: sameFolderTable,
      notes: { "wiki/inbox/field-guide.md": plannedProjectInInbox },
    });
    const before = snapshotWikiFiles(wiki);
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/field-guide.md", "project"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toBe(
      'Planned target "wiki/inbox/field-guide.md" is the same file as unfiled note "wiki/inbox/field-guide.md". Repair: set family "project" folder in family-table.json to a folder outside the unfiled folder or change the note title, then run note file again.',
    );
    expect(snapshotWikiFiles(wiki)).toEqual(before);
  });

  test("refuses filing onto the same rooted file when family folder uses a trailing-slash variant", async () => {
    const trailingSlashTable = {
      ...createWikiTable,
      families: createWikiTable.families.map((entry) =>
        entry.family === "project"
          ? { ...entry, folder: "wiki/inbox//" }
          : entry,
      ),
    };
    const wiki = familyWikiFixture({
      table: trailingSlashTable,
      notes: { "wiki/inbox/field-guide.md": plannedProjectInInbox },
    });
    const before = snapshotWikiFiles(wiki);
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/field-guide.md", "project"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toBe(
      'Planned target "wiki/inbox/field-guide.md" is the same file as unfiled note "wiki/inbox/field-guide.md". Repair: set family "project" folder in family-table.json to a folder outside the unfiled folder or change the note title, then run note file again.',
    );
    expect(snapshotWikiFiles(wiki)).toEqual(before);
  });
});

describe("note file unterminated header refusal", () => {
  test("refuses an unfiled note whose front matter starts with --- without a closing --- line and leaves all files unchanged", async () => {
    const unterminatedNote = [
      "---",
      'title: "Field Guide"',
      "status: seed",
      "",
      "Body text after unterminated header.",
      "",
    ].join("\n");
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: { "wiki/inbox/unterminated.md": unterminatedNote },
    });
    const before = snapshotWikiFiles(wiki);
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/unterminated.md", "project"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toBe(
      'Unfiled note "wiki/inbox/unterminated.md" has invalid header fields: front matter starts with --- without a closing --- line. Repair: fix the header fields between --- lines in wiki/inbox/unterminated.md and run note file again.',
    );
    expect(snapshotWikiFiles(wiki)).toEqual(before);
  });

  test("continues to file an unfiled note that genuinely has no header", async () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/no-header.md":
          "# Plain Field Guide\n\nBody without front matter.\n",
      },
    });
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/no-header.md", "project"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(run.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(existsSync(join(wiki, "wiki/inbox/no-header.md"))).toBe(false);
    expect(
      readFileSync(join(wiki, "wiki/projects/plain-field-guide.md"), "utf8"),
    ).toContain("Body without front matter.");
    await expectCleanWikiChecks(cli, wiki);
  });
});

describe("note file dated-title leading ISO day recovery", () => {
  test("recovers on a later day when a dated-title note title begins with an ISO day and matches the non-repeated file name", async () => {
    const unfiledNote =
      "# 2026-06-15 Field Guide\n\n## Site\n\nNorth crossing.\n";
    const dayOneFiled = [
      "---",
      "family: study",
      'title: "2026-06-15 Field Guide"',
      'summary: "2026-06-15 Field Guide"',
      `created: "${fixedTestDay}"`,
      "tags: [example-wiki]",
      "variant: field",
      "status: seed",
      "---",
      "",
      "# 2026-06-15 Field Guide",
      "",
      "## Site",
      "",
      "North crossing.",
      "",
    ].join("\n");
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/field-guide.md": unfiledNote,
        "wiki/studies/2026-06-15-field-guide.md": dayOneFiled,
      },
    });
    const laterCli = createNoteCli(
      newStateHome(),
      () => new Date("2026-06-16T12:00:00Z"),
    );

    const repeat = await laterCli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/field-guide.md", "study", "field"),
    );

    expect(repeat.kind).toBe("envelope");
    if (repeat.kind !== "envelope") return;
    expect(repeat.exitCode, repeat.envelope.message).toBe(0);
    expect(repeat.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(existsSync(join(wiki, "wiki/inbox/field-guide.md"))).toBe(false);
    expect(
      existsSync(
        join(wiki, "wiki/studies/2026-06-16-2026-06-15-field-guide.md"),
      ),
    ).toBe(false);
    expect(
      readFileSync(
        join(wiki, "wiki/studies/2026-06-15-field-guide.md"),
        "utf8",
      ),
    ).toBe(dayOneFiled);
    await expectCleanWikiChecks(laterCli, wiki);
  });
});

describe("note file non-finite header numbers", () => {
  test("preserves .inf, -.inf and .nan at top level, in lists and in nested mappings across filing", async () => {
    const unfiledNote = [
      "---",
      'title: "Limit Probe"',
      "hi: .inf",
      "lo: -.inf",
      "missing_num: .nan",
      "bounds: [.inf, -.inf, .nan]",
      "metrics: {upper: .inf, lower: -.inf, sample: .nan}",
      "---",
      "",
      "## Notes",
      "",
      "Check non-finite YAML numbers.",
      "",
    ].join("\n");
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: { "wiki/inbox/limit-probe.md": unfiledNote },
    });
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/limit-probe.md", "project"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(run.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(existsSync(join(wiki, "wiki/inbox/limit-probe.md"))).toBe(false);

    const content = readFileSync(
      join(wiki, "wiki/projects/limit-probe.md"),
      "utf8",
    );
    const parsed = parseFrontmatterBlock(content);
    expect(parsed["hi"]).toBe(Number.POSITIVE_INFINITY);
    expect(parsed["lo"]).toBe(Number.NEGATIVE_INFINITY);
    expect(Number.isNaN(parsed["missing_num"])).toBe(true);
    expect(Array.isArray(parsed["bounds"])).toBe(true);
    if (Array.isArray(parsed["bounds"])) {
      expect(parsed["bounds"][0]).toBe(Number.POSITIVE_INFINITY);
      expect(parsed["bounds"][1]).toBe(Number.NEGATIVE_INFINITY);
      expect(Number.isNaN(parsed["bounds"][2])).toBe(true);
    }
    const metrics = parsed["metrics"];
    expect(typeof metrics).toBe("object");
    expect(metrics).not.toBeNull();
    if (typeof metrics === "object" && metrics !== null) {
      const entries = new Map<string, unknown>(Object.entries(metrics));
      expect(entries.get("upper")).toBe(Number.POSITIVE_INFINITY);
      expect(entries.get("lower")).toBe(Number.NEGATIVE_INFINITY);
      expect(Number.isNaN(entries.get("sample"))).toBe(true);
    }
    await expectCleanWikiChecks(cli, wiki);
  });
});

describe("note file quoted record_id key", () => {
  test("keeps a valid quoted record_id on families that require or allow it, and derives when quoted record_id is null", async () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/ada.md": [
          "---",
          'title: "Ada Lovelace"',
          '"record_id": person_ada_custom',
          "---",
          "",
          "## Context",
          "",
          "Analytical engine notes.",
          "",
        ].join("\n"),
        "wiki/inbox/field-guide.md": [
          "---",
          'title: "Field Guide"',
          '"record_id": project_custom_one',
          "---",
          "",
          "## Purpose",
          "",
          "Keep quoted record_id on project.",
          "",
        ].join("\n"),
        "wiki/inbox/grace.md": [
          "---",
          'title: "Grace Hopper"',
          '"record_id": null',
          "---",
          "",
          "## Context",
          "",
          "Compiler notes.",
          "",
        ].join("\n"),
      },
    });
    const cli = createNoteCli();

    const personRun = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/ada.md", "person"),
    );
    expect(personRun.kind).toBe("envelope");
    if (personRun.kind !== "envelope") return;
    expect(personRun.exitCode, personRun.envelope.message).toBe(0);
    expect(
      parseFrontmatterBlock(
        readFileSync(join(wiki, "wiki/people/ada-lovelace.md"), "utf8"),
      )["record_id"],
    ).toBe("person_ada_custom");

    const projectRun = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/field-guide.md", "project"),
    );
    expect(projectRun.kind).toBe("envelope");
    if (projectRun.kind !== "envelope") return;
    expect(projectRun.exitCode, projectRun.envelope.message).toBe(0);
    expect(
      parseFrontmatterBlock(
        readFileSync(join(wiki, "wiki/projects/field-guide.md"), "utf8"),
      )["record_id"],
    ).toBe("project_custom_one");

    const nullIdRun = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/grace.md", "person"),
    );
    expect(nullIdRun.kind).toBe("envelope");
    if (nullIdRun.kind !== "envelope") return;
    expect(nullIdRun.exitCode, nullIdRun.envelope.message).toBe(0);
    expect(
      parseFrontmatterBlock(
        readFileSync(join(wiki, "wiki/people/grace-hopper.md"), "utf8"),
      )["record_id"],
    ).toBe("person_grace_hopper");

    await expectCleanWikiChecks(cli, wiki);
  });

  test("refuses non-string and malformed quoted record_id values and leaves all files unchanged", async () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/non-string-id.md": [
          "---",
          'title: "Ada Lovelace"',
          '"record_id": 12345',
          "---",
          "",
          "## Context",
          "",
          "Numeric record_id.",
          "",
        ].join("\n"),
        "wiki/inbox/malformed-id.md": [
          "---",
          'title: "Ada Lovelace"',
          '"record_id": "BAD_ID"',
          "---",
          "",
          "## Context",
          "",
          "Malformed record_id.",
          "",
        ].join("\n"),
      },
    });
    const before = snapshotWikiFiles(wiki);
    const cli = createNoteCli();

    const nonStringRun = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/non-string-id.md", "person"),
    );
    expect(nonStringRun.kind).toBe("envelope");
    if (nonStringRun.kind !== "envelope") return;
    expect(nonStringRun.exitCode, nonStringRun.envelope.message).toBe(3);
    expect(nonStringRun.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(nonStringRun.envelope.message).toBe(
      'Unfiled note "wiki/inbox/non-string-id.md" has a non-string record_id header field. Repair: set record_id to a valid record ID string or remove it in wiki/inbox/non-string-id.md and run note file again.',
    );

    const malformedRun = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/malformed-id.md", "person"),
    );
    expect(malformedRun.kind).toBe("envelope");
    if (malformedRun.kind !== "envelope") return;
    expect(malformedRun.exitCode, malformedRun.envelope.message).toBe(3);
    expect(malformedRun.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(malformedRun.envelope.message).toBe(
      'Record ID "BAD_ID" is malformed: expected lower-case letters and digits in two or more runs joined by single underscores. Repair: fix or remove record_id in wiki/inbox/malformed-id.md and run note file again.',
    );
    expect(snapshotWikiFiles(wiki)).toEqual(before);
  });
});

describe("note file person summary rule", () => {
  test("refuses a supplied person summary that fails the first-word rule and accepts one that matches", async () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/ada-bad-summary.md": [
          "---",
          'title: "Ada Lovelace"',
          'summary: "Met at the conference"',
          "---",
          "",
          "## Context",
          "",
          "Notes on Ada.",
          "",
        ].join("\n"),
        "wiki/inbox/ada-good-summary.md": [
          "---",
          'title: "Ada Lovelace"',
          'summary: "Ada met at the conference"',
          "---",
          "",
          "## Context",
          "",
          "Notes on Ada.",
          "",
        ].join("\n"),
      },
    });
    const before = snapshotWikiFiles(wiki);
    const cli = createNoteCli();

    const refused = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/ada-bad-summary.md", "person"),
    );
    expect(refused.kind).toBe("envelope");
    if (refused.kind !== "envelope") return;
    expect(refused.exitCode, refused.envelope.message).toBe(3);
    expect(refused.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(refused.envelope.message).toBe(
      'Unfiled note "wiki/inbox/ada-bad-summary.md" has a summary that does not match the person family rule. Repair: change summary to start with the expected first word or remove it in wiki/inbox/ada-bad-summary.md, then run note file again.',
    );
    expect(snapshotWikiFiles(wiki)).toEqual(before);

    const accepted = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/ada-good-summary.md", "person"),
    );
    expect(accepted.kind).toBe("envelope");
    if (accepted.kind !== "envelope") return;
    expect(accepted.exitCode, accepted.envelope.message).toBe(0);
    expect(accepted.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(
      parseFrontmatterBlock(
        readFileSync(join(wiki, "wiki/people/ada-lovelace.md"), "utf8"),
      )["summary"],
    ).toBe("Ada met at the conference");
    await expectCleanWikiChecks(cli, wiki);
  });
});

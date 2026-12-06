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
    expect(run.exitCode).toBe(3);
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
    expect(run.exitCode).toBe(3);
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
    expect(run.exitCode).toBe(3);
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
    expect(typeof metrics === "object" && metrics !== null).toBe(true);
    if (typeof metrics === "object" && metrics !== null) {
      const entries = new Map<string, unknown>(Object.entries(metrics));
      expect(entries.get("upper")).toBe(Number.POSITIVE_INFINITY);
      expect(entries.get("lower")).toBe(Number.NEGATIVE_INFINITY);
      expect(Number.isNaN(entries.get("sample"))).toBe(true);
    }
    await expectCleanWikiChecks(cli, wiki);
  });
});

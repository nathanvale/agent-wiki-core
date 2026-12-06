import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { familyWikiFixture } from "./support/family-wiki.ts";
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

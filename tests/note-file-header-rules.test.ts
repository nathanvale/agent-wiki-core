import { describe, expect, test } from "bun:test";
import { familyWikiFixture } from "./support/family-wiki.ts";
import {
  createNoteCli,
  createWikiTable,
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

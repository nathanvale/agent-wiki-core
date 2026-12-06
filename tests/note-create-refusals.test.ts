import { describe, expect, test } from "bun:test";
import { readdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { familyWikiFixture } from "./support/family-wiki.ts";
import {
  createNoteCli,
  createWikiTable,
  snapshotWikiFiles,
} from "./support/note-create.ts";
import { fixedTestDay } from "./support/seal-check.ts";
import { testFolder } from "./support/test-folder.ts";

describe("note create refusals break one condition alone and write nothing", () => {
  test("refuses when a file already exists at the target path", async () => {
    const existingText = "# Existing Garden Shed\n";
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: { "wiki/projects/garden-shed.md": existingText },
    });
    const before = snapshotWikiFiles(wiki);
    const cli = createNoteCli();

    const run = await cli.inProcess([
      "note",
      "create",
      "--wiki",
      wiki,
      "--family",
      "project",
      "--title",
      "Garden Shed",
    ]);

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toContain("wiki/projects/garden-shed.md");
    expect(run.envelope.message).toContain("Repair:");
    expect(snapshotWikiFiles(wiki)).toEqual(before);
  });

  test("refuses when the derived record_id is already held and names the holder", async () => {
    const holderText = [
      "---",
      "family: person",
      'summary: "Existing Ada record."',
      `created: "${fixedTestDay}"`,
      "tags: [example-wiki]",
      "record_id: person_ada_lovelace",
      "status: active",
      "---",
      "",
      "## My notes",
      "",
    ].join("\n");
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: { "wiki/people/existing-ada.md": holderText },
    });
    const before = snapshotWikiFiles(wiki);
    const cli = createNoteCli();

    const run = await cli.inProcess([
      "note",
      "create",
      "--wiki",
      wiki,
      "--family",
      "person",
      "--title",
      "Ada Lovelace",
    ]);

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toContain("person_ada_lovelace");
    expect(run.envelope.message).toContain("wiki/people/existing-ada.md");
    expect(run.envelope.message).toContain("Repair:");
    expect(snapshotWikiFiles(wiki)).toEqual(before);
  });

  test("refuses an unknown family with valid families and repair", async () => {
    const wiki = familyWikiFixture({ table: createWikiTable });
    const before = snapshotWikiFiles(wiki);
    const cli = createNoteCli();

    const run = await cli.inProcess([
      "note",
      "create",
      "--wiki",
      wiki,
      "--family",
      "unknown",
      "--title",
      "Garden Shed",
    ]);

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toContain('Unknown family "unknown"');
    expect(run.envelope.message).toContain("project");
    expect(run.envelope.message).toContain("Repair:");
    expect(snapshotWikiFiles(wiki)).toEqual(before);
  });

  test("refuses an unknown variant with valid variants and repair", async () => {
    const wiki = familyWikiFixture({ table: createWikiTable });
    const before = snapshotWikiFiles(wiki);
    const cli = createNoteCli();

    const run = await cli.inProcess([
      "note",
      "create",
      "--wiki",
      wiki,
      "--family",
      "study",
      "--variant",
      "missing",
      "--title",
      "River Survey",
    ]);

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toContain('Unknown variant "missing"');
    expect(run.envelope.message).toContain("field, desk");
    expect(run.envelope.message).toContain("Repair:");
    expect(snapshotWikiFiles(wiki)).toEqual(before);
  });

  test("refuses a missing required variant with valid variants and repair", async () => {
    const wiki = familyWikiFixture({ table: createWikiTable });
    const before = snapshotWikiFiles(wiki);
    const cli = createNoteCli();

    const run = await cli.inProcess([
      "note",
      "create",
      "--wiki",
      wiki,
      "--family",
      "study",
      "--title",
      "River Survey",
    ]);

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toContain("field, desk");
    expect(run.envelope.message).toContain("Repair:");
    expect(snapshotWikiFiles(wiki)).toEqual(before);
  });

  test("refuses a title that forms an empty file name", async () => {
    const wiki = familyWikiFixture({ table: createWikiTable });
    const before = snapshotWikiFiles(wiki);
    const cli = createNoteCli();

    const run = await cli.inProcess([
      "note",
      "create",
      "--wiki",
      wiki,
      "--family",
      "project",
      "--title",
      "!!! ---",
    ]);

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toContain("Repair:");
    expect(snapshotWikiFiles(wiki)).toEqual(before);
  });

  test("refuses an unparseable family-table.json with repair", async () => {
    const wiki = familyWikiFixture({ rawTable: "{ not valid json" });
    const before = snapshotWikiFiles(wiki);
    const cli = createNoteCli();

    const run = await cli.inProcess([
      "note",
      "create",
      "--wiki",
      wiki,
      "--family",
      "project",
      "--title",
      "Garden Shed",
    ]);

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toContain("family-table.json");
    expect(run.envelope.message).toContain("Repair:");
    expect(snapshotWikiFiles(wiki)).toEqual(before);
  });

  test("refuses a symlinked family folder pointing outside the wiki root", async () => {
    const wiki = familyWikiFixture({ table: createWikiTable });
    const outside = testFolder("note-create-outside-");
    symlinkSync(outside, join(wiki, "wiki/projects"));
    const cli = createNoteCli();

    const run = await cli.inProcess([
      "note",
      "create",
      "--wiki",
      wiki,
      "--family",
      "project",
      "--title",
      "Escape Attempt",
    ]);

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toContain("Repair:");
    expect(readdirSync(outside)).toEqual([]);
  });
});

import { describe, expect, test } from "bun:test";
import {
  existsSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { join } from "node:path";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  createNoteCli,
  createWikiTable,
  noteCreateArgs,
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
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toBe(
      "Note already exists at wiki/projects/garden-shed.md. Repair: edit the existing note or pass a different --title and run note create again.",
    );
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
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toBe(
      'Record ID "person_ada_lovelace" is already held by wiki/people/existing-ada.md. Repair: edit wiki/people/existing-ada.md or pass a different --title and run note create again.',
    );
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
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toBe(
      'Unknown family "unknown". Valid families: project, person, study. Repair: pass --family with one of project, person, study and run the command again.',
    );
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
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toBe(
      'Unknown variant "missing" for family "study". Valid variants: field, desk. Repair: pass --variant with one of field, desk and run the command again.',
    );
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
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toBe(
      'Family "study" requires --variant (field, desk). Repair: pass --variant with one of field, desk and run the command again.',
    );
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
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toBe(
      'Title "!!! ---" forms an empty file name. Repair: pass a --title containing at least one letter or digit and run note create again.',
    );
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
    const tablePath = join(realpathSync.native(wiki), "family-table.json");
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toContain(`${tablePath}: Invalid JSON:`);
    expect(run.envelope.message).toContain(
      `Repair: create or correct ${tablePath} and run note create again.`,
    );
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
    const realWiki = realpathSync.native(wiki);
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toBe(
      `wiki/projects/escape-attempt.md crosses linked folder ${join(realWiki, "wiki/projects")}. Repair: replace the symbolic link with a real folder inside ${realWiki}.`,
    );
    expect(readdirSync(outside)).toEqual([]);
  });

  test("refuses a remote note surface before preparing or writing and leaves the root unchanged", async () => {
    const wiki = familyWikiFixture({ table: createWikiTable });
    rmSync(join(wiki, "wiki"), { recursive: true, force: true });
    rmSync(join(wiki, "templates"), { recursive: true, force: true });
    const before = snapshotWikiFiles(wiki);
    const surface = memoryNoteSurface({
      wikiRoot: wiki,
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
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: newStateHome() },
      ingestion: true,
      familyClock: () => new Date(`${fixedTestDay}T12:00:00Z`),
      noteSurface: () => surface,
    });

    const run = await cli.inProcess(
      noteCreateArgs(wiki, "project", "Remote Note"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toContain("remote-memory");
    expect(run.envelope.message).toContain("Repair:");
    expect(existsSync(join(wiki, "wiki"))).toBe(false);
    expect(snapshotWikiFiles(wiki)).toEqual(before);
  });

  test("refuses when uniqueNoteNames is enabled and another folder holds the same file name", async () => {
    const existingPerson = [
      "---",
      "family: person",
      'summary: "Foo person record."',
      `created: "${fixedTestDay}"`,
      "tags: [example-wiki]",
      "record_id: person_foo",
      "status: active",
      "---",
      "",
      "## My notes",
      "",
    ].join("\n");
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: { "wiki/people/foo.md": existingPerson },
    });
    const before = snapshotWikiFiles(wiki);
    const cli = createNoteCli();

    const run = await cli.inProcess(noteCreateArgs(wiki, "project", "Foo"));

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toBe(
      'Note name "foo.md" is already used by wiki/people/foo.md. Repair: pass a different --title or rename wiki/people/foo.md and run note create again.',
    );
    expect(snapshotWikiFiles(wiki)).toEqual(before);
  });
});

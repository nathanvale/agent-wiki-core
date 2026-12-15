import { describe, expect, test } from "bun:test";
import {
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  createNoteCli,
  createWikiTable,
  noteFileArgs,
  snapshotWikiFiles,
} from "./support/note-create.ts";
import { fixedTestDay } from "./support/seal-check.ts";
import { testFolder } from "./support/test-folder.ts";

describe("note file refusals break one condition alone and write nothing", () => {
  test("refuses a note outside the unfiled folder", async () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/projects/garden-shed.md": "# Garden Shed\n\n## Notes\n\nBody.\n",
      },
    });
    const before = snapshotWikiFiles(wiki);
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/projects/garden-shed.md", "project"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toBe(
      'Note "wiki/projects/garden-shed.md" is outside the unfiled folder "wiki/inbox/". Repair: move the note into wiki/inbox/ or pass --record a note inside wiki/inbox/, then run note file again.',
    );
    expect(snapshotWikiFiles(wiki)).toEqual(before);
  });

  test("refuses when the wiki has no unfiled folder configured", async () => {
    const wiki = familyWikiFixture({
      table: { ...createWikiTable, unfiledFolder: null },
      notes: {
        "wiki/inbox/garden-shed.md": "# Garden Shed\n\n## Notes\n\nBody.\n",
      },
    });
    const before = snapshotWikiFiles(wiki);
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/garden-shed.md", "project"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toBe(
      "This wiki has no unfiled folder configured in family-table.json. Repair: set unfiledFolder in family-table.json and run note file again.",
    );
    expect(snapshotWikiFiles(wiki)).toEqual(before);
  });

  test("refuses when the unfiled note does not exist", async () => {
    const wiki = familyWikiFixture({ table: createWikiTable });
    const before = snapshotWikiFiles(wiki);
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/missing.md", "project"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toBe(
      'Unfiled note "wiki/inbox/missing.md" does not exist. Repair: pass --record an existing note inside wiki/inbox/ and run note file again.',
    );
    expect(snapshotWikiFiles(wiki)).toEqual(before);
  });

  test("refuses when a different file already exists at the target path", async () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/garden-shed.md": "# Garden Shed\n\n## Notes\n\nIncoming.\n",
        "wiki/projects/garden-shed.md": "# Existing Garden Shed\n",
      },
    });
    const before = snapshotWikiFiles(wiki);
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/garden-shed.md", "project"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toBe(
      "Note already exists at wiki/projects/garden-shed.md. Repair: edit the existing note or change the note title and run note file again.",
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
      notes: {
        "wiki/people/existing-ada.md": holderText,
        "wiki/inbox/ada.md": "# Ada Lovelace\n\n## My notes\n\nDraft.\n",
      },
    });
    const before = snapshotWikiFiles(wiki);
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/ada.md", "person"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toBe(
      'Record ID "person_ada_lovelace" is already held by wiki/people/existing-ada.md. Repair: edit wiki/people/existing-ada.md or change the note title and run note file again.',
    );
    expect(snapshotWikiFiles(wiki)).toEqual(before);
  });

  test("refuses when an unfiled note has malformed YAML header fields", async () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/broken.md": "---\ntitle: [unterminated\n---\n\nBody.\n",
      },
    });
    const before = snapshotWikiFiles(wiki);
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/broken.md", "project"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toContain(
      'Unfiled note "wiki/inbox/broken.md" has invalid header fields:',
    );
    expect(run.envelope.message).toContain(
      "Repair: fix the header fields between --- lines in wiki/inbox/broken.md and run note file again.",
    );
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
      notes: {
        "wiki/people/foo.md": existingPerson,
        "wiki/inbox/foo-draft.md": "# Foo\n\n## Notes\n\nDraft.\n",
      },
    });
    const before = snapshotWikiFiles(wiki);
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/foo-draft.md", "project"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toBe(
      'Note name "foo.md" is already used by wiki/people/foo.md. Repair: rename wiki/people/foo.md or change the note title and run note file again.',
    );
    expect(snapshotWikiFiles(wiki)).toEqual(before);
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
      noteFileArgs(wiki, "wiki/inbox/remote.md", "project"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toBe(
      'note file writes local note files and cannot run on the "remote-memory" surface, whose notes are not files. Repair: Run note file on a wiki whose note surface stores notes as files, or file the record directly on "remote-memory".',
    );
    expect(existsSync(join(wiki, "wiki"))).toBe(false);
    expect(snapshotWikiFiles(wiki)).toEqual(before);
  });

  test("refuses hostile paths: backslash segments, symlinked folder with parent step, hard link, and NFD mismatch", async () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/garden-shed.md": "# Garden Shed\n\n## Notes\n\nBody.\n",
      },
    });
    const cli = createNoteCli();

    const backslashRun = await cli.inProcess(
      noteFileArgs(wiki, "wiki\\inbox\\garden-shed.md", "project"),
    );
    expect(backslashRun.kind).toBe("envelope");
    if (backslashRun.kind !== "envelope") return;
    expect(backslashRun.exitCode, backslashRun.envelope.message).toBe(3);
    expect(backslashRun.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(backslashRun.envelope.message).toBe(
      'Unfiled note path "wiki\\inbox\\garden-shed.md" contains a backslash. Repair: pass --record using forward slashes inside the wiki root and run note file again.',
    );

    const outside = testFolder("note-file-outside-");
    writeFileSync(join(outside, "secret.md"), "# Secret\n");
    symlinkSync(outside, join(wiki, "wiki/inbox/hop"));
    const escapeRun = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/hop/../secret.md", "project"),
    );
    expect(escapeRun.kind).toBe("envelope");
    if (escapeRun.kind !== "envelope") return;
    expect(escapeRun.exitCode, escapeRun.envelope.message).toBe(3);
    expect(escapeRun.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(escapeRun.envelope.message).toContain("Repair:");

    const hardLinkWiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/linked.md": "# Hard Linked\n\n## Notes\n\nBody.\n",
      },
    });
    linkSync(
      join(hardLinkWiki, "wiki/inbox/linked.md"),
      join(hardLinkWiki, "wiki/inbox/linked-copy.md"),
    );
    const hardLinkRun = await cli.inProcess(
      noteFileArgs(hardLinkWiki, "wiki/inbox/linked.md", "project"),
    );
    expect(hardLinkRun.kind).toBe("envelope");
    if (hardLinkRun.kind !== "envelope") return;
    expect(hardLinkRun.exitCode, hardLinkRun.envelope.message).toBe(3);
    expect(hardLinkRun.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(hardLinkRun.envelope.message).toContain("hard link");
    expect(hardLinkRun.envelope.message).toContain("Repair:");
    expect(existsSync(join(hardLinkWiki, "wiki/projects/hard-linked.md"))).toBe(
      false,
    );

    const nfcWiki = familyWikiFixture({
      table: { ...createWikiTable, unfiledFolder: "wiki/caf\u00e9/" },
      notes: {
        "wiki/caf\u00e9/draft.md": "# Cafe Draft\n\n## Notes\n\nBody.\n",
      },
    });
    const nfdRun = await cli.inProcess(
      noteFileArgs(nfcWiki, "wiki/cafe\u0301/draft.md", "project"),
    );
    expect(nfdRun.kind).toBe("envelope");
    if (nfdRun.kind !== "envelope") return;
    expect(nfdRun.exitCode, nfdRun.envelope.message).toBe(3);
    expect(nfdRun.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(nfdRun.envelope.message).toContain("outside the unfiled folder");
    expect(nfdRun.envelope.message).toContain("Repair:");

    const symlinkTargetWiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/escape.md": "# Escape Attempt\n\n## Notes\n\nBody.\n",
      },
    });
    const targetOutside = testFolder("note-file-target-outside-");
    mkdirSync(join(symlinkTargetWiki, "wiki"), { recursive: true });
    symlinkSync(targetOutside, join(symlinkTargetWiki, "wiki/projects"));
    const targetEscapeRun = await cli.inProcess(
      noteFileArgs(symlinkTargetWiki, "wiki/inbox/escape.md", "project"),
    );
    expect(targetEscapeRun.kind).toBe("envelope");
    if (targetEscapeRun.kind !== "envelope") return;
    const realTargetWiki = realpathSync.native(symlinkTargetWiki);
    expect(targetEscapeRun.exitCode, targetEscapeRun.envelope.message).toBe(3);
    expect(targetEscapeRun.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(targetEscapeRun.envelope.message).toBe(
      `wiki/projects/escape-attempt.md crosses linked folder ${join(realTargetWiki, "wiki/projects")}. Repair: replace the symbolic link with a real folder inside ${realTargetWiki}.`,
    );
    expect(readdirSync(targetOutside)).toEqual([]);
  });

  test("refuses unknown family, unknown variant, missing required variant, malformed record_id and empty-slug title", async () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/draft.md": "# River Survey\n\n## Notes\n\nBody.\n",
        "wiki/inbox/bad-id.md":
          '---\ntitle: "Ada Lovelace"\nrecord_id: "Bad ID!"\n---\n\n## My notes\n\nBody.\n',
        "wiki/inbox/empty-title.md":
          '---\ntitle: "!!! ---"\n---\n\n## Notes\n\nBody.\n',
      },
    });
    const before = snapshotWikiFiles(wiki);
    const cli = createNoteCli();

    const unknownFamily = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/draft.md", "unknown"),
    );
    expect(unknownFamily.kind).toBe("envelope");
    if (unknownFamily.kind !== "envelope") return;
    expect(unknownFamily.exitCode, unknownFamily.envelope.message).toBe(3);
    expect(unknownFamily.envelope.message).toBe(
      'Unknown family "unknown". Valid families: project, person, study. Repair: pass --family with one of project, person, study and run the command again.',
    );

    const missingVariant = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/draft.md", "study"),
    );
    expect(missingVariant.kind).toBe("envelope");
    if (missingVariant.kind !== "envelope") return;
    expect(missingVariant.exitCode, missingVariant.envelope.message).toBe(3);
    expect(missingVariant.envelope.message).toBe(
      'Family "study" requires --variant (field, desk). Repair: pass --variant with one of field, desk and run the command again.',
    );

    const unknownVariant = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/draft.md", "study", "missing"),
    );
    expect(unknownVariant.kind).toBe("envelope");
    if (unknownVariant.kind !== "envelope") return;
    expect(unknownVariant.exitCode, unknownVariant.envelope.message).toBe(3);
    expect(unknownVariant.envelope.message).toBe(
      'Unknown variant "missing" for family "study". Valid variants: field, desk. Repair: pass --variant with one of field, desk and run the command again.',
    );

    const badRecordId = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/bad-id.md", "person"),
    );
    expect(badRecordId.kind).toBe("envelope");
    if (badRecordId.kind !== "envelope") return;
    expect(badRecordId.exitCode, badRecordId.envelope.message).toBe(3);
    expect(badRecordId.envelope.message).toBe(
      'Record ID "Bad ID!" is malformed: expected lower-case letters and digits in two or more runs joined by single underscores. Repair: fix or remove record_id in wiki/inbox/bad-id.md and run note file again.',
    );

    const emptyTitle = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/empty-title.md", "project"),
    );
    expect(emptyTitle.kind).toBe("envelope");
    if (emptyTitle.kind !== "envelope") return;
    expect(emptyTitle.exitCode, emptyTitle.envelope.message).toBe(3);
    expect(emptyTitle.envelope.message).toBe(
      'Title "!!! ---" forms an empty file name. Repair: give the note a title containing at least one letter or digit and run note file again.',
    );

    const unexpectedVariant = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/draft.md", "project", "field"),
    );
    expect(unexpectedVariant.kind).toBe("envelope");
    if (unexpectedVariant.kind !== "envelope") return;
    expect(unexpectedVariant.exitCode, unexpectedVariant.envelope.message).toBe(
      3,
    );
    expect(unexpectedVariant.envelope.message).toBe(
      'Family "project" has no variants, so --variant "field" cannot be used. Repair: run note file --wiki <root> --record wiki/inbox/draft.md --family project without --variant.',
    );

    const badCreatedWiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/bad-created.md":
          '---\ntitle: "Bad Created"\ncreated: "not-a-date"\n---\n\nBody.\n',
        "wiki/inbox/bad-summary.md":
          '---\ntitle: "Bad Summary"\nsummary: "line 1\\nline 2"\n---\n\nBody.\n',
      },
    });
    const badCreated = await cli.inProcess(
      noteFileArgs(badCreatedWiki, "wiki/inbox/bad-created.md", "project"),
    );
    expect(badCreated.kind).toBe("envelope");
    if (badCreated.kind !== "envelope") return;
    expect(badCreated.exitCode, badCreated.envelope.message).toBe(3);
    expect(badCreated.envelope.message).toBe(
      'Unfiled note "wiki/inbox/bad-created.md" has an invalid created header field. Repair: set created to a real ISO date (YYYY-MM-DD) or remove it in wiki/inbox/bad-created.md, then run note file again.',
    );

    const badSummary = await cli.inProcess(
      noteFileArgs(badCreatedWiki, "wiki/inbox/bad-summary.md", "project"),
    );
    expect(badSummary.kind).toBe("envelope");
    if (badSummary.kind !== "envelope") return;
    expect(badSummary.exitCode, badSummary.envelope.message).toBe(3);
    expect(badSummary.envelope.message).toBe(
      'Unfiled note "wiki/inbox/bad-summary.md" has an invalid summary header field. Repair: set summary to non-empty single-line text or remove it in wiki/inbox/bad-summary.md, then run note file again.',
    );

    expect(snapshotWikiFiles(wiki)).toEqual(before);
  });
});

import { describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  createNoteCli,
  createWikiTable,
  expectCleanWikiChecks,
  noteFileArgs,
  readUnfinishedCases,
  runNoteFileWithSeam,
  snapshotWikiFiles,
} from "./support/note-create.ts";
import { fixedTestDay } from "./support/seal-check.ts";
import { testFolder } from "./support/test-folder.ts";

const laterTestDay = "2026-06-16";

const dayOneRiverSurvey = [
  "---",
  "family: study",
  'title: "River Survey"',
  'summary: "River Survey"',
  `created: "${fixedTestDay}"`,
  "tags: [example-wiki]",
  "variant: field",
  "status: seed",
  "---",
  "",
  "# River Survey",
  "",
  "## Site",
  "",
  "North crossing.",
  "",
].join("\n");

describe("note file dated-title later-day recovery", () => {
  test("repeating a dated-title note without created on a later day finishes when an earlier-day file matches exact bytes", async () => {
    const olderDifferentStudy = dayOneRiverSurvey
      .replace(`created: "${fixedTestDay}"`, 'created: "2026-06-10"')
      .replace("North crossing.", "Earlier south crossing.");
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/river-survey.md":
          "# River Survey\n\n## Site\n\nNorth crossing.\n",
        "wiki/studies/2026-06-10-river-survey.md": olderDifferentStudy,
        "wiki/studies/2026-06-15-river-survey.md": dayOneRiverSurvey,
      },
    });
    const laterCli = createNoteCli(
      newStateHome(),
      () => new Date(`${laterTestDay}T12:00:00Z`),
    );

    const repeat = await laterCli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/river-survey.md", "study", "field"),
    );

    expect(repeat.kind).toBe("envelope");
    if (repeat.kind !== "envelope") return;
    expect(repeat.exitCode, repeat.envelope.message).toBe(0);
    expect(repeat.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(existsSync(join(wiki, "wiki/inbox/river-survey.md"))).toBe(false);
    expect(
      existsSync(join(wiki, "wiki/studies/2026-06-16-river-survey.md")),
    ).toBe(false);
    expect(
      readFileSync(
        join(wiki, "wiki/studies/2026-06-15-river-survey.md"),
        "utf8",
      ),
    ).toBe(dayOneRiverSurvey);
    expect(
      readFileSync(
        join(wiki, "wiki/studies/2026-06-10-river-survey.md"),
        "utf8",
      ),
    ).toBe(olderDifferentStudy);
    await expectCleanWikiChecks(laterCli, wiki);
  });

  test("dated-title note without created, stopped before unlink, repeated on a later day in the same state home finishes and closes the unfinished case", async () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/river-survey.md":
          "# River Survey\n\n## Site\n\nNorth crossing.\n",
      },
    });
    const stateHome = newStateHome();
    const argv = noteFileArgs(
      wiki,
      "wiki/inbox/river-survey.md",
      "study",
      "field",
    );
    const stopped = await runNoteFileWithSeam({
      stateHome,
      argv,
      day: fixedTestDay,
      fileSeam: {
        unlink: () => {
          throw new Error("simulated crash before remove");
        },
      },
    });

    expect(stopped.kind).toBe("envelope");
    if (stopped.kind !== "envelope") return;
    expect(stopped.exitCode, stopped.envelope.message).toBe(3);
    expect(stopped.envelope.result.causeCode).toBe(
      "DOMAIN_NOTE_FILE_UNCONFIRMED",
    );
    const dayOnePath = join(wiki, "wiki/studies/2026-06-15-river-survey.md");
    const unfiledPath = join(wiki, "wiki/inbox/river-survey.md");
    expect(existsSync(dayOnePath)).toBe(true);
    expect(existsSync(unfiledPath)).toBe(true);
    const dayOneBytes = readFileSync(dayOnePath, "utf8");

    const laterCli = createNoteCli(
      stateHome,
      () => new Date(`${laterTestDay}T12:00:00Z`),
    );
    expect(await readUnfinishedCases(laterCli)).toEqual([
      "fixture-wiki.note.file",
    ]);

    const repeat = await laterCli.inProcess(argv);
    expect(repeat.kind).toBe("envelope");
    if (repeat.kind !== "envelope") return;
    expect(repeat.exitCode, repeat.envelope.message).toBe(0);
    expect(repeat.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(existsSync(unfiledPath)).toBe(false);
    expect(
      existsSync(join(wiki, "wiki/studies/2026-06-16-river-survey.md")),
    ).toBe(false);
    expect(readFileSync(dayOnePath, "utf8")).toBe(dayOneBytes);
    expect(await readUnfinishedCases(laterCli)).toEqual([]);
    await expectCleanWikiChecks(laterCli, wiki);
  });

  test("dated-title note without created does not file over or remove an earlier-day file whose body differs", async () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/river-survey.md":
          "# River Survey\n\n## Site\n\nNorth crossing.\n",
      },
    });
    const stateHome = newStateHome();
    const argv = noteFileArgs(
      wiki,
      "wiki/inbox/river-survey.md",
      "study",
      "field",
    );
    const stopped = await runNoteFileWithSeam({
      stateHome,
      argv,
      day: fixedTestDay,
      fileSeam: {
        unlink: () => {
          throw new Error("simulated crash before remove");
        },
      },
    });
    expect(stopped.kind).toBe("envelope");
    if (stopped.kind !== "envelope") return;
    expect(stopped.exitCode, stopped.envelope.message).toBe(3);

    const dayOnePath = join(wiki, "wiki/studies/2026-06-15-river-survey.md");
    const editedDayOne = readFileSync(dayOnePath, "utf8").replace(
      "North crossing.",
      "South crossing.",
    );
    writeFileSync(dayOnePath, editedDayOne, "utf8");
    const before = snapshotWikiFiles(wiki);

    const laterCli = createNoteCli(
      stateHome,
      () => new Date(`${laterTestDay}T12:00:00Z`),
    );
    const repeat = await laterCli.inProcess(argv);
    expect(repeat.kind).toBe("envelope");
    if (repeat.kind !== "envelope") return;
    expect(repeat.exitCode, repeat.envelope.message).toBe(3);
    expect(repeat.envelope.result.causeCode).toBe(
      "DOMAIN_NOTE_FILE_UNRESOLVED",
    );
    expect(snapshotWikiFiles(wiki)).toEqual(before);
    expect(await readUnfinishedCases(laterCli)).toEqual([
      "fixture-wiki.note.file",
    ]);
  });

  test("repeating a dated-title note without created on a later day does not adopt or overwrite an earlier-day file whose body differs", async () => {
    const editedDayOne = dayOneRiverSurvey.replace(
      "North crossing.",
      "South crossing.",
    );
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/river-survey.md":
          "# River Survey\n\n## Site\n\nNorth crossing.\n",
        "wiki/studies/2026-06-15-river-survey.md": editedDayOne,
      },
    });
    const laterCli = createNoteCli(
      newStateHome(),
      () => new Date(`${laterTestDay}T12:00:00Z`),
    );

    const repeat = await laterCli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/river-survey.md", "study", "field"),
    );

    expect(repeat.kind).toBe("envelope");
    if (repeat.kind !== "envelope") return;
    expect(repeat.exitCode, repeat.envelope.message).toBe(0);
    expect(repeat.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(existsSync(join(wiki, "wiki/inbox/river-survey.md"))).toBe(false);
    expect(
      readFileSync(
        join(wiki, "wiki/studies/2026-06-15-river-survey.md"),
        "utf8",
      ),
    ).toBe(editedDayOne);
    expect(
      readFileSync(
        join(wiki, "wiki/studies/2026-06-16-river-survey.md"),
        "utf8",
      ),
    ).toBe(
      dayOneRiverSurvey.replace(
        `created: "${fixedTestDay}"`,
        `created: "${laterTestDay}"`,
      ),
    );
    await expectCleanWikiChecks(laterCli, wiki);
  });

  test("refuses when the dated-title target folder contains a symbolic link entry and writes nothing", async () => {
    const outside = testFolder("note-file-linked-entry");
    const externalNote = join(outside, "external.md");
    writeFileSync(externalNote, "# External\n", "utf8");
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/river-survey.md":
          "# River Survey\n\n## Site\n\nNorth crossing.\n",
      },
    });
    mkdirSync(join(wiki, "wiki/studies"), { recursive: true });
    symlinkSync(
      externalNote,
      join(wiki, "wiki/studies/2026-06-15-river-survey.md"),
    );
    const laterCli = createNoteCli(
      newStateHome(),
      () => new Date(`${laterTestDay}T12:00:00Z`),
    );

    const run = await laterCli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/river-survey.md", "study", "field"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toContain("symbolic link");
    expect(run.envelope.message).toContain("Repair:");
    expect(existsSync(join(wiki, "wiki/inbox/river-survey.md"))).toBe(true);
    expect(
      existsSync(join(wiki, "wiki/studies/2026-06-16-river-survey.md")),
    ).toBe(false);
  });

  test("refuses when the dated-title target folder itself is a symbolic link and writes nothing", async () => {
    const outside = testFolder("note-file-linked-folder");
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/river-survey.md":
          "# River Survey\n\n## Site\n\nNorth crossing.\n",
      },
    });
    symlinkSync(outside, join(wiki, "wiki/studies"));
    const laterCli = createNoteCli(
      newStateHome(),
      () => new Date(`${laterTestDay}T12:00:00Z`),
    );

    const run = await laterCli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/river-survey.md", "study", "field"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toContain("linked folder");
    expect(run.envelope.message).toContain("Repair:");
    expect(existsSync(join(wiki, "wiki/inbox/river-survey.md"))).toBe(true);
    expect(existsSync(join(outside, "2026-06-16-river-survey.md"))).toBe(false);
  });
});

const embeddedDateTable = {
  ...createWikiTable,
  families: [
    {
      family: "project",
      folder: "wiki/projects/",
      familyFields: [
        { name: "status", value: "seed" },
        { name: "filed_note", value: '"Filed {{date}}"' },
      ],
      headings: [{ name: "Notes", optional: true }],
    },
    {
      family: "report",
      folder: "wiki/reports/",
      familyFields: [
        { name: "status", value: "seed" },
        { name: "filed_note", value: '"Ref 2025-01-01, filed {{date}}"' },
      ],
      headings: [{ name: "Notes", optional: true }],
    },
  ],
};

const unfiledEmbeddedDateNote =
  '---\ntitle: "Embedded Date"\ncreated: "2025-01-10"\n---\n\n## Notes\n\nFiled with embedded date template.\n';

const dayOneEmbeddedDateNote = `---\nfamily: project\ntitle: "Embedded Date"\nsummary: "Embedded Date"\ncreated: "2025-01-10"\ntags: [example-wiki]\nstatus: seed\nfiled_note: "Filed ${fixedTestDay}"\n---\n\n## Notes\n\nFiled with embedded date template.\n`;

const dayOneMultiDateReport = `---\nfamily: report\ntitle: "Multi Date Report"\nsummary: "Multi Date Report"\ncreated: "2025-01-10"\ntags: [example-wiki]\nstatus: seed\nfiled_note: "Ref 2025-01-01, filed ${fixedTestDay}"\n---\n\n## Notes\n\nMultiple ISO days in one field.\n`;

describe("note file embedded date template later-day recovery", () => {
  test("repeating on a later day finishes when created is present and a required text field embeds the earlier day", async () => {
    const wiki = familyWikiFixture({
      table: embeddedDateTable,
      notes: {
        "wiki/inbox/embedded-date.md": unfiledEmbeddedDateNote,
        "wiki/projects/embedded-date.md": dayOneEmbeddedDateNote,
        "wiki/inbox/multi-date-report.md":
          '---\ntitle: "Multi Date Report"\ncreated: "2025-01-10"\n---\n\n## Notes\n\nMultiple ISO days in one field.\n',
        "wiki/reports/multi-date-report.md": dayOneMultiDateReport,
      },
    });
    const laterCli = createNoteCli(
      newStateHome(),
      () => new Date(`${laterTestDay}T12:00:00Z`),
    );

    const runProject = await laterCli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/embedded-date.md", "project"),
    );
    expect(runProject.kind).toBe("envelope");
    if (runProject.kind !== "envelope") return;
    expect(runProject.exitCode, runProject.envelope.message).toBe(0);
    expect(runProject.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(existsSync(join(wiki, "wiki/inbox/embedded-date.md"))).toBe(false);
    expect(
      readFileSync(join(wiki, "wiki/projects/embedded-date.md"), "utf8"),
    ).toBe(dayOneEmbeddedDateNote);

    const runReport = await laterCli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/multi-date-report.md", "report"),
    );
    expect(runReport.kind).toBe("envelope");
    if (runReport.kind !== "envelope") return;
    expect(runReport.exitCode, runReport.envelope.message).toBe(0);
    expect(runReport.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(existsSync(join(wiki, "wiki/inbox/multi-date-report.md"))).toBe(
      false,
    );
    expect(
      readFileSync(join(wiki, "wiki/reports/multi-date-report.md"), "utf8"),
    ).toBe(dayOneMultiDateReport);

    await expectCleanWikiChecks(laterCli, wiki);
  });

  test("pre-dated note with embedded date field stopped before unlink and repeated on a later day in the same state home finishes and closes the unfinished case", async () => {
    const wiki = familyWikiFixture({
      table: embeddedDateTable,
      notes: { "wiki/inbox/embedded-date.md": unfiledEmbeddedDateNote },
    });
    const stateHome = newStateHome();
    const argv = noteFileArgs(wiki, "wiki/inbox/embedded-date.md", "project");
    const stopped = await runNoteFileWithSeam({
      stateHome,
      argv,
      day: fixedTestDay,
      fileSeam: {
        unlink: () => {
          throw new Error("simulated crash before remove");
        },
      },
    });
    expect(stopped.kind).toBe("envelope");
    if (stopped.kind !== "envelope") return;
    expect(stopped.exitCode, stopped.envelope.message).toBe(3);
    expect(stopped.envelope.result.causeCode).toBe(
      "DOMAIN_NOTE_FILE_UNCONFIRMED",
    );
    const targetPath = join(wiki, "wiki/projects/embedded-date.md");
    const unfiledPath = join(wiki, "wiki/inbox/embedded-date.md");
    expect(existsSync(targetPath)).toBe(true);
    expect(existsSync(unfiledPath)).toBe(true);
    const dayOneBytes = readFileSync(targetPath, "utf8");

    const laterCli = createNoteCli(
      stateHome,
      () => new Date(`${laterTestDay}T12:00:00Z`),
    );
    expect(await readUnfinishedCases(laterCli)).toEqual([
      "fixture-wiki.note.file",
    ]);
    const repeat = await laterCli.inProcess(argv);
    expect(repeat.kind).toBe("envelope");
    if (repeat.kind !== "envelope") return;
    expect(repeat.exitCode, repeat.envelope.message).toBe(0);
    expect(repeat.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(existsSync(unfiledPath)).toBe(false);
    expect(readFileSync(targetPath, "utf8")).toBe(dayOneBytes);
    expect(await readUnfinishedCases(laterCli)).toEqual([]);
    await expectCleanWikiChecks(laterCli, wiki);
  });

  test("pre-dated note with embedded date field still refuses and writes nothing when the existing target body differs", async () => {
    const editedTarget = dayOneEmbeddedDateNote.replace(
      "Filed with embedded date template.",
      "Different body on disk.",
    );
    const wiki = familyWikiFixture({
      table: embeddedDateTable,
      notes: {
        "wiki/inbox/embedded-date.md": unfiledEmbeddedDateNote,
        "wiki/projects/embedded-date.md": editedTarget,
      },
    });
    const before = snapshotWikiFiles(wiki);
    const laterCli = createNoteCli(
      newStateHome(),
      () => new Date(`${laterTestDay}T12:00:00Z`),
    );

    const run = await laterCli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/embedded-date.md", "project"),
    );
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toBe(
      "Note already exists at wiki/projects/embedded-date.md. Repair: edit the existing note or change the note title and run note file again.",
    );
    expect(snapshotWikiFiles(wiki)).toEqual(before);
  });
});

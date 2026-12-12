import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, realpathSync, symlinkSync } from "node:fs";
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
import { root, spawnCliPlain } from "./support/wiki.ts";

const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
const laterTestDay = "2026-06-16";

describe("note file linked wiki root and unlink fault seam", () => {
  test("files an unfiled note cleanly when the wiki root is reached through a symbolic link", async () => {
    const realWiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/linked-root.md":
          "# Linked Root Note\n\n## Notes\n\nFiled via symlinked root.\n",
      },
    });
    const linkParent = testFolder("note-file-link-parent-");
    const linkedWiki = join(linkParent, "wiki-link");
    symlinkSync(realWiki, linkedWiki);
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(linkedWiki, "wiki/inbox/linked-root.md", "project"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(run.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(existsSync(join(realWiki, "wiki/inbox/linked-root.md"))).toBe(false);
    expect(
      readFileSync(join(realWiki, "wiki/projects/linked-root-note.md"), "utf8"),
    ).toContain('title: "Linked Root Note"');

    await expectCleanWikiChecks(cli, linkedWiki);
  });

  test("stopping between write and remove via noteFileFileSeam.unlink leaves both files and records an unfinished case", async () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/fault-seam.md":
          "# Fault Seam\n\n## Notes\n\nStopped before unlink.\n",
      },
    });
    const stateHome = newStateHome();
    const argv = noteFileArgs(wiki, "wiki/inbox/fault-seam.md", "project");
    const run = await runNoteFileWithSeam({
      stateHome,
      argv,
      fileSeam: {
        unlink: () => {
          throw new Error("simulated crash before remove");
        },
      },
    });

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_NOTE_FILE_UNCONFIRMED");
    expect(existsSync(join(wiki, "wiki/projects/fault-seam.md"))).toBe(true);
    expect(existsSync(join(wiki, "wiki/inbox/fault-seam.md"))).toBe(true);

    const cli = createNoteCli(stateHome);
    expect(await readUnfinishedCases(cli)).toEqual(["fixture-wiki.note.file"]);

    const freshCli = createNoteCli();
    const repeat = await freshCli.inProcess(argv);
    expect(repeat.kind).toBe("envelope");
    if (repeat.kind !== "envelope") return;
    expect(repeat.exitCode, repeat.envelope.message).toBe(0);
    expect(existsSync(join(wiki, "wiki/inbox/fault-seam.md"))).toBe(false);
    expect(
      existsSync(
        join(realpathSync.native(wiki), "wiki/projects/fault-seam.md"),
      ),
    ).toBe(true);
  });

  test("repeating on a later day finishes when the target matches the earlier day plan", async () => {
    const dayOneHeaderless = [
      "---",
      "family: project",
      'title: "Day One Note"',
      'summary: "Day One Note"',
      `created: "${fixedTestDay}"`,
      "tags: [example-wiki]",
      "status: seed",
      `updated: "${fixedTestDay}"`,
      "---",
      "",
      "# Day One Note",
      "",
      "## Notes",
      "",
      "Filed on day one before crash.",
      "",
    ].join("\n");
    const dayOnePredated = [
      "---",
      "family: project",
      'title: "Predated Note"',
      'summary: "Predated Note"',
      'created: "2025-01-10"',
      "tags: [example-wiki]",
      "status: seed",
      `updated: "${fixedTestDay}"`,
      "---",
      "",
      "## Notes",
      "",
      "Kept earlier created date.",
      "",
    ].join("\n");
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/day-one-note.md":
          "# Day One Note\n\n## Notes\n\nFiled on day one before crash.\n",
        "wiki/projects/day-one-note.md": dayOneHeaderless,
        "wiki/inbox/predated-note.md":
          '---\ntitle: "Predated Note"\ncreated: "2025-01-10"\n---\n\n## Notes\n\nKept earlier created date.\n',
        "wiki/projects/predated-note.md": dayOnePredated,
      },
    });
    const laterCli = createNoteCli(
      newStateHome(),
      () => new Date(`${laterTestDay}T12:00:00Z`),
    );

    const runHeaderless = await laterCli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/day-one-note.md", "project"),
    );
    expect(runHeaderless.kind).toBe("envelope");
    if (runHeaderless.kind !== "envelope") return;
    expect(runHeaderless.exitCode, runHeaderless.envelope.message).toBe(0);
    expect(runHeaderless.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(existsSync(join(wiki, "wiki/inbox/day-one-note.md"))).toBe(false);
    expect(
      readFileSync(join(wiki, "wiki/projects/day-one-note.md"), "utf8"),
    ).toBe(dayOneHeaderless);

    const runPredated = await laterCli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/predated-note.md", "project"),
    );
    expect(runPredated.kind).toBe("envelope");
    if (runPredated.kind !== "envelope") return;
    expect(runPredated.exitCode, runPredated.envelope.message).toBe(0);
    expect(runPredated.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(existsSync(join(wiki, "wiki/inbox/predated-note.md"))).toBe(false);
    expect(
      readFileSync(join(wiki, "wiki/projects/predated-note.md"), "utf8"),
    ).toBe(dayOnePredated);

    await expectCleanWikiChecks(laterCli, wiki);
  });

  test("stopping between write and remove then repeating on a later day in the same state home finishes and closes the unfinished case", async () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/day-probe.md":
          "# Day Probe\n\n## Notes\n\nStopped before unlink on day one.\n",
      },
    });
    const stateHome = newStateHome();
    const argv = noteFileArgs(wiki, "wiki/inbox/day-probe.md", "project");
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
    const targetPath = join(wiki, "wiki/projects/day-probe.md");
    const unfiledPath = join(wiki, "wiki/inbox/day-probe.md");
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

  test("repeating on a later day still refuses when the target differs in its body", async () => {
    const existingTarget = [
      "---",
      "family: project",
      'title: "Day Body"',
      'summary: "Day Body"',
      `created: "${fixedTestDay}"`,
      "tags: [example-wiki]",
      "status: seed",
      `updated: "${fixedTestDay}"`,
      "---",
      "",
      "# Day Body",
      "",
      "## Notes",
      "",
      "Different body on disk.",
      "",
    ].join("\n");
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/day-body.md":
          "# Day Body\n\n## Notes\n\nIncoming unfiled body.\n",
        "wiki/projects/day-body.md": existingTarget,
      },
    });
    const before = snapshotWikiFiles(wiki);
    const laterCli = createNoteCli(
      newStateHome(),
      () => new Date(`${laterTestDay}T12:00:00Z`),
    );

    const run = await laterCli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/day-body.md", "project"),
    );
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toBe(
      "Note already exists at wiki/projects/day-body.md. Repair: edit the existing note or change the note title and run note file again.",
    );
    expect(snapshotWikiFiles(wiki)).toEqual(before);
  });

  test("stopping between unlink and confirmation via fsyncFolder gives a truthful repair and repeating refuses because the unfiled note is gone", async () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/post-unlink.md":
          "# Post Unlink\n\n## Notes\n\nStopped after unlink.\n",
      },
    });
    const stateHome = newStateHome();
    const argv = noteFileArgs(wiki, "wiki/inbox/post-unlink.md", "project");
    const stopped = await runNoteFileWithSeam({
      stateHome,
      argv,
      fileSeam: {
        fsyncFolder: (folderPath) => {
          if (folderPath.endsWith("/inbox")) {
            throw new Error("simulated crash after unlink");
          }
        },
      },
    });

    expect(stopped.kind).toBe("envelope");
    if (stopped.kind !== "envelope") return;
    expect(stopped.exitCode, stopped.envelope.message).toBe(3);
    expect(stopped.envelope.result.causeCode).toBe(
      "DOMAIN_NOTE_FILE_UNCONFIRMED",
    );
    expect(stopped.envelope.message).toBe(
      "Note file started for wiki/projects/post-unlink.md and did not confirm. Repair: run state report to see the note path and operation id, then check wiki/projects/post-unlink.md and wiki/inbox/post-unlink.md on disk by hand. If wiki/inbox/post-unlink.md is still present, run the same note file command again to finish and supersede it; if wiki/inbox/post-unlink.md is already gone and wiki/projects/post-unlink.md is filed, that note stays blocked until a qualified close exists.",
    );
    const targetPath = join(wiki, "wiki/projects/post-unlink.md");
    const unfiledPath = join(wiki, "wiki/inbox/post-unlink.md");
    expect(existsSync(targetPath)).toBe(true);
    expect(existsSync(unfiledPath)).toBe(false);
    const filedBytes = readFileSync(targetPath, "utf8");

    const cli = createNoteCli(stateHome);
    expect(await readUnfinishedCases(cli)).toEqual(["fixture-wiki.note.file"]);

    const repeat = await cli.inProcess(argv);
    expect(repeat.kind).toBe("envelope");
    if (repeat.kind !== "envelope") return;
    expect(repeat.exitCode, repeat.envelope.message).toBe(3);
    expect(repeat.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(repeat.envelope.message).toBe(
      'Unfiled note "wiki/inbox/post-unlink.md" does not exist. Repair: pass --record an existing note inside wiki/inbox/ and run note file again.',
    );
    expect(readFileSync(targetPath, "utf8")).toBe(filedBytes);
    expect(await readUnfinishedCases(cli)).toEqual(["fixture-wiki.note.file"]);

    const plainReport = spawnCliPlain(consumerCliPath, ["state", "report"], {
      extraEnv: {
        XDG_STATE_HOME: stateHome,
        FIXTURE_WIKI_INGESTION: "on",
      },
    });
    expect(plainReport.exitCode, plainReport.stderr).toBe(0);
    expect(plainReport.stdout).toContain(
      "Next step: check each listed note on disk by hand; rerunning the same note create supersedes it when the bytes match, and rerunning the same note file supersedes it when the bytes match and the unfiled copy is still present; otherwise it stays blocked until a qualified close exists.",
    );
  });

  test("refuses the unfiled folder itself as a folder rather than outside the unfiled folder", async () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/garden-shed.md": "# Garden Shed\n\n## Notes\n\nBody.\n",
      },
    });
    const before = snapshotWikiFiles(wiki);
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox", "project"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toBe(
      '"wiki/inbox" is the unfiled folder, not a note file. Repair: pass --record a note file inside wiki/inbox/ and run note file again.',
    );
    expect(snapshotWikiFiles(wiki)).toEqual(before);
  });

  test("recovers on a later day when a required field default renders a YAML mapping holding the earlier day, and still refuses a changed body", async () => {
    const mappingTable = {
      ...createWikiTable,
      families: [
        ...createWikiTable.families,
        {
          family: "log",
          folder: "wiki/logs/",
          familyFields: [
            { name: "status", value: "seed" },
            { name: "audit", value: '{run: "{{date}}"}' },
          ],
          headings: [{ name: "Notes", optional: true }],
        },
      ],
    };
    const unfiledNote = [
      "---",
      'title: "Mapping Date"',
      'created: "2026-06-10"',
      "---",
      "",
      "## Notes",
      "",
      "Check mapping-valued default recovery.",
      "",
    ].join("\n");
    const dayOneFiled = [
      "---",
      "family: log",
      'title: "Mapping Date"',
      'summary: "Mapping Date"',
      'created: "2026-06-10"',
      "tags: [example-wiki]",
      "status: seed",
      `audit: {run: "${fixedTestDay}"}`,
      "---",
      "",
      "## Notes",
      "",
      "Check mapping-valued default recovery.",
      "",
    ].join("\n");

    const wiki = familyWikiFixture({
      table: mappingTable,
      notes: {
        "wiki/inbox/mapping-date.md": unfiledNote,
        "wiki/logs/mapping-date.md": dayOneFiled,
      },
    });
    const laterCli = createNoteCli(
      newStateHome(),
      () => new Date("2026-06-16T12:00:00Z"),
    );

    const repeat = await laterCli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/mapping-date.md", "log"),
    );
    expect(repeat.kind).toBe("envelope");
    if (repeat.kind !== "envelope") return;
    expect(repeat.exitCode, repeat.envelope.message).toBe(0);
    expect(repeat.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(existsSync(join(wiki, "wiki/inbox/mapping-date.md"))).toBe(false);
    expect(readFileSync(join(wiki, "wiki/logs/mapping-date.md"), "utf8")).toBe(
      dayOneFiled,
    );
    await expectCleanWikiChecks(laterCli, wiki);

    const changedTarget = dayOneFiled.replace(
      "Check mapping-valued default recovery.",
      "Different body on disk.",
    );
    const changedWiki = familyWikiFixture({
      table: mappingTable,
      notes: {
        "wiki/inbox/mapping-date.md": unfiledNote,
        "wiki/logs/mapping-date.md": changedTarget,
      },
    });
    const beforeChanged = snapshotWikiFiles(changedWiki);

    const refused = await laterCli.inProcess(
      noteFileArgs(changedWiki, "wiki/inbox/mapping-date.md", "log"),
    );
    expect(refused.kind).toBe("envelope");
    if (refused.kind !== "envelope") return;
    expect(refused.exitCode, refused.envelope.message).toBe(3);
    expect(refused.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(refused.envelope.message).toBe(
      "Note already exists at wiki/logs/mapping-date.md. Repair: edit the existing note or change the note title and run note file again.",
    );
    expect(snapshotWikiFiles(changedWiki)).toEqual(beforeChanged);
  });
});

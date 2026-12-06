import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, realpathSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { contractFor, runInProcess } from "agent-cli-kernel";
import { diagnosticsAddon } from "agent-cli-kernel/addons/diagnostics";
import { programsAddon } from "agent-cli-kernel/addons/programs";
import { stateAddon } from "agent-cli-kernel/addons/state";
import {
  stateReportIdentity,
  wikiCoreCauses,
  wikiCoreFor,
  wikiStateFolders,
} from "agent-wiki-core/commands";
import type { WikiWriteSeam } from "../src/shared/wiki-write.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  createNoteCli,
  createWikiTable,
  expectCleanWikiChecks,
  noteFileArgs,
  readUnfinishedCases,
  snapshotWikiFiles,
} from "./support/note-create.ts";
import { fixedTestDay } from "./support/seal-check.ts";
import { testFolder } from "./support/test-folder.ts";
import { root } from "./support/wiki.ts";

const laterTestDay = "2026-06-16";

function runNoteFileWithSeam(input: {
  readonly stateHome: string;
  readonly argv: readonly string[];
  readonly fileSeam: WikiWriteSeam;
  readonly day?: string;
}) {
  const environment = { XDG_STATE_HOME: input.stateHome };
  const folders = wikiStateFolders("fixture-wiki", environment);
  const state = stateAddon({
    root: folders.state,
    report: stateReportIdentity("fixture-wiki"),
  });
  const commands = wikiCoreFor("fixture-wiki", {
    repoRoot: root,
    environment,
    state,
    family: {
      clock: () => new Date(`${input.day ?? fixedTestDay}T12:00:00Z`),
    },
    noteFileFileSeam: input.fileSeam,
  });
  const contract = contractFor({
    cli: "fixture-wiki",
    commands,
    causes: wikiCoreCauses,
    installedAddons: ["programs", "diagnostics", "state"],
    state: state.descriptor,
  });
  return runInProcess(contract, {
    addons: {
      programs: programsAddon(),
      diagnostics: diagnosticsAddon({
        cli: "fixture-wiki",
        environment,
        argv: input.argv,
      }),
    },
    emergencyRecord: state.emergencyRecord,
  })(input.argv);
}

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
    expect(run.exitCode).toBe(3);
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
      'summary: "Day One Note project note."',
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
      'summary: "Predated Note project note."',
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
    expect(stopped.exitCode).toBe(3);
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
      'summary: "Day Body project note."',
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
    expect(run.exitCode).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toBe(
      "Note already exists at wiki/projects/day-body.md. Repair: edit the existing note or change the note title and run note file again.",
    );
    expect(snapshotWikiFiles(wiki)).toEqual(before);
  });
});

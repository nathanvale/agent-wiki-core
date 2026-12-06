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
import { familyWikiFixture } from "./support/family-wiki.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  createNoteCli,
  createWikiTable,
  expectCleanWikiChecks,
  noteFileArgs,
  readUnfinishedCases,
} from "./support/note-create.ts";
import { fixedTestDay } from "./support/seal-check.ts";
import { testFolder } from "./support/test-folder.ts";
import { root } from "./support/wiki.ts";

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
    const environment = { XDG_STATE_HOME: stateHome };
    const folders = wikiStateFolders("fixture-wiki", environment);
    const state = stateAddon({
      root: folders.state,
      report: stateReportIdentity("fixture-wiki"),
    });
    const commands = wikiCoreFor("fixture-wiki", {
      repoRoot: root,
      environment,
      state,
      family: { clock: () => new Date(`${fixedTestDay}T12:00:00Z`) },
      noteFileFileSeam: {
        unlink: () => {
          throw new Error("simulated crash before remove");
        },
      },
    });
    const contract = contractFor({
      cli: "fixture-wiki",
      commands,
      causes: wikiCoreCauses,
      installedAddons: ["programs", "diagnostics", "state"],
      state: state.descriptor,
    });
    const argv = noteFileArgs(wiki, "wiki/inbox/fault-seam.md", "project");
    const run = await runInProcess(contract, {
      addons: {
        programs: programsAddon(),
        diagnostics: diagnosticsAddon({
          cli: "fixture-wiki",
          environment,
          argv,
        }),
      },
      emergencyRecord: state.emergencyRecord,
    })(argv);

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_NOTE_FILE_UNCONFIRMED");
    expect(existsSync(join(wiki, "wiki/projects/fault-seam.md"))).toBe(true);
    expect(existsSync(join(wiki, "wiki/inbox/fault-seam.md"))).toBe(true);

    const cli = createNoteCli(stateHome);
    expect(await readUnfinishedCases(cli)).toEqual(["fixture-wiki.note.file"]);

    const freshCli = createNoteCli();
    const repeat = await freshCli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/fault-seam.md", "project"),
    );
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
});

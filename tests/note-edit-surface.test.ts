import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { stateAddon } from "agent-cli-kernel/addons/state";
import {
  stateReportIdentity,
  wikiCoreFor,
  wikiStateFolders,
} from "agent-wiki-core/commands";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readUnfinishedCases } from "./support/note-create.ts";
import {
  makeNoteEditCli,
  makeNoteEditWiki,
  readPlanFingerprints,
  writeEditFile,
} from "./support/note-edit-cli.ts";
import { root } from "./support/wiki.ts";

describe("note edit state-only mount surface (S4)", () => {
  test("mounts note edit plan, note edit apply, and note edit example under state-only wikiCoreFor without ingestion", () => {
    const stateHome = newStateHome();
    const environment = { XDG_STATE_HOME: stateHome };
    const folders = wikiStateFolders("state-only-wiki", environment);
    const state = stateAddon({
      root: folders.state,
      report: stateReportIdentity("state-only-wiki"),
    });

    const stateOnlyCommands = wikiCoreFor("state-only-wiki", {
      repoRoot: root,
      environment,
      state,
    });
    const identities = stateOnlyCommands.map((entry) => entry.commandIdentity);

    expect(identities).toContain("state-only-wiki.note.edit.plan");
    expect(identities).toContain("state-only-wiki.note.edit.apply");
    expect(identities).toContain("state-only-wiki.note.edit.example");
    expect(identities).toContain("state-only-wiki.state.report");
    expect(identities).not.toContain("state-only-wiki.ingestion-batch.plan");
    expect(identities).not.toContain("state-only-wiki.ingestion-batch.push");

    const readOnlyCommands = wikiCoreFor("read-only-wiki", {
      repoRoot: root,
      environment,
    });
    const readOnlyIdentities = readOnlyCommands.map(
      (entry) => entry.commandIdentity,
    );
    expect(readOnlyIdentities).not.toContain("read-only-wiki.note.edit.plan");
    expect(readOnlyIdentities).not.toContain("read-only-wiki.note.edit.apply");
    expect(readOnlyIdentities).not.toContain(
      "read-only-wiki.note.edit.example",
    );
  });

  test("runs note edit plan and note edit apply end-to-end on a state-only mount without ingestion", async () => {
    const wiki = makeNoteEditWiki();
    const stateHome = newStateHome();
    const cli = makeNoteEditCli({ stateHome, stateOnly: true });
    const editFile = writeEditFile({
      headerWrites: [
        { name: "serves", value: "Operations" },
        { name: "area", value: true },
      ],
      sectionLineEdits: [
        {
          kind: "append",
          section: "Overview",
          line: "- State-only edit landed cleanly.",
        },
      ],
    });

    const planned = await cli.inProcess([
      "note",
      "edit",
      "plan",
      "--wiki",
      wiki,
      "--note",
      "wiki/projects/garden-shed.md",
      "--edit-file",
      editFile,
    ]);
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    expect(planned.exitCode, planned.envelope.message).toBe(0);
    expect(planned.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
    const planFields = readPlanFingerprints(planned.envelope.result.data);
    expect(planFields.status).toBe("ready");

    const applied = await cli.inProcess([
      "note",
      "edit",
      "apply",
      "--wiki",
      wiki,
      "--note",
      "wiki/projects/garden-shed.md",
      "--edit-file",
      editFile,
      "--base-fingerprint",
      planFields.baseFingerprint,
      "--after-fingerprint",
      planFields.afterFingerprint,
    ]);
    expect(applied.kind).toBe("envelope");
    if (applied.kind !== "envelope") return;
    expect(applied.exitCode, applied.envelope.message).toBe(0);
    expect(applied.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(readPlanFingerprints(applied.envelope.result.data).status).toBe(
      "updated",
    );

    const onDisk = readFileSync(
      join(wiki, "wiki/projects/garden-shed.md"),
      "utf8",
    );
    expect(onDisk).toContain("serves: Operations");
    expect(onDisk).toContain("area: true");
    expect(onDisk).toContain("- State-only edit landed cleanly.");
    expect(await readUnfinishedCases(cli)).toEqual([]);
  });
});

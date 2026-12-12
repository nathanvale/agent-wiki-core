import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  appliedBriefWiki,
  briefRefreshRecords,
  fieldAt,
  handEditBrief,
  handEditedPlainLine,
  runBriefRefreshInProcess,
} from "./support/brief-refresh.ts";
import { draftAuditClock } from "./support/chapter-apply.ts";
import { storedIn, unfinishedCountIn } from "./support/ingestion-wiki.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";

const renameFault = "EIO: i/o error, rename";

const folderCommitFault = "EIO: i/o error, fsync";

function ownerNoteRowsIn(wiki: string): readonly string[] {
  const folder = join(wiki, "weekly-log");
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((name) => name.endsWith(".tsv"))
    .flatMap((name) => readFileSync(join(folder, name), "utf8").split("\n"))
    .filter((line) => line.includes("owner-note\t"));
}

function rescuedTexts(stateHome: string): readonly (string | null)[] {
  return storedIn(stateHome)
    .items.filter((item) => item.source === "reflection")
    .map((item) => item.text);
}

async function logRenameFailingWiki() {
  const fixture = await appliedBriefWiki();
  handEditBrief(fixture.notePath);
  const seam = { failing: true, folderCommitFailing: false };
  const cli = fixtureWiki({
    environment: { XDG_STATE_HOME: fixture.stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date(draftAuditClock),
    },
    weeklyLogApplyFileSeam: {
      rename: (fromPath, toPath) => {
        if (seam.failing) throw new Error(renameFault);
        renameSync(fromPath, toPath);
      },
      fsyncFolder: () => {
        if (seam.folderCommitFailing) throw new Error(folderCommitFault);
      },
    },
  });
  return { ...fixture, cli, seam };
}

describe("brief refresh --all --rescue when the owner-note row cannot be written", () => {
  test("after the reflection is stored the run ends unconfirmed, a rerun that stores nothing new is a completed refusal, and the next run settles with one reflection and one owner-note row", async () => {
    const { stateHome, wiki, cli, seam } = await logRenameFailingWiki();

    const stored = await runBriefRefreshInProcess(cli, wiki, [
      "--all",
      "--rescue",
    ]);
    expect(stored.exitCode, stored.envelope.message).not.toBe(0);
    expect(stored.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_UNCONFIRMED",
    );
    expect(rescuedTexts(stateHome)).toEqual([handEditedPlainLine]);
    expect(ownerNoteRowsIn(wiki)).toEqual([]);
    expect(await unfinishedCountIn(stateHome)).toBe(1);

    const nothingNew = await runBriefRefreshInProcess(cli, wiki, [
      "--all",
      "--rescue",
    ]);
    expect(nothingNew.exitCode, nothingNew.envelope.message).toBe(0);
    expect(nothingNew.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    const records = briefRefreshRecords(nothingNew.envelope.result.data)[
      "records"
    ];
    const finding = fieldAt(records, [0, "finding"]);
    expect(String(finding)).toMatch(new RegExp(`^${renameFault}\\. Repair: `));
    expect(records).toEqual([
      { status: "refused", record: "person_ada", finding },
    ]);
    expect(rescuedTexts(stateHome)).toEqual([handEditedPlainLine]);
    expect(ownerNoteRowsIn(wiki)).toEqual([]);

    seam.failing = false;
    const settled = await runBriefRefreshInProcess(cli, wiki, [
      "--all",
      "--rescue",
    ]);
    expect(settled.exitCode, settled.envelope.message).toBe(0);
    expect(
      fieldAt(briefRefreshRecords(settled.envelope.result.data)["records"], [
        0,
        "status",
      ]),
    ).toBe("rescued");
    expect(rescuedTexts(stateHome)).toEqual([handEditedPlainLine]);
    expect(ownerNoteRowsIn(wiki)).toHaveLength(1);
    expect(await unfinishedCountIn(stateHome)).toBe(0);
  });

  test("a rerun whose owner-note row is renamed into place but whose folder cannot be committed ends unconfirmed, not a completed refusal", async () => {
    const { stateHome, wiki, cli, seam } = await logRenameFailingWiki();
    const stored = await runBriefRefreshInProcess(cli, wiki, [
      "--all",
      "--rescue",
    ]);
    expect(stored.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_UNCONFIRMED",
    );

    seam.failing = false;
    seam.folderCommitFailing = true;
    const renamed = await runBriefRefreshInProcess(cli, wiki, [
      "--all",
      "--rescue",
    ]);
    expect(renamed.exitCode, renamed.envelope.message).not.toBe(0);
    expect(renamed.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_UNCONFIRMED",
    );
    expect(ownerNoteRowsIn(wiki)).toHaveLength(1);
    expect(await unfinishedCountIn(stateHome)).toBe(1);

    seam.folderCommitFailing = false;
    const settled = await runBriefRefreshInProcess(cli, wiki, [
      "--all",
      "--rescue",
    ]);
    expect(settled.exitCode, settled.envelope.message).toBe(0);
    expect(rescuedTexts(stateHome)).toEqual([handEditedPlainLine]);
    expect(ownerNoteRowsIn(wiki)).toHaveLength(1);
    expect(await unfinishedCountIn(stateHome)).toBe(0);
  });
});

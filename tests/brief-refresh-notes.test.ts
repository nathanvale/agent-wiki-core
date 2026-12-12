import { describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  briefRefreshRecords,
  pushCalendarItems,
  runBriefRefreshInProcess,
} from "./support/brief-refresh.ts";
import {
  createChapterApplyWiki,
  draftAuditClock,
  runChapterApplyInProcess,
  setupCleanFirstChapterWiki,
} from "./support/chapter-apply.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { exampleDeclarationsOracle } from "./support/ingestion.ts";
import { runNoteCheck } from "./support/note-check.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { testFolder } from "./support/test-folder.ts";
import { cleanDraftRow } from "./support/weekly-log-apply.ts";

const adaNote = "wiki/people/ada-mercer.md";

function briefCli(stateHome: string) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    ingestionSources: {
      ...exampleDeclarationsOracle.sources,
      calendar: { channels: ["meeting"], scheduled: true as const },
    },
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date(draftAuditClock),
    },
  });
}

async function refreshedWiki() {
  const wiki = createChapterApplyWiki();
  mkdirSync(join(wiki, "weekly-log"), { recursive: true });
  writeFileSync(
    join(wiki, "weekly-log", "2026.tsv"),
    `${weeklyLogHeader}\n${cleanDraftRow({
      kind: "commitment",
      what: "Return the seed tray.",
    })}\n`,
    "utf8",
  );
  const cli = briefCli(newStateHome());
  await pushCalendarItems(cli, wiki, [
    { id: "cal-1", record: "person_ada", occurred: "2026-05-20T09:00:00Z" },
  ]);
  const run = await runBriefRefreshInProcess(cli, wiki, [
    "--record",
    "person_ada",
  ]);
  return { wiki, cli, run };
}

function brokenCopy(wiki: string, from: string, to: string): string {
  const copy = join(testFolder("brief-refresh-note-copy-"), "wiki");
  cpSync(wiki, copy, { recursive: true });
  const notePath = join(copy, adaNote);
  const before = readFileSync(notePath, "utf8");
  const after = before.replace(from, to);
  if (after === before) throw new Error(`Expected "${from}" in the note.`);
  writeFileSync(notePath, after, "utf8");
  return copy;
}

describe("brief refresh notes pass note check", () => {
  test("a refreshed note passes note check, and a copy missing the empty quote line fails MD032 for the brief and MD058 for Coming up", async () => {
    const { wiki, run } = await refreshedWiki();
    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(briefRefreshRecords(run.envelope.result.data)["records"]).toEqual([
      {
        status: "written",
        record: "person_ada",
        headingsWritten: ["The story so far", "Coming up"],
      },
    ]);
    const passing = runNoteCheck(["--wiki", wiki]);
    expect(passing.exitCode, passing.envelope.message).toBe(0);

    const briefHeading =
      "> [!info] The story so far · rebuilt nightly, last 15 May 1:00 pm\n";
    const briefCopy = brokenCopy(wiki, `${briefHeading}>\n`, briefHeading);
    const briefRun = runNoteCheck(["--wiki", briefCopy]);
    expect(briefRun.exitCode, briefRun.envelope.message).toBe(3);
    expect(briefRun.envelope.message).toContain("[MD032]");
    expect(briefRun.envelope.message).not.toContain("[MD058]");

    const comingUpHeading =
      "> [!info] Coming up · rebuilt nightly, last 15 May 1:00 pm\n";
    const comingUpCopy = brokenCopy(
      wiki,
      `${comingUpHeading}>\n`,
      comingUpHeading,
    );
    const comingUpRun = runNoteCheck(["--wiki", comingUpCopy]);
    expect(comingUpRun.exitCode, comingUpRun.envelope.message).toBe(3);
    expect(comingUpRun.envelope.message).toContain("[MD058]");
    expect(comingUpRun.envelope.message).not.toContain("[MD032]");
  });

  test("evidence show resolves brief 2 on a refreshed note to its log row", async () => {
    const { wiki, cli, run } = await refreshedWiki();
    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(readFileSync(join(wiki, adaNote), "utf8")).toContain(
      "> - **Open loop:** Return the seed tray.",
    );
    const shown = await cli.inProcess([
      "evidence",
      "show",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--reference",
      "brief 2",
    ]);
    if (shown.kind !== "envelope") throw new Error("Expected an envelope.");
    expect(shown.exitCode, shown.envelope.message).toBe(0);
    expect(shown.envelope.result.data).toMatchObject({
      kind: "claim",
      address: "brief 2",
      heading: "The story so far",
      claim: {
        position: 2,
        line: "- **Open loop:** Return the seed tray.",
        entries: [{ kind: "log", raw: "log L1", withheld: false }],
      },
    });
  });

  test("brief refresh, then chapter apply, then brief refresh replies unchanged with a birthday listed", async () => {
    const fixture = await setupCleanFirstChapterWiki({
      includeStandingFacts: true,
      birthdays: (_recordId, from, to) =>
        Promise.resolve(
          [{ date: "2026-06-04", contactSource: "google" }].filter(
            (row) => row.date >= from && row.date <= to,
          ),
        ),
    });
    const refresh = () =>
      runBriefRefreshInProcess(fixture.cli, fixture.wiki, [
        "--record",
        "person_ada",
      ]);
    const first = await refresh();
    expect(first.exitCode, first.envelope.message).toBe(0);
    const applied = await runChapterApplyInProcess(
      fixture.cli,
      fixture.wiki,
      fixture.draftPath,
    );
    expect(applied.exitCode, applied.envelope.message).toBe(0);
    const appliedBytes = readFileSync(fixture.notePath);
    const again = await refresh();
    expect(again.exitCode, again.envelope.message).toBe(0);
    expect(briefRefreshRecords(again.envelope.result.data)["records"]).toEqual([
      { status: "unchanged", record: "person_ada" },
    ]);
    expect(readFileSync(fixture.notePath)).toEqual(appliedBytes);
    const text = appliedBytes.toString("utf8");
    expect(text).toContain("> | 2026-06-04 | Birthday |");
    expect(text).toContain("| Meeting spot |");
    expect(text.toLowerCase()).not.toContain("birthday:");
    expect(text).not.toMatch(/^\| Birthday/mu);
  });
});

import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import {
  appliedBriefWiki,
  briefRefreshRecords,
  fieldAt,
  handEditBrief,
  markedBlockText,
  runBriefRefreshInProcess,
  writeSecondPerson,
} from "./support/brief-refresh.ts";
import {
  deleteMarkedBlock,
  draftAuditClock,
  overwriteNoteFile,
  readLatestBlockEntries,
} from "./support/chapter-apply.ts";
import { readRawPendingAndEntries } from "./support/chapter-apply-settle.ts";
import { storeFingerprint } from "./support/reflection-add.ts";
import {
  exitCodeOf,
  runFixtureCliProcess,
  startPausedFixtureProcess,
} from "./support/fixture-process.ts";
import {
  storePathIn,
  storedIn,
  unfinishedCountIn,
} from "./support/ingestion-wiki.ts";
import { parseJsonRecord, readObject } from "./support/json.ts";
import { cleanDraftRow } from "./support/weekly-log-apply.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

function briefProcessEnv(
  stateHome: string,
  crashAt: string,
): Record<string, string> {
  return {
    XDG_STATE_HOME: stateHome,
    HOME: stateHome,
    FIXTURE_CRASH_AT: crashAt,
    FIXTURE_WIKI_INGESTION: "on",
    FIXTURE_WIKI_RELATIONSHIP: "on",
    FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
    FIXTURE_WIKI_CLOCK: draftAuditClock,
  };
}

async function deletedComingUpWiki() {
  const fixture = await appliedBriefWiki();
  const applied = readFileSync(fixture.notePath, "utf8");
  overwriteNoteFile(fixture.notePath, deleteMarkedBlock(applied, "Coming up"));
  return { ...fixture, applied };
}

function ownerNoteRowCount(wiki: string): number {
  const folder = join(wiki, "weekly-log");
  return readdirSync(folder)
    .filter((name) => name.endsWith(".tsv"))
    .flatMap((name) => readFileSync(join(folder, name), "utf8").split("\n"))
    .filter((line) => line.split("\t")[4] === "owner-note").length;
}

function weeklyLogText(wiki: string): string {
  const folder = join(wiki, "weekly-log");
  if (!existsSync(folder)) return "no weekly-log folder";
  return readdirSync(folder)
    .toSorted()
    .map((name) => `${name}\n${readFileSync(join(folder, name), "utf8")}`)
    .join("\n");
}

async function expectUnfinishedBriefRefresh(fixture: {
  readonly wiki: string;
  readonly stateHome: string;
}): Promise<void> {
  const report = await runFixtureCliProcess({
    script: "consumer-cli.ts",
    argv: ["state", "report", "--json"],
    env: briefProcessEnv(fixture.stateHome, "never"),
  });
  expect(report, `${report.stderr}${report.stdout}`).toMatchObject({
    kind: "exited",
    exitCode: 0,
  });

  const envelope = parseJsonRecord(report.stdout, "state report stdout");
  const data = readObject(
    readObject(envelope["result"], "result", (value) => value)["data"],
    "data",
    (value) => value,
  );
  expect(data["unfinished"]).toEqual([
    expect.objectContaining({
      commandIdentity: "fixture-wiki.brief.refresh",
      resource: { kind: "wiki", path: fixture.wiki },
      store: null,
    }),
  ]);
  const plain = await runFixtureCliProcess({
    script: "consumer-cli.ts",
    argv: ["state", "report"],
    env: briefProcessEnv(fixture.stateHome, "never"),
  });
  expect(plain.stdout).toContain(
    "Next step: run the same brief refresh command again.",
  );
}

function briefArgs(wiki: string): readonly string[] {
  return [
    "brief",
    "refresh",
    "--wiki",
    wiki,
    "--record",
    "person_ada",
    "--json",
  ];
}

describe("brief refresh in a real process", () => {
  test(
    "a crash after the rename settles on the next run as unchanged",
    async () => {
      const fixture = await deletedComingUpWiki();
      const crashed = await runFixtureCliProcess({
        script: "crash-consumer-cli.ts",
        argv: briefArgs(fixture.wiki),
        env: briefProcessEnv(fixture.stateHome, "after-rename"),
      });
      expect(crashed.kind, crashed.stderr).toBe("signalled");
      const written = readFileSync(fixture.notePath, "utf8");
      expect(markedBlockText(written, "Coming up")).toBe(
        markedBlockText(fixture.applied, "Coming up"),
      );
      const storePath = storePathIn(fixture.stateHome);
      expect(readRawPendingAndEntries(storePath).pendingRows).toHaveLength(1);
      expect(await unfinishedCountIn(fixture.stateHome)).toBe(1);

      const again = await runBriefRefreshInProcess(fixture.cli, fixture.wiki, [
        "--record",
        "person_ada",
      ]);
      expect(again.exitCode, again.envelope.message).toBe(0);
      expect(
        briefRefreshRecords(again.envelope.result.data)["records"],
      ).toEqual([{ status: "unchanged", record: "person_ada" }]);
      expect(readRawPendingAndEntries(storePath).pendingRows).toEqual([]);
      expect(await unfinishedCountIn(fixture.stateHome)).toBe(0);
      expect(readFileSync(fixture.notePath, "utf8")).toBe(written);
    },
    testTimeoutForCommands(3),
  );

  test(
    "a crash before the temp file leaves the note as it was and state report names the unfinished brief refresh",
    async () => {
      const fixture = await deletedComingUpWiki();
      const deletedBytes = readFileSync(fixture.notePath);
      const crashed = await runFixtureCliProcess({
        script: "crash-consumer-cli.ts",
        argv: briefArgs(fixture.wiki),
        env: briefProcessEnv(fixture.stateHome, "before-temp-file"),
      });
      expect(crashed.kind, crashed.stderr).toBe("signalled");
      expect(readFileSync(fixture.notePath)).toEqual(deletedBytes);
      const storePath = storePathIn(fixture.stateHome);
      chmodSync(storePath, 0o000);
      try {
        const summary = await runFixtureCliProcess({
          script: "consumer-cli.ts",
          argv: ["item-store", "summary", "--wiki", fixture.wiki, "--json"],
          env: briefProcessEnv(fixture.stateHome, "never"),
        });
        expect(summary, `${summary.stderr}${summary.stdout}`).toMatchObject({
          kind: "exited",
        });
        expect(
          exitCodeOf(summary, "item-store summary on an unreadable store"),
          `${summary.stderr}${summary.stdout}`,
        ).not.toBe(0);
        await expectUnfinishedBriefRefresh(fixture);
      } finally {
        chmodSync(storePath, 0o600);
      }
      const rerun = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv: briefArgs(fixture.wiki),
        env: briefProcessEnv(fixture.stateHome, "never"),
      });
      expect(rerun, rerun.stdout).toMatchObject({
        kind: "exited",
        exitCode: 0,
      });
      expect(
        markedBlockText(readFileSync(fixture.notePath, "utf8"), "Coming up"),
      ).toBe(markedBlockText(fixture.applied, "Coming up"));
      expect(await unfinishedCountIn(fixture.stateHome)).toBe(0);
    },
    testTimeoutForCommands(4),
  );

  test(
    "a second --rescue run while the wiki lock is held is refused as held and changes no note, store or log byte",
    async () => {
      const fixture = await appliedBriefWiki();
      handEditBrief(fixture.notePath);
      const editedBytes = readFileSync(fixture.notePath);
      const storePath = storePathIn(fixture.stateHome);
      const storeBefore = storeFingerprint(storePath);
      const logBefore = weeklyLogText(fixture.wiki);
      const paused = await startPausedFixtureProcess({
        script: "crash-consumer-cli.ts",
        argv: [...briefArgs(fixture.wiki), "--rescue"],
        env: {
          ...briefProcessEnv(fixture.stateHome, "never"),
          FIXTURE_PAUSE_AT: "in-transaction",
        },
        barrier: "paused in transaction",
      });
      try {
        const held = await runBriefRefreshInProcess(fixture.cli, fixture.wiki, [
          "--record",
          "person_ada",
          "--rescue",
        ]);
        expect(held.exitCode, held.envelope.message).not.toBe(0);
        expect(held.envelope.result.causeCode).toBe("DOMAIN_WIKI_WRITE_HELD");
        expect(readFileSync(fixture.notePath)).toEqual(editedBytes);
        expect(storeFingerprint(storePath)).toBe(storeBefore);
        expect(weeklyLogText(fixture.wiki)).toBe(logBefore);
      } finally {
        const released = await paused.release();
        expect(released).toMatchObject({ kind: "exited", exitCode: 0 });
      }
      expect(ownerNoteRowCount(fixture.wiki)).toBe(1);
      expect(
        storedIn(fixture.stateHome).items.filter(
          (item) => item.source === "reflection",
        ),
      ).toHaveLength(1);
    },
    testTimeoutForCommands(4),
  );

  test(
    "plain output names each written record, the unchanged count and today",
    async () => {
      const fixture = await deletedComingUpWiki();
      const run = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv: [
          "brief",
          "refresh",
          "--wiki",
          fixture.wiki,
          "--record",
          "person_ada",
        ],
        env: briefProcessEnv(fixture.stateHome, "never"),
      });
      expect(run, run.stderr).toMatchObject({ kind: "exited", exitCode: 0 });
      expect(run.stdout).toBe(
        [
          "Brief refresh: written 1, rescued 0, unchanged 0, refused 0.",
          "Written: person_ada (Coming up).",
          "Unchanged: 0 records.",
          "Today: none.",
          "",
        ].join("\n"),
      );
    },
    testTimeoutForCommands(2),
  );

  test(
    "the fixture birthdays reader lists a birthday 20 days away and not 40, and a failing reader refuses only its record under --all",
    async () => {
      const fixture = await appliedBriefWiki();
      const beaPath = writeSecondPerson(fixture.wiki, "person_bea");
      mkdirSync(join(fixture.wiki, "weekly-log"));
      writeFileSync(
        join(fixture.wiki, "weekly-log", "2026.tsv"),
        `${weeklyLogHeader}\n${cleanDraftRow({ record: "person_bea", evidence: "chat:1" })}\n`,
        "utf8",
      );
      const beaBytes = readFileSync(beaPath);
      const run = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv: ["brief", "refresh", "--wiki", fixture.wiki, "--all", "--json"],
        env: {
          ...briefProcessEnv(fixture.stateHome, "never"),
          FIXTURE_WIKI_BIRTHDAYS: JSON.stringify({
            rows: [
              { date: "2026-06-04", contactSource: "google" },
              { date: "2026-06-24", contactSource: "google" },
            ],
            failsFor: ["person_bea"],
          }),
        },
      });
      expect(run, `${run.stderr}${run.stdout}`).toMatchObject({
        kind: "exited",
        exitCode: 0,
      });
      const result = readObject(
        parseJsonRecord(run.stdout, "brief refresh stdout")["result"],
        "result",
        (value) => value,
      );
      expect(result["causeCode"]).toBe("SUCCESS_COMPLETED");
      const records = briefRefreshRecords(result["data"])["records"];
      const beaFinding = fieldAt(records, [1, "finding"]);
      expect(String(beaFinding)).toContain("Birthdays reader threw.");
      expect(records).toEqual([
        {
          status: "written",
          record: "person_ada",
          headingsWritten: ["Coming up"],
        },
        { status: "refused", record: "person_bea", finding: beaFinding },
      ]);
      const adaText = readFileSync(fixture.notePath, "utf8");
      expect(adaText).toContain("> | 2026-06-04 | Birthday |");
      expect(adaText).not.toContain("2026-06-24");
      const comingUpEntry = readLatestBlockEntries(fixture.stateHome).findLast(
        (entry) => entry.blockKey === "Coming up",
      );
      expect(comingUpEntry?.fields).toContain("contact google");
      expect(readFileSync(beaPath)).toEqual(beaBytes);
    },
    testTimeoutForCommands(2),
  );

  test(
    "a note changed before preflight is refused with nothing captured",
    async () => {
      const fixture = await appliedBriefWiki();
      handEditBrief(fixture.notePath);
      const storePath = storePathIn(fixture.stateHome);
      const storeBefore = storeFingerprint(storePath);
      const logBefore = weeklyLogText(fixture.wiki);
      const paused = await startPausedFixtureProcess({
        script: "crash-consumer-cli.ts",
        argv: [...briefArgs(fixture.wiki), "--rescue"],
        env: {
          ...briefProcessEnv(fixture.stateHome, "never"),
          FIXTURE_PAUSE_AT: "in-transaction",
        },
        barrier: "paused in transaction",
      });
      const changed = `${readFileSync(fixture.notePath, "utf8")}\nA late line.\n`;
      overwriteNoteFile(fixture.notePath, changed);
      const released = await paused.release();
      expect(
        exitCodeOf(released, "released brief refresh --rescue"),
        `${released.stderr}${released.stdout}`,
      ).not.toBe(0);
      const result = readObject(
        parseJsonRecord(released.stdout, "brief refresh stdout")["result"],
        "result",
        (value) => value,
      );
      expect(result["causeCode"]).toBe("DOMAIN_WIKI_WRITE_REFUSED");
      expect(readFileSync(fixture.notePath, "utf8")).toBe(changed);
      expect(storeFingerprint(storePath)).toBe(storeBefore);
      expect(weeklyLogText(fixture.wiki)).toBe(logBefore);
    },
    testTimeoutForCommands(3),
  );

  test(
    "a rescue stopped after the log append and before the note write ends with one reflection and one row",
    async () => {
      const fixture = await appliedBriefWiki();
      handEditBrief(fixture.notePath);
      const crashed = await runFixtureCliProcess({
        script: "crash-consumer-cli.ts",
        argv: [...briefArgs(fixture.wiki), "--rescue"],
        env: briefProcessEnv(fixture.stateHome, "before-temp-file"),
      });
      expect(crashed.kind, crashed.stderr).toBe("signalled");
      expect(ownerNoteRowCount(fixture.wiki)).toBe(1);
      const again = await runBriefRefreshInProcess(fixture.cli, fixture.wiki, [
        "--record",
        "person_ada",
        "--rescue",
      ]);
      expect(again.exitCode, again.envelope.message).toBe(0);
      expect(
        storedIn(fixture.stateHome).items.filter(
          (item) => item.source === "reflection",
        ),
      ).toHaveLength(1);
      expect(ownerNoteRowCount(fixture.wiki)).toBe(1);
      expect(await unfinishedCountIn(fixture.stateHome)).toBe(0);
    },
    testTimeoutForCommands(3),
  );
});

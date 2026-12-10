import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { pushBatchInProcess, recordedChapter } from "./support/chapter-plan.ts";
import { readObject } from "./support/json.ts";
import { expectNoLeak, expectPlainCovers } from "./support/output-checks.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { testFolder } from "./support/test-folder.ts";
import { root, spawnCliPlain, testTimeoutForCommands } from "./support/wiki.ts";

const realProcessTimeout = testTimeoutForCommands(6);
const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
const fixedClock = "2026-05-15T12:00:00Z";

function mountedCli(stateHome: string) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date(fixedClock),
    },
  });
}

function realEnv(stateHome: string): Readonly<Record<string, string>> {
  return {
    XDG_STATE_HOME: stateHome,
    FIXTURE_WIKI_INGESTION: "on",
    FIXTURE_WIKI_RELATIONSHIP: "on",
    FIXTURE_WIKI_CLOCK: fixedClock,
    FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
  };
}

describe("spec J ticket 2: weekly-log plan plain output through real CLI", () => {
  test(
    "prints logged-through, uncited counts by source, chapter and YTD counts, at most three comingUp rows, and draft status",
    async () => {
      const seeded = await writeRecordedBlocks([
        recordedChapter({
          key: "2026-04 April",
          heading: "2026-04 April · Spring notes",
          summaryLine:
            "1 Apr to 30 Apr 2026 · 1 text · no gaps · approved by Ada",
          window: "2026-04-01 to 2026-04-30 Europe/Lisbon",
          approved: "2026-05-01 by Ada",
          appearance: "approved",
        }),
      ]);
      const cli = mountedCli(seeded.stateHome);
      await pushBatchInProcess(cli, seeded.wiki, {
        version: 1,
        source: "chat",
        window: {
          from: "2026-05-01T00:00:00Z",
          through: "2026-05-15T12:00:00Z",
        },
        records: ["person_ada"],
        items: [
          {
            id: "cited-1",
            kind: "interaction",
            record: "person_ada",
            locator: "chat:cited-1",
            occurred: "2026-05-02T10:00:00Z",
            channel: "direct",
          },
          {
            id: "uncited-1",
            kind: "interaction",
            record: "person_ada",
            locator: "chat:uncited-1",
            occurred: "2026-05-08T10:00:00Z",
            channel: "direct",
          },
          {
            id: "uncited-2",
            kind: "interaction",
            record: "person_ada",
            locator: "chat:uncited-2",
            occurred: "2026-05-09T10:00:00Z",
            channel: "direct",
          },
        ],
      });
      await pushBatchInProcess(cli, seeded.wiki, {
        version: 1,
        source: "reflection",
        window: {
          from: "2026-05-01T00:00:00Z",
          through: "2026-05-15T12:00:00Z",
        },
        records: ["person_ada"],
        items: [
          {
            id: "ref-uncited-1",
            kind: "own-words",
            record: "person_ada",
            locator: "reflection:uncited-1",
            occurred: "2026-05-11T10:00:00Z",
            text: "Noted upcoming summer bookings.",
          },
        ],
      });

      const logDir = join(seeded.wiki, "weekly-log");
      mkdirSync(logDir, { recursive: true });
      writeFileSync(
        join(logDir, "2026.tsv"),
        `${[
          weeklyLogHeader,
          "L1\t2026-05-02\t2026-W18\tperson_ada\tbooking\tFirst event.\t2026-05-20\tchat:cited-1\t-\t-\tnormal\t-",
          "L2\t2026-05-03\t2026-W18\tperson_ada\tplan\tSecond event.\t2026-05-25\tchat:cited-1\t-\t-\tnormal\t-",
          "L3\t2026-05-04\t2026-W19\tperson_ada\ttrip\tThird event.\t2026-06-01\tchat:cited-1\t-\t-\tnormal\t-",
          "L4\t2026-05-05\t2026-W19\tperson_ada\tbooking\tFourth event omitted from plain.\t2026-07-01\tchat:cited-1\t-\t-\tnormal\t-",
        ].join("\n")}\n`,
        "utf8",
      );

      const plainRun = spawnCliPlain(
        consumerCliPath,
        ["weekly-log", "plan", "--wiki", seeded.wiki, "--record", "person_ada"],
        {
          timeoutMilliseconds: realProcessTimeout,
          extraEnv: realEnv(seeded.stateHome),
        },
      );
      expect(plainRun.exitCode, plainRun.stderr).toBe(0);
      expect(plainRun.stderr).toBe("");
      expect(plainRun.stdout).toBe(
        [
          "Weekly log plan for person_ada: 3 uncited items.",
          "Draft level: normal",
          "Logged through: L4 (2026-05-05, 2026-W19)",
          "Uncited items by source:",
          "- chat: 2",
          "- reflection: 1",
          "Chapter window (2026-05-01 to 2026-05-15): 4 (booking 2, plan 1, trip 1)",
          "Year to date (2026-01-01 to 2026-05-15): 4 (booking 2, plan 1, trip 1)",
          "Coming up:",
          "- 2026-05-20 [booking] L1: First event.",
          "- 2026-05-25 [plan] L2: Second event.",
          "- 2026-06-01 [trip] L3: Third event.",
        ].join("\n") + "\n",
      );

      const jsonRun = await cli.inProcess([
        "weekly-log",
        "plan",
        "--wiki",
        seeded.wiki,
        "--record",
        "person_ada",
      ]);
      expect(jsonRun.kind).toBe("envelope");
      if (jsonRun.kind !== "envelope") return;
      const bodyLines = plainRun.stdout
        .trimEnd()
        .split("\n")
        .slice(1)
        .join("\n");
      expectPlainCovers(jsonRun.envelope.result.data, bodyLines, {
        omit: [
          "loggedThrough.kind",
          "uncited",
          "comingUp",
          "dueNotes",
          "pendingSuggestions",
          "withheldRows",
          "danglingRows",
        ],
        allowPlainLines: [
          "Uncited items by source:",
          "- chat: 2",
          "- reflection: 1",
          "Coming up:",
          "- 2026-05-20 [booking] L1: First event.",
          "- 2026-05-25 [plan] L2: Second event.",
          "- 2026-06-01 [trip] L3: Third event.",
        ],
      });

      const draftDir = testFolder("weekly-log-plain-draft-");
      const cleanDraft = join(draftDir, "clean.tsv");
      writeFileSync(
        cleanDraft,
        "L5\t2026-05-15\t2026-W20\tperson_ada\tinteraction\tDinner catch-up.\t-\tchat:uncited-1\t-\t-\tnormal\t-\n",
        "utf8",
      );
      const cleanPlain = spawnCliPlain(
        consumerCliPath,
        [
          "weekly-log",
          "plan",
          "--wiki",
          seeded.wiki,
          "--record",
          "person_ada",
          "--draft",
          cleanDraft,
        ],
        {
          timeoutMilliseconds: realProcessTimeout,
          extraEnv: realEnv(seeded.stateHome),
        },
      );
      expect(cleanPlain.exitCode, cleanPlain.stderr).toBe(0);
      expect(cleanPlain.stdout).toContain(
        "Draft (1 row for weekly-log/2026.tsv): rows await the owner's approval.",
      );

      const secretEmail = "ada.private@example.invalid";
      const badDraft = join(draftDir, "bad.tsv");
      writeFileSync(
        badDraft,
        `L9\t2026-05-15\t2026-W20\tperson_ada\tinteraction\tEmailed ${secretEmail} today.\t-\tchat:uncited-1\t-\t-\tnormal\t-\n`,
        "utf8",
      );
      const badPlain = spawnCliPlain(
        consumerCliPath,
        [
          "weekly-log",
          "plan",
          "--wiki",
          seeded.wiki,
          "--record",
          "person_ada",
          "--draft",
          badDraft,
        ],
        {
          timeoutMilliseconds: realProcessTimeout,
          extraEnv: realEnv(seeded.stateHome),
        },
      );
      expect(badPlain.exitCode, badPlain.stderr).toBe(0);
      expect(badPlain.stdout).toContain("Draft findings:");
      expect(badPlain.stdout).toContain("- line 1 [draft-audit/row-id-gap]:");
      expect(badPlain.stdout).toContain("Draft has 1 finding remaining.");
      expectNoLeak(badPlain.stdout + badPlain.stderr, [secretEmail]);
      const dataCheck = readObject(
        jsonRun.envelope.result.data,
        "dataCheck",
        (r) => r,
      );
      expect(Array.isArray(dataCheck["comingUp"])).toBe(true);
    },
    realProcessTimeout,
  );
});

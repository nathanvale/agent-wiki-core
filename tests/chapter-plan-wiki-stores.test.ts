import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  pushBatchInProcess,
  readRecordsArray,
  recordedChapter,
  runChapterPlanInProcess,
} from "./support/chapter-plan.ts";
import { runConsumerCli } from "./support/family-wiki.ts";
import {
  firstStoreId,
  newStateHome,
  secondStoreId,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { readObject, readString } from "./support/json.ts";
import {
  blockPutArgv,
  recordedRelationshipWiki,
  type RecordedBlockSpec,
} from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { root, spawnCliPlain, testTimeoutForCommands } from "./support/wiki.ts";

const realProcessTimeout = testTimeoutForCommands(8);
const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
const fixedClock = "2026-05-15T12:00:00Z";
const thirdStoreId = "33333333-3333-4333-8333-333333333333";

function mountedPlanCli(stateHome: string) {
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

function wikiForStore(storeId: string): string {
  const wiki = recordedRelationshipWiki({ relationship: "" });
  writeFileSync(
    join(wiki, "item-store-id.json"),
    JSON.stringify({ version: 1, storeId }),
  );
  return wiki;
}

async function seedWikiBlocks(
  writer: ReturnType<typeof fixtureWiki>,
  wiki: string,
  blocks: readonly RecordedBlockSpec[],
): Promise<void> {
  for (const block of blocks) {
    const put = await writer.inProcess(blockPutArgv(wiki, block));
    expect(put.kind).toBe("envelope");
    if (put.kind !== "envelope") {
      throw new Error("Expected envelope from fixture-block put.");
    }
    expect(put.exitCode, put.envelope.message).toBe(0);
  }
}

function itemLocatorsOf(planData: unknown): readonly string[] {
  const record = readObject(planData, "planData", (fields) => fields);
  return readRecordsArray(record["items"], "planData.items").map((item, i) =>
    readString(item["locator"], `planData.items[${String(i)}].locator`),
  );
}

function coverageGapSourcesOf(planData: unknown): readonly string[] {
  const record = readObject(planData, "planData", (fields) => fields);
  return readRecordsArray(record["coverageGaps"], "planData.coverageGaps").map(
    (gap, i) =>
      readString(gap["source"], `planData.coverageGaps[${String(i)}].source`),
  );
}

describe("spec D check 7: two wikis through one mounted tool", () => {
  test(
    "alternating two wikis returns only each wiki's items and coverage in process and as a real process without creating or altering store files",
    async () => {
      const stateHome = newStateHome();
      const marchChapter = recordedChapter({
        key: "2026-03 March",
        heading: "2026-03 March · Early spring",
        summaryLine:
          "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada",
        window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
        approved: "2026-04-02 by Ada",
        appearance: "approved",
      });

      const firstWiki = wikiForStore(firstStoreId);
      const secondWiki = wikiForStore(secondStoreId);
      const emptyWiki = wikiForStore(thirdStoreId);

      const cli = mountedPlanCli(stateHome);
      await seedWikiBlocks(cli, firstWiki, [marchChapter]);
      await seedWikiBlocks(cli, secondWiki, [marchChapter]);

      await pushBatchInProcess(cli, firstWiki, {
        version: 1,
        source: "chat",
        window: {
          from: "2026-03-31T23:00:00Z",
          through: "2026-04-30T23:00:00Z",
        },
        records: ["person_ada"],
        items: [
          {
            id: "alpha-1",
            kind: "interaction",
            record: "person_ada",
            locator: "chat:alpha-1",
            occurred: "2026-04-05T10:00:00Z",
            channel: "direct",
          },
          {
            id: "alpha-2",
            kind: "interaction",
            record: "person_ada",
            locator: "chat:alpha-2",
            occurred: "2026-04-12T10:00:00Z",
            channel: "direct",
          },
        ],
      });

      await pushBatchInProcess(cli, secondWiki, {
        version: 1,
        source: "mail",
        window: {
          from: "2026-03-31T23:00:00Z",
          through: "2026-04-30T23:00:00Z",
        },
        records: ["person_ada"],
        items: [
          {
            id: "beta-1",
            kind: "interaction",
            record: "person_ada",
            locator: "mail:beta-1",
            occurred: "2026-04-08T10:00:00Z",
            channel: "inbox",
          },
        ],
      });

      const firstStorePath = storePathIn(stateHome, firstStoreId);
      const secondStorePath = storePathIn(stateHome, secondStoreId);
      const emptyStorePath = storePathIn(stateHome, thirdStoreId);
      const firstBytesBefore = readFileSync(firstStorePath);
      const secondBytesBefore = readFileSync(secondStorePath);
      expect(existsSync(emptyStorePath)).toBe(false);

      const sequence = [
        {
          wiki: firstWiki,
          items: ["chat:alpha-1", "chat:alpha-2"],
          gaps: ["mail"],
        },
        { wiki: secondWiki, items: ["mail:beta-1"], gaps: ["chat"] },
        { wiki: emptyWiki, items: [], gaps: ["chat", "mail"] },
        {
          wiki: firstWiki,
          items: ["chat:alpha-1", "chat:alpha-2"],
          gaps: ["mail"],
        },
        { wiki: secondWiki, items: ["mail:beta-1"], gaps: ["chat"] },
      ] as const;

      for (const step of sequence) {
        const inProcessData = await runChapterPlanInProcess(cli, step.wiki);
        expect(itemLocatorsOf(inProcessData)).toEqual(step.items);
        expect(coverageGapSourcesOf(inProcessData)).toEqual(step.gaps);
      }

      const env = {
        XDG_STATE_HOME: stateHome,
        FIXTURE_WIKI_INGESTION: "on",
        FIXTURE_WIKI_RELATIONSHIP: "on",
        FIXTURE_WIKI_CLOCK: fixedClock,
        FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
      };
      for (const step of sequence) {
        const jsonRun = runConsumerCli(
          ["chapter", "plan", "--wiki", step.wiki, "--record", "person_ada"],
          realProcessTimeout,
          env,
        );
        expect(jsonRun.exitCode, jsonRun.envelope.message).toBe(0);
        expect(itemLocatorsOf(jsonRun.envelope.result.data)).toEqual(
          step.items,
        );
        expect(coverageGapSourcesOf(jsonRun.envelope.result.data)).toEqual(
          step.gaps,
        );
      }

      const firstPlain = spawnCliPlain(
        consumerCliPath,
        ["chapter", "plan", "--wiki", firstWiki, "--record", "person_ada"],
        { timeoutMilliseconds: realProcessTimeout, extraEnv: env },
      );
      expect(firstPlain.exitCode, firstPlain.stderr).toBe(0);
      expect(firstPlain.stdout).toContain("- mail: 2026-04-01 to 2026-04-30");
      expect(firstPlain.stdout).not.toContain("- chat:");

      const secondPlain = spawnCliPlain(
        consumerCliPath,
        ["chapter", "plan", "--wiki", secondWiki, "--record", "person_ada"],
        { timeoutMilliseconds: realProcessTimeout, extraEnv: env },
      );
      expect(secondPlain.exitCode, secondPlain.stderr).toBe(0);
      expect(secondPlain.stdout).toContain("- chat: 2026-04-01 to 2026-04-30");
      expect(secondPlain.stdout).not.toContain("- mail:");

      expect(
        Buffer.compare(firstBytesBefore, readFileSync(firstStorePath)),
      ).toBe(0);
      expect(
        Buffer.compare(secondBytesBefore, readFileSync(secondStorePath)),
      ).toBe(0);
      expect(existsSync(emptyStorePath)).toBe(false);
    },
    realProcessTimeout * 2,
  );
});

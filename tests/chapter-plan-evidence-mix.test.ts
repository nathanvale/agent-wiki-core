import { describe, expect, test } from "bun:test";
import type { IngestionDeclarations } from "agent-wiki-core/ingestion";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  pushBatchInProcess,
  recordedChapter,
  runChapterPlanInProcess,
} from "./support/chapter-plan.ts";
import { runConsumerCli } from "./support/family-wiki.ts";
import { exampleDeclarationsOracle } from "./support/ingestion.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const realProcessTimeout = testTimeoutForCommands(5);

describe("spec D check 3: counts by kind, contact episodes and selected items", () => {
  test(
    "counts six chat items on one day as one written contact episode and 6 texts, splits across local midnight, groups channelless items under source, separates written and other sources on one channel, and lists locators and reflection text",
    async () => {
      const customSources: IngestionDeclarations["sources"] = {
        ...exampleDeclarationsOracle.sources,
        call: { channels: ["direct"] },
      };
      const base = await writeRecordedBlocks([
        recordedChapter({
          key: "2026-03 March",
          heading: "2026-03 March · Spring beds cleared",
          summaryLine:
            "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada",
          window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
          approved: "2026-04-02 by Ada",
          appearance: "approved",
          readThrough: "0",
        }),
      ]);

      const cli = fixtureWiki({
        environment: { XDG_STATE_HOME: base.stateHome },
        ingestion: true,
        ingestionSources: customSources,
        relationship: {
          ...defaultCombinedRelationshipSettings,
          chapterLength: "monthly",
          clock: () => new Date("2026-05-15T12:00:00Z"),
        },
      });

      const sixChatItems = [1, 2, 3, 4, 5, 6].map((index) => ({
        id: `chat-day1-${String(index)}`,
        kind: "interaction",
        record: "person_ada",
        locator: `chat:day1-${String(index)}`,
        occurred: `2026-04-10T10:0${String(index)}:00+01:00`,
        channel: "direct",
      }));
      await pushBatchInProcess(cli, base.wiki, {
        version: 1,
        source: "chat",
        window: {
          from: "2026-04-10T00:00:00+01:00",
          through: "2026-04-11T00:00:00+01:00",
        },
        records: ["person_ada"],
        items: sixChatItems,
      });

      const expectedSixOnly = {
        window: {
          firstLocalDate: "2026-04-01",
          lastLocalDate: "2026-04-30",
          timeZone: "Europe/Lisbon",
        },
        chapterKey: "2026-04",
        due: true,
        dueOn: "2026-05-01",
        chapterLength: "monthly",
        skippedSpan: null,
        summaryNow: "Ada coordinates community garden plots.",
        cutoff: "2026-05-15T13:00:00+01:00",
        counted: [{ name: "texts", count: 6 }],
        contactEpisodes: {
          written: 1,
          other: 0,
          byChannel: [{ channel: "direct", class: "written", count: 1 }],
        },
        items: sixChatItems.map((item) => ({
          localDay: "2026-04-10",
          source: "chat",
          channel: "direct",
          kind: "interaction",
          locator: item.locator,
          isNew: true,
          late: false,
        })),
      };

      expect(await runChapterPlanInProcess(cli, base.wiki)).toEqual(
        expectedSixOnly,
      );

      const realRun = runConsumerCli(
        ["chapter", "plan", "--wiki", base.wiki, "--record", "person_ada"],
        realProcessTimeout,
        {
          XDG_STATE_HOME: base.stateHome,
          FIXTURE_WIKI_INGESTION: "on",
          FIXTURE_WIKI_RELATIONSHIP: "on",
          FIXTURE_WIKI_CLOCK: "2026-05-15T12:00:00Z",
          FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
        },
      );
      expect(realRun.exitCode, realRun.envelope.message).toBe(0);
      expect(realRun.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
      expect(realRun.envelope.result.data).toEqual(expectedSixOnly);

      await pushBatchInProcess(cli, base.wiki, {
        version: 1,
        source: "chat",
        window: {
          from: "2026-04-12T22:00:00Z",
          through: "2026-04-13T01:00:00Z",
        },
        records: ["person_ada"],
        items: [
          {
            id: "midnight-before",
            kind: "interaction",
            record: "person_ada",
            locator: "chat:midnight-before",
            occurred: "2026-04-12T22:59:00Z",
            channel: "direct",
          },
          {
            id: "midnight-after",
            kind: "interaction",
            record: "person_ada",
            locator: "chat:midnight-after",
            occurred: "2026-04-12T23:01:00Z",
            channel: "direct",
          },
        ],
      });

      await pushBatchInProcess(cli, base.wiki, {
        version: 1,
        source: "mail",
        window: {
          from: "2026-04-14T00:00:00Z",
          through: "2026-04-15T00:00:00Z",
        },
        records: ["person_ada"],
        items: [
          {
            id: "mail-no-channel",
            kind: "interaction",
            record: "person_ada",
            locator: "mail:no-channel-1",
            occurred: "2026-04-14T09:00:00Z",
          },
        ],
      });

      await pushBatchInProcess(cli, base.wiki, {
        version: 1,
        source: "call",
        window: {
          from: "2026-04-10T00:00:00+01:00",
          through: "2026-04-11T00:00:00+01:00",
        },
        records: ["person_ada"],
        items: [
          {
            id: "call-same-day-channel",
            kind: "interaction",
            record: "person_ada",
            locator: "call:same-day-1",
            occurred: "2026-04-10T11:00:00+01:00",
            channel: "direct",
          },
        ],
      });

      await pushBatchInProcess(cli, base.wiki, {
        version: 1,
        source: "reflection",
        window: {
          from: "2026-04-15T00:00:00Z",
          through: "2026-04-16T00:00:00Z",
        },
        records: ["person_ada"],
        items: [
          {
            id: "refl-1",
            kind: "own-words",
            record: "person_ada",
            locator: "reflection:refl-1",
            occurred: "2026-04-15T08:00:00Z",
            text: "We walked by the river after the seed swap.",
          },
        ],
      });

      expect(await runChapterPlanInProcess(cli, base.wiki)).toEqual({
        window: {
          firstLocalDate: "2026-04-01",
          lastLocalDate: "2026-04-30",
          timeZone: "Europe/Lisbon",
        },
        chapterKey: "2026-04",
        due: true,
        dueOn: "2026-05-01",
        chapterLength: "monthly",
        skippedSpan: null,
        summaryNow: "Ada coordinates community garden plots.",
        cutoff: "2026-05-15T13:00:00+01:00",
        counted: [
          { name: "texts", count: 8 },
          { name: "email", count: 1 },
        ],
        contactEpisodes: {
          written: 4,
          other: 1,
          byChannel: [
            { channel: "direct", class: "written", count: 3 },
            { channel: "mail", class: "written", count: 1 },
            { channel: "direct", class: "other", count: 1 },
          ],
        },
        items: [
          ...sixChatItems.map((item) => ({
            localDay: "2026-04-10",
            source: "chat",
            channel: "direct",
            kind: "interaction",
            locator: item.locator,
            isNew: true,
            late: false,
          })),
          {
            localDay: "2026-04-10",
            source: "call",
            channel: "direct",
            kind: "interaction",
            locator: "call:same-day-1",
            isNew: true,
            late: false,
          },
          {
            localDay: "2026-04-12",
            source: "chat",
            channel: "direct",
            kind: "interaction",
            locator: "chat:midnight-before",
            isNew: true,
            late: false,
          },
          {
            localDay: "2026-04-13",
            source: "chat",
            channel: "direct",
            kind: "interaction",
            locator: "chat:midnight-after",
            isNew: true,
            late: false,
          },
          {
            localDay: "2026-04-14",
            source: "mail",
            channel: null,
            kind: "interaction",
            locator: "mail:no-channel-1",
            isNew: true,
            late: false,
          },
          {
            localDay: "2026-04-15",
            source: "reflection",
            channel: null,
            kind: "own-words",
            locator: "reflection:refl-1",
            isNew: true,
            late: false,
            text: "We walked by the river after the seed swap.",
          },
        ],
      });
    },
    realProcessTimeout,
  );
});

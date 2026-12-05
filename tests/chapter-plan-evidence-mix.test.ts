import { describe, expect, test } from "bun:test";
import type { IngestionDeclarations } from "agent-wiki-core/ingestion";
import { localDayOf } from "agent-wiki-core/notes";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  pushBatchInProcess,
  readRecordsArray,
  recordedChapter,
  runChapterPlanInProcess,
} from "./support/chapter-plan.ts";
import { runConsumerCli } from "./support/family-wiki.ts";
import { exampleDeclarationsOracle } from "./support/ingestion.ts";
import { readObject } from "./support/json.ts";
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

  test("generated matrix pins selection, inclusive cutoff, contact episode grouping and counted invariants across zones", async () => {
    const zones = ["UTC", "Europe/Lisbon", "Australia/Sydney"] as const;
    const cutoffIso = "2026-04-15T12:00:00Z";
    const cutoffMs = Date.parse(cutoffIso);

    const sourceSpecs: IngestionDeclarations["sources"] = {
      chat: {
        channels: ["direct", "group"],
        countName: { one: "text", many: "texts" },
      },
      mail: { channels: ["inbox"] },
      call: {
        channels: ["direct"],
        countName: { one: "call", many: "calls" },
      },
      calendar: { channels: [] },
      reflection: { channels: [] },
    };

    const candidateItems = [
      {
        source: "chat",
        id: "at-cutoff",
        kind: "interaction",
        channel: "direct",
        occurred: cutoffIso,
      },
      {
        source: "chat",
        id: "after-cutoff",
        kind: "interaction",
        channel: "direct",
        occurred: "2026-04-15T12:00:01Z",
      },
      {
        source: "chat",
        id: "day-edge-1",
        kind: "interaction",
        channel: "group",
        occurred: "2026-04-10T23:30:00Z",
      },
      {
        source: "chat",
        id: "day-edge-2",
        kind: "interaction",
        channel: "group",
        occurred: "2026-04-11T00:30:00Z",
      },
      {
        source: "mail",
        id: "mail-no-ch",
        kind: "interaction",
        channel: undefined,
        occurred: "2026-04-08T14:00:00Z",
      },
      {
        source: "call",
        id: "call-1",
        kind: "interaction",
        channel: "direct",
        occurred: cutoffIso,
      },
      {
        source: "calendar",
        id: "cal-1",
        kind: "interaction",
        channel: undefined,
        occurred: "2026-04-09T09:00:00Z",
      },
      {
        source: "reflection",
        id: "refl-1",
        kind: "own-words",
        channel: undefined,
        occurred: "2026-04-12T10:00:00Z",
        text: "Good catch-up in the garden.",
      },
    ] as const;

    for (const timeZone of zones) {
      const base = await writeRecordedBlocks([
        recordedChapter({
          key: "2026-03 March",
          heading: "2026-03 March · Baseline",
          summaryLine:
            "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada",
          window: `2026-03-01 to 2026-03-31 ${timeZone}`,
          approved: "2026-04-02 by Ada",
          appearance: "approved",
        }),
      ]);
      const cli = fixtureWiki({
        environment: { XDG_STATE_HOME: base.stateHome },
        ingestion: true,
        ingestionSources: sourceSpecs,
        relationship: {
          ...defaultCombinedRelationshipSettings,
          writtenSources: ["chat", "mail"],
          timeZone,
          chapterLength: "monthly",
          clock: () => new Date(cutoffIso),
        },
      });

      const bySource = new Map<string, (typeof candidateItems)[number][]>();
      for (const item of candidateItems) {
        const list = bySource.get(item.source) ?? [];
        list.push(item);
        bySource.set(item.source, list);
      }
      for (const [source, entries] of bySource) {
        await pushBatchInProcess(cli, base.wiki, {
          version: 1,
          source,
          window: {
            from: "2026-04-01T00:00:00Z",
            through: "2026-04-20T00:00:00Z",
          },
          records: ["person_ada"],
          items: entries.map((entry) => ({
            id: entry.id,
            kind: entry.kind,
            record: "person_ada",
            locator: `${entry.source}:${entry.id}`,
            occurred: entry.occurred,
            ...(entry.channel === undefined ? {} : { channel: entry.channel }),
            ...("text" in entry ? { text: entry.text } : {}),
          })),
        });
      }

      const plan = readObject(
        await runChapterPlanInProcess(cli, base.wiki),
        "plan",
        (record) => record,
      );
      const items = readRecordsArray(plan["items"], "plan.items");
      const contactEpisodes = readObject(
        plan["contactEpisodes"],
        "contactEpisodes",
        (record) => record,
      );
      const byChannel = readRecordsArray(
        contactEpisodes["byChannel"],
        "contactEpisodes.byChannel",
      );

      const expectedSelected = candidateItems.filter(
        (entry) => Date.parse(entry.occurred) <= cutoffMs,
      );
      expect(items.length).toBe(expectedSelected.length);
      expect(items.some((item) => item["locator"] === "chat:at-cutoff")).toBe(
        true,
      );
      expect(
        items.some((item) => item["locator"] === "chat:after-cutoff"),
      ).toBe(false);

      const expectedWrittenKeys = new Set<string>();
      const expectedOtherKeys = new Set<string>();
      for (const entry of expectedSelected) {
        if (entry.source === "reflection") continue;
        const day = localDayOf(entry.occurred, timeZone);
        const channelKey = entry.channel ?? entry.source;
        const isWritten = entry.source === "chat" || entry.source === "mail";
        if (isWritten) {
          expectedWrittenKeys.add(`${day}\0${channelKey}`);
        } else {
          expectedOtherKeys.add(`${day}\0${channelKey}`);
        }
      }
      expect(contactEpisodes["written"]).toBe(expectedWrittenKeys.size);
      expect(contactEpisodes["other"]).toBe(expectedOtherKeys.size);
      const byChannelTotal = byChannel.reduce(
        (sum, entry) => sum + Number(entry["count"]),
        0,
      );
      expect(byChannelTotal).toBe(
        expectedWrittenKeys.size + expectedOtherKeys.size,
      );

      for (const item of items) {
        if (item["source"] === "reflection") {
          expect(typeof item["text"]).toBe("string");
        } else {
          expect(Object.hasOwn(item, "text")).toBe(false);
        }
      }

      expect(plan["counted"]).toEqual([
        { name: "texts", count: 3 },
        { name: "call", count: 1 },
        { name: "mail", count: 1 },
      ]);
    }
  });
});

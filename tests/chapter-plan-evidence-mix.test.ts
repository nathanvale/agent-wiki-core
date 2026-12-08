import { describe, expect, test } from "bun:test";
import type { IngestionDeclarations } from "agent-wiki-core/ingestion";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  expectedThreeQuestions,
  oracleBasis,
  oracleItemFingerprint,
  pushBatchInProcess,
  recordedChapter,
  runChapterPlanInProcess,
} from "./support/chapter-plan.ts";
import { runConsumerCli } from "./support/family-wiki.ts";
import { firstStoreId } from "./support/ingestion-wiki.ts";
import { exampleDeclarationsOracle } from "./support/ingestion.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const realProcessTimeout = testTimeoutForCommands(5);

function basisRow(source: string, id: string, fields: Record<string, unknown>) {
  return [source, id, oracleItemFingerprint(fields), false] as const;
}

function localGap(
  source: string,
  firstLocalDate: string,
  lastLocalDate: string,
) {
  return { source, firstLocalDate, lastLocalDate };
}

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

      const aprStartMs = String(Date.parse("2026-04-01T00:00:00+01:00"));
      const aprEndMs = String(Date.parse("2026-05-01T00:00:00+01:00"));
      const sixBasisItems = sixChatItems.map(
        (item) =>
          [
            "chat",
            item.id,
            oracleItemFingerprint({
              kind: item.kind,
              record: item.record,
              locator: item.locator,
              occurred: new Date(Date.parse(item.occurred)).toISOString(),
              channel: item.channel,
            }),
            false,
          ] as const,
      );
      const sixInProcessBasis = oracleBasis([
        "chapter-evidence/v2",
        firstStoreId,
        "0",
        "person_ada",
        "Europe/Lisbon",
        "2026-04-01",
        "2026-04-30",
        "6",
        [
          ["call", "chat", "mail", "reflection"],
          "reflection",
          ["chat", "mail"],
        ],
        sixBasisItems,
        [
          ["call", aprStartMs, aprEndMs],
          ["chat", aprStartMs, String(Date.parse("2026-04-10T00:00:00+01:00"))],
          ["chat", String(Date.parse("2026-04-11T00:00:00+01:00")), aprEndMs],
          ["mail", aprStartMs, aprEndMs],
        ],
      ]);
      const sixRealProcessBasis = oracleBasis([
        "chapter-evidence/v2",
        firstStoreId,
        "0",
        "person_ada",
        "Europe/Lisbon",
        "2026-04-01",
        "2026-04-30",
        "6",
        [["chat", "mail", "reflection"], "reflection", ["chat", "mail"]],
        sixBasisItems,
        [
          ["chat", aprStartMs, String(Date.parse("2026-04-10T00:00:00+01:00"))],
          ["chat", String(Date.parse("2026-04-11T00:00:00+01:00")), aprEndMs],
          ["mail", aprStartMs, aprEndMs],
        ],
      ]);
      const expectedSixCommon = {
        window: {
          firstLocalDate: "2026-04-01",
          lastLocalDate: "2026-04-30",
          timeZone: "Europe/Lisbon",
        },
        chapterKey: "2026-04",
        windowLabel: "2026-04 April",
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
        reflections: 0,
        rememberedLater: 0,
        forEarlierChapters: [],
        items: sixChatItems.map((item) => ({
          localDay: "2026-04-10",
          source: "chat",
          channel: "direct",
          kind: "interaction",
          locator: item.locator,
          isNew: true,
          late: false,
          rememberedLater: false,
        })),
        questions: [...expectedThreeQuestions],
        danglingLocators: [{ chapterKey: "2026-03", count: 1 }],
        staleFacts: [],
        uncitedFactRows: [],
        foldDue: [],
        volumeStems: [],
        readThrough: 6,
      };

      expect(await runChapterPlanInProcess(cli, base.wiki)).toEqual({
        ...expectedSixCommon,
        coverageGaps: [
          localGap("call", "2026-04-01", "2026-04-30"),
          localGap("chat", "2026-04-01", "2026-04-09"),
          localGap("chat", "2026-04-11", "2026-04-30"),
          localGap("mail", "2026-04-01", "2026-04-30"),
        ],
        evidenceBasis: sixInProcessBasis,
        summaryStem: "1 Apr to 30 Apr 2026 · 6 texts · 4 gaps",
        provenanceStem: `window 2026-04-01 to 2026-04-30 Europe/Lisbon; counted 6 texts; written episodes 1; other episodes 0; reflections 0; coverage gaps call 2026-04-01 to 2026-04-30, chat 2026-04-01 to 2026-04-09, chat 2026-04-11 to 2026-04-30, mail 2026-04-01 to 2026-04-30; read-through 6; evidence basis ${sixInProcessBasis}`,
      });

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
      expect(realRun.envelope.result.data).toEqual({
        ...expectedSixCommon,
        coverageGaps: [
          localGap("chat", "2026-04-01", "2026-04-09"),
          localGap("chat", "2026-04-11", "2026-04-30"),
          localGap("mail", "2026-04-01", "2026-04-30"),
        ],
        evidenceBasis: sixRealProcessBasis,
        summaryStem: "1 Apr to 30 Apr 2026 · 6 texts · 3 gaps",
        provenanceStem: `window 2026-04-01 to 2026-04-30 Europe/Lisbon; counted 6 texts; written episodes 1; other episodes 0; reflections 0; coverage gaps chat 2026-04-01 to 2026-04-09, chat 2026-04-11 to 2026-04-30, mail 2026-04-01 to 2026-04-30; read-through 6; evidence basis ${sixRealProcessBasis}`,
      });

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

      const fullBasis = oracleBasis([
        "chapter-evidence/v2",
        firstStoreId,
        "0",
        "person_ada",
        "Europe/Lisbon",
        "2026-04-01",
        "2026-04-30",
        "11",
        [
          ["call", "chat", "mail", "reflection"],
          "reflection",
          ["chat", "mail"],
        ],
        [
          basisRow("call", "call-same-day-channel", {
            kind: "interaction",
            record: "person_ada",
            locator: "call:same-day-1",
            occurred: "2026-04-10T10:00:00.000Z",
            channel: "direct",
          }),
          ...sixBasisItems,
          basisRow("chat", "midnight-after", {
            kind: "interaction",
            record: "person_ada",
            locator: "chat:midnight-after",
            occurred: "2026-04-12T23:01:00.000Z",
            channel: "direct",
          }),
          basisRow("chat", "midnight-before", {
            kind: "interaction",
            record: "person_ada",
            locator: "chat:midnight-before",
            occurred: "2026-04-12T22:59:00.000Z",
            channel: "direct",
          }),
          basisRow("mail", "mail-no-channel", {
            kind: "interaction",
            record: "person_ada",
            locator: "mail:no-channel-1",
            occurred: "2026-04-14T09:00:00.000Z",
          }),
          basisRow("reflection", "refl-1", {
            kind: "own-words",
            record: "person_ada",
            locator: "reflection:refl-1",
            occurred: "2026-04-15T08:00:00.000Z",
            text: "We walked by the river after the seed swap.",
          }),
        ],
        [
          ["call", aprStartMs, String(Date.parse("2026-04-10T00:00:00+01:00"))],
          ["call", String(Date.parse("2026-04-11T00:00:00+01:00")), aprEndMs],
          ["chat", aprStartMs, String(Date.parse("2026-04-10T00:00:00+01:00"))],
          [
            "chat",
            String(Date.parse("2026-04-11T00:00:00+01:00")),
            String(Date.parse("2026-04-12T22:00:00Z")),
          ],
          ["chat", String(Date.parse("2026-04-13T01:00:00Z")), aprEndMs],
          ["mail", aprStartMs, String(Date.parse("2026-04-14T00:00:00Z"))],
          ["mail", String(Date.parse("2026-04-15T00:00:00Z")), aprEndMs],
        ],
      ]);

      expect(await runChapterPlanInProcess(cli, base.wiki)).toEqual({
        window: {
          firstLocalDate: "2026-04-01",
          lastLocalDate: "2026-04-30",
          timeZone: "Europe/Lisbon",
        },
        chapterKey: "2026-04",
        windowLabel: "2026-04 April",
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
        reflections: 1,
        rememberedLater: 0,
        forEarlierChapters: [],
        items: [
          ...sixChatItems.map((item) => ({
            localDay: "2026-04-10",
            source: "chat",
            channel: "direct",
            kind: "interaction",
            locator: item.locator,
            isNew: true,
            late: false,
            rememberedLater: false,
          })),
          {
            localDay: "2026-04-10",
            source: "call",
            channel: "direct",
            kind: "interaction",
            locator: "call:same-day-1",
            isNew: true,
            late: false,
            rememberedLater: false,
          },
          {
            localDay: "2026-04-12",
            source: "chat",
            channel: "direct",
            kind: "interaction",
            locator: "chat:midnight-before",
            isNew: true,
            late: false,
            rememberedLater: false,
          },
          {
            localDay: "2026-04-13",
            source: "chat",
            channel: "direct",
            kind: "interaction",
            locator: "chat:midnight-after",
            isNew: true,
            late: false,
            rememberedLater: false,
          },
          {
            localDay: "2026-04-14",
            source: "mail",
            channel: null,
            kind: "interaction",
            locator: "mail:no-channel-1",
            isNew: true,
            late: false,
            rememberedLater: false,
          },
          {
            localDay: "2026-04-15",
            source: "reflection",
            channel: null,
            kind: "own-words",
            locator: "reflection:refl-1",
            isNew: true,
            late: false,
            rememberedLater: false,
            text: "We walked by the river after the seed swap.",
          },
        ],
        questions: [],
        coverageGaps: [
          localGap("call", "2026-04-01", "2026-04-09"),
          localGap("call", "2026-04-11", "2026-04-30"),
          localGap("chat", "2026-04-01", "2026-04-09"),
          localGap("chat", "2026-04-11", "2026-04-12"),
          localGap("chat", "2026-04-13", "2026-04-30"),
          localGap("mail", "2026-04-01", "2026-04-14"),
          localGap("mail", "2026-04-15", "2026-04-30"),
        ],
        danglingLocators: [{ chapterKey: "2026-03", count: 1 }],
        staleFacts: [],
        uncitedFactRows: [],
        foldDue: [],
        volumeStems: [],
        readThrough: 11,
        evidenceBasis: fullBasis,
        summaryStem: "1 Apr to 30 Apr 2026 · 8 texts, 1 email · 7 gaps",
        provenanceStem: `window 2026-04-01 to 2026-04-30 Europe/Lisbon; counted 8 texts, 1 email; written episodes 4; other episodes 1; reflections 1; coverage gaps call 2026-04-01 to 2026-04-09, call 2026-04-11 to 2026-04-30, chat 2026-04-01 to 2026-04-09, chat 2026-04-11 to 2026-04-12, chat 2026-04-13 to 2026-04-30, mail 2026-04-01 to 2026-04-14, mail 2026-04-15 to 2026-04-30; read-through 11; evidence basis ${fullBasis}`,
      });
    },
    realProcessTimeout,
  );
});

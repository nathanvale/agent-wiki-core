import { describe, expect, test } from "bun:test";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  emptyEvidenceMix,
  expectedThreeQuestions,
  oracleBasis,
  oracleItemFingerprint,
  pushBatchInProcess,
  recordedChapter,
  runChapterPlanInProcess,
} from "./support/chapter-plan.ts";
import { firstStoreId, newStateHome } from "./support/ingestion-wiki.ts";
import {
  recordedRelationshipWiki,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";

const mayGaps = [
  { source: "chat", firstLocalDate: "2026-05-01", lastLocalDate: "2026-05-14" },
  { source: "mail", firstLocalDate: "2026-05-01", lastLocalDate: "2026-05-14" },
] as const;

function monthlyPlanCli(stateHome: string) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date("2026-05-15T12:00:00Z"),
    },
  });
}

function chatBasisRow(id: string, locator: string, occurred: string) {
  return [
    "chat",
    id,
    oracleItemFingerprint({
      kind: "interaction",
      record: "person_ada",
      locator,
      occurred,
      channel: "direct",
    }),
    false,
  ] as const;
}

const emptyFactLists = { staleFacts: [], uncitedFactRows: [] } as const;

describe("spec D check 2: future cutoff exclusion and draft chapter new-mark isolation", () => {
  test("a store item dated tomorrow is not selected while one at the cutoff is selected", async () => {
    const afterApril = await writeRecordedBlocks([
      recordedChapter({
        key: "2026-04 April",
        heading: "2026-04 April · Seedlings planted",
        summaryLine:
          "1 Apr to 30 Apr 2026 · 12 texts · no gaps · approved by Ada",
        window: "2026-04-01 to 2026-04-30 Europe/Lisbon",
        approved: "2026-05-02 by Ada",
        appearance: "approved",
        readThrough: "0",
      }),
    ]);
    const cli = monthlyPlanCli(afterApril.stateHome);

    await pushBatchInProcess(cli, afterApril.wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-05-16T00:00:00Z",
        through: "2026-05-17T00:00:00Z",
      },
      records: ["person_ada"],
      items: [
        {
          id: "tomorrow-item",
          kind: "interaction",
          record: "person_ada",
          locator: "chat:tomorrow-1",
          occurred: "2026-05-16T09:00:00Z",
          channel: "direct",
        },
      ],
    });

    const mayStartMs = String(Date.parse("2026-05-01T00:00:00+01:00"));
    const may15StartMs = String(Date.parse("2026-05-15T00:00:00+01:00"));
    const tomorrowBasis = oracleBasis([
      "chapter-evidence/v2",
      firstStoreId,
      "0",
      "person_ada",
      "Europe/Lisbon",
      "2026-05-01",
      "2026-05-15",
      "1",
      [["chat", "mail", "reflection"], "reflection", ["chat", "mail"]],
      [],
      [
        ["chat", mayStartMs, may15StartMs],
        ["mail", mayStartMs, may15StartMs],
      ],
    ]);

    expect(await runChapterPlanInProcess(cli, afterApril.wiki)).toEqual({
      window: {
        firstLocalDate: "2026-05-01",
        lastLocalDate: "2026-05-15",
        timeZone: "Europe/Lisbon",
      },
      chapterKey: "2026-05",
      windowLabel: "2026-05 May",
      due: false,
      dueOn: "2026-06-01",
      chapterLength: "monthly",
      skippedSpan: null,
      summaryNow: "Ada coordinates community garden plots.",
      cutoff: "2026-05-15T13:00:00+01:00",
      ...emptyEvidenceMix,
      coverageGaps: [...mayGaps],
      danglingLocators: [{ chapterKey: "2026-04", count: 1 }],
      ...emptyFactLists,
      readThrough: 1,
      evidenceBasis: tomorrowBasis,
      summaryStem: "1 May to 15 May 2026 so far · no messages · 2 gaps",
      provenanceStem: `window 2026-05-01 to 2026-05-15 Europe/Lisbon; counted none; written episodes 0; other episodes 0; reflections 0; coverage gaps chat 2026-05-01 to 2026-05-14, mail 2026-05-01 to 2026-05-14; read-through 1; evidence basis ${tomorrowBasis}`,
    });

    await pushBatchInProcess(cli, afterApril.wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-05-15T11:00:00Z",
        through: "2026-05-15T13:00:00Z",
      },
      records: ["person_ada"],
      items: [
        {
          id: "at-cutoff-item",
          kind: "interaction",
          record: "person_ada",
          locator: "chat:at-cutoff-1",
          occurred: "2026-05-15T12:00:00Z",
          channel: "direct",
        },
      ],
    });

    const atCutoffBasis = oracleBasis([
      "chapter-evidence/v2",
      firstStoreId,
      "0",
      "person_ada",
      "Europe/Lisbon",
      "2026-05-01",
      "2026-05-15",
      "2",
      [["chat", "mail", "reflection"], "reflection", ["chat", "mail"]],
      [
        chatBasisRow(
          "at-cutoff-item",
          "chat:at-cutoff-1",
          "2026-05-15T12:00:00.000Z",
        ),
      ],
      [
        ["chat", mayStartMs, may15StartMs],
        ["mail", mayStartMs, may15StartMs],
      ],
    ]);

    expect(await runChapterPlanInProcess(cli, afterApril.wiki)).toEqual({
      window: {
        firstLocalDate: "2026-05-01",
        lastLocalDate: "2026-05-15",
        timeZone: "Europe/Lisbon",
      },
      chapterKey: "2026-05",
      windowLabel: "2026-05 May",
      due: false,
      dueOn: "2026-06-01",
      chapterLength: "monthly",
      skippedSpan: null,
      summaryNow: "Ada coordinates community garden plots.",
      cutoff: "2026-05-15T13:00:00+01:00",
      counted: [{ name: "text", count: 1 }],
      contactEpisodes: {
        written: 1,
        other: 0,
        byChannel: [{ channel: "direct", class: "written", count: 1 }],
      },
      reflections: 0,
      rememberedLater: 0,
      forEarlierChapters: [],
      items: [
        {
          localDay: "2026-05-15",
          source: "chat",
          channel: "direct",
          kind: "interaction",
          locator: "chat:at-cutoff-1",
          isNew: true,
          late: false,
          rememberedLater: false,
        },
      ],
      questions: [...expectedThreeQuestions],
      coverageGaps: [...mayGaps],
      danglingLocators: [{ chapterKey: "2026-04", count: 1 }],
      ...emptyFactLists,
      readThrough: 2,
      evidenceBasis: atCutoffBasis,
      summaryStem: "1 May to 15 May 2026 so far · 1 text · 2 gaps",
      provenanceStem: `window 2026-05-01 to 2026-05-15 Europe/Lisbon; counted 1 text; written episodes 1; other episodes 0; reflections 0; coverage gaps chat 2026-05-01 to 2026-05-14, mail 2026-05-01 to 2026-05-14; read-through 2; evidence basis ${atCutoffBasis}`,
    });
  });

  test("a live draft chapter above the latest approved one changes neither the window nor the new marks, and a hand-kept chapter marks nothing new", async () => {
    const withDraft = await writeRecordedBlocks([
      recordedChapter({
        key: "2026-04 April",
        heading: "2026-04 April · draft, closes 1 May",
        summaryLine:
          "1 Apr to 20 Apr 2026 so far · 12 texts · no gaps · not yet approved",
        window: "2026-04-01 to 2026-04-20 Europe/Lisbon",
        approved: null,
        appearance: "draft",
        readThrough: "999",
      }),
      recordedChapter({
        key: "2026-03 March",
        heading: "2026-03 March · Spring beds cleared",
        summaryLine:
          "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada",
        window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
        approved: "2026-04-02 by Ada",
        appearance: "approved",
        readThrough: "1",
      }),
    ]);

    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: withDraft.stateHome },
      ingestion: true,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        chapterLength: "monthly",
        clock: () => new Date("2026-05-15T12:00:00Z"),
      },
    });

    await pushBatchInProcess(cli, withDraft.wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-04-01T00:00:00Z",
        through: "2026-04-10T00:00:00Z",
      },
      records: ["person_ada"],
      items: [
        {
          id: "arrival-1",
          kind: "interaction",
          record: "person_ada",
          locator: "chat:arrival-1",
          occurred: "2026-04-02T10:00:00Z",
          channel: "direct",
        },
        {
          id: "arrival-2",
          kind: "interaction",
          record: "person_ada",
          locator: "chat:arrival-2",
          occurred: "2026-04-03T10:00:00Z",
          channel: "direct",
        },
      ],
    });

    const aprStartMs = String(Date.parse("2026-04-01T00:00:00+01:00"));
    const aprEndMs = String(Date.parse("2026-05-01T00:00:00+01:00"));
    const withDraftBasis = oracleBasis([
      "chapter-evidence/v2",
      firstStoreId,
      "0",
      "person_ada",
      "Europe/Lisbon",
      "2026-04-01",
      "2026-04-30",
      "2",
      [["chat", "mail", "reflection"], "reflection", ["chat", "mail"]],
      [
        chatBasisRow("arrival-1", "chat:arrival-1", "2026-04-02T10:00:00.000Z"),
        chatBasisRow("arrival-2", "chat:arrival-2", "2026-04-03T10:00:00.000Z"),
      ],
      [
        ["chat", aprStartMs, String(Date.parse("2026-04-01T00:00:00Z"))],
        ["chat", String(Date.parse("2026-04-10T00:00:00Z")), aprEndMs],
        ["mail", aprStartMs, aprEndMs],
      ],
    ]);

    expect(await runChapterPlanInProcess(cli, withDraft.wiki)).toEqual({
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
      counted: [{ name: "texts", count: 2 }],
      contactEpisodes: {
        written: 2,
        other: 0,
        byChannel: [{ channel: "direct", class: "written", count: 2 }],
      },
      reflections: 0,
      rememberedLater: 0,
      forEarlierChapters: [],
      items: [
        {
          localDay: "2026-04-02",
          source: "chat",
          channel: "direct",
          kind: "interaction",
          locator: "chat:arrival-1",
          isNew: false,
          late: false,
          rememberedLater: false,
        },
        {
          localDay: "2026-04-03",
          source: "chat",
          channel: "direct",
          kind: "interaction",
          locator: "chat:arrival-2",
          isNew: true,
          late: false,
          rememberedLater: false,
        },
      ],
      questions: [...expectedThreeQuestions],
      coverageGaps: [
        {
          source: "chat",
          firstLocalDate: "2026-04-01",
          lastLocalDate: "2026-04-01",
        },
        {
          source: "chat",
          firstLocalDate: "2026-04-10",
          lastLocalDate: "2026-04-30",
        },
        {
          source: "mail",
          firstLocalDate: "2026-04-01",
          lastLocalDate: "2026-04-30",
        },
      ],
      danglingLocators: [{ chapterKey: "2026-03", count: 1 }],
      ...emptyFactLists,
      readThrough: 2,
      evidenceBasis: withDraftBasis,
      summaryStem: "1 Apr to 30 Apr 2026 · 2 texts · 3 gaps",
      provenanceStem: `window 2026-04-01 to 2026-04-30 Europe/Lisbon; counted 2 texts; written episodes 2; other episodes 0; reflections 0; coverage gaps chat 2026-04-01, chat 2026-04-10 to 2026-04-30, mail 2026-04-01 to 2026-04-30; read-through 2; evidence basis ${withDraftBasis}`,
    });

    const handKeptWiki = recordedRelationshipWiki({
      relationship: [
        "### 2026-03 March · Hand-kept March note",
        "",
        "1 Mar to 31 Mar 2026 · approved by Ada",
        "",
        "- Observed: We repaired the fence together.",
      ].join("\n"),
    });
    const handKeptCli = fixtureWiki({
      environment: { XDG_STATE_HOME: newStateHome() },
      ingestion: true,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        chapterLength: "monthly",
        clock: () => new Date("2026-05-15T12:00:00Z"),
      },
    });
    await pushBatchInProcess(handKeptCli, handKeptWiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-04-01T00:00:00Z",
        through: "2026-04-05T00:00:00Z",
      },
      records: ["person_ada"],
      items: [
        {
          id: "hand-kept-1",
          kind: "interaction",
          record: "person_ada",
          locator: "chat:hand-kept-1",
          occurred: "2026-04-02T10:00:00Z",
          channel: "direct",
        },
      ],
    });

    const handKeptBasis = oracleBasis([
      "chapter-evidence/v2",
      firstStoreId,
      "0",
      "person_ada",
      "Europe/Lisbon",
      "2026-04-01",
      "2026-04-30",
      "1",
      [["chat", "mail", "reflection"], "reflection", ["chat", "mail"]],
      [
        chatBasisRow(
          "hand-kept-1",
          "chat:hand-kept-1",
          "2026-04-02T10:00:00.000Z",
        ),
      ],
      [
        ["chat", aprStartMs, String(Date.parse("2026-04-01T00:00:00Z"))],
        ["chat", String(Date.parse("2026-04-05T00:00:00Z")), aprEndMs],
        ["mail", aprStartMs, aprEndMs],
      ],
    ]);

    expect(await runChapterPlanInProcess(handKeptCli, handKeptWiki)).toEqual({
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
      counted: [{ name: "text", count: 1 }],
      contactEpisodes: {
        written: 1,
        other: 0,
        byChannel: [{ channel: "direct", class: "written", count: 1 }],
      },
      reflections: 0,
      rememberedLater: 0,
      forEarlierChapters: [],
      items: [
        {
          localDay: "2026-04-02",
          source: "chat",
          channel: "direct",
          kind: "interaction",
          locator: "chat:hand-kept-1",
          isNew: false,
          late: false,
          rememberedLater: false,
        },
      ],
      questions: [...expectedThreeQuestions],
      coverageGaps: [
        {
          source: "chat",
          firstLocalDate: "2026-04-01",
          lastLocalDate: "2026-04-01",
        },
        {
          source: "chat",
          firstLocalDate: "2026-04-05",
          lastLocalDate: "2026-04-30",
        },
        {
          source: "mail",
          firstLocalDate: "2026-04-01",
          lastLocalDate: "2026-04-30",
        },
      ],
      danglingLocators: [],
      ...emptyFactLists,
      readThrough: 1,
      evidenceBasis: handKeptBasis,
      summaryStem: "1 Apr to 30 Apr 2026 · 1 text · 3 gaps",
      provenanceStem: `window 2026-04-01 to 2026-04-30 Europe/Lisbon; counted 1 text; written episodes 1; other episodes 0; reflections 0; coverage gaps chat 2026-04-01, chat 2026-04-05 to 2026-04-30, mail 2026-04-01 to 2026-04-30; read-through 1; evidence basis ${handKeptBasis}`,
    });
  });
});

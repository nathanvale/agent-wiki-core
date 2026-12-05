import { describe, expect, test } from "bun:test";
import { stateAddon } from "agent-cli-kernel/addons/state";
import { stateReportIdentity, wikiCoreFor } from "agent-wiki-core/commands";
import { checkBatch } from "agent-wiki-core/ingestion";
import type { IngestionDeclarations } from "agent-wiki-core/ingestion";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  pushBatchInProcess,
  recordedChapter,
  runChapterPlanInProcess,
} from "./support/chapter-plan.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { chatBatch, exampleDeclarationsOracle } from "./support/ingestion.ts";
import { readObject } from "./support/json.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { root } from "./support/wiki.ts";

function rawDeclarationsWithCountName(
  badCountName: unknown,
): Record<string, unknown> {
  return {
    ...exampleDeclarationsOracle,
    sources: {
      ...exampleDeclarationsOracle.sources,
      chat: {
        channels: ["direct", "group"],
        countName: badCountName,
      },
    },
  };
}

describe("spec D check 3: counted sources, shared names and countName validation", () => {
  test("counts non-written sources with countName, omits non-written without, uses source name for written without, adds shared names, and uses current item revision and late flag", async () => {
    const customSources: IngestionDeclarations["sources"] = {
      chat: {
        channels: ["direct"],
        countName: { one: "text", many: "texts" },
      },
      sms: {
        channels: ["direct"],
        countName: { one: "text", many: "texts" },
      },
      mail: { channels: ["inbox"] },
      voice: {
        channels: ["memo"],
        countName: { one: "voice note", many: "voice notes" },
      },
      calendar: { channels: ["meeting"] },
      reflection: { channels: [] },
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
        readThrough: "1",
      }),
    ]);

    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: base.stateHome },
      ingestion: true,
      ingestionSources: customSources,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        writtenSources: ["chat", "sms", "mail"],
        chapterLength: "monthly",
        clock: () => new Date("2026-05-15T12:00:00Z"),
      },
    });

    await pushBatchInProcess(cli, base.wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-04-01T00:00:00Z",
        through: "2026-04-05T00:00:00Z",
      },
      records: ["person_ada"],
      items: [
        {
          id: "chat-1",
          kind: "interaction",
          record: "person_ada",
          locator: "chat:rev-1",
          occurred: "2026-04-02T10:00:00Z",
          channel: "direct",
        },
      ],
    });

    await pushBatchInProcess(cli, base.wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-04-01T00:00:00Z",
        through: "2026-04-05T00:00:00Z",
      },
      records: ["person_ada"],
      items: [
        {
          id: "chat-1",
          kind: "interaction",
          record: "person_ada",
          locator: "chat:rev-2",
          occurred: "2026-04-02T10:00:00Z",
          channel: "direct",
        },
        {
          id: "chat-late",
          kind: "interaction",
          record: "person_ada",
          locator: "chat:late-1",
          occurred: "2026-04-03T10:00:00Z",
          channel: "direct",
        },
      ],
    });

    await pushBatchInProcess(cli, base.wiki, {
      version: 1,
      source: "sms",
      window: {
        from: "2026-04-05T00:00:00Z",
        through: "2026-04-10T00:00:00Z",
      },
      records: ["person_ada"],
      items: [
        {
          id: "sms-1",
          kind: "interaction",
          record: "person_ada",
          locator: "sms:1",
          occurred: "2026-04-06T09:00:00Z",
          channel: "direct",
        },
        {
          id: "sms-2",
          kind: "interaction",
          record: "person_ada",
          locator: "sms:2",
          occurred: "2026-04-07T09:00:00Z",
          channel: "direct",
        },
        {
          id: "sms-3",
          kind: "interaction",
          record: "person_ada",
          locator: "sms:3",
          occurred: "2026-04-08T09:00:00Z",
          channel: "direct",
        },
      ],
    });

    await pushBatchInProcess(cli, base.wiki, {
      version: 1,
      source: "mail",
      window: {
        from: "2026-04-10T00:00:00Z",
        through: "2026-04-12T00:00:00Z",
      },
      records: ["person_ada"],
      items: [
        {
          id: "mail-1",
          kind: "interaction",
          record: "person_ada",
          locator: "mail:1",
          occurred: "2026-04-10T10:00:00Z",
          channel: "inbox",
        },
        {
          id: "mail-2",
          kind: "interaction",
          record: "person_ada",
          locator: "mail:2",
          occurred: "2026-04-11T10:00:00Z",
          channel: "inbox",
        },
      ],
    });

    await pushBatchInProcess(cli, base.wiki, {
      version: 1,
      source: "voice",
      window: {
        from: "2026-04-12T00:00:00Z",
        through: "2026-04-13T00:00:00Z",
      },
      records: ["person_ada"],
      items: [
        {
          id: "voice-1",
          kind: "interaction",
          record: "person_ada",
          locator: "voice:1",
          occurred: "2026-04-12T10:00:00Z",
          channel: "memo",
        },
      ],
    });

    await pushBatchInProcess(cli, base.wiki, {
      version: 1,
      source: "calendar",
      window: {
        from: "2026-04-13T00:00:00Z",
        through: "2026-04-15T00:00:00Z",
      },
      records: ["person_ada"],
      items: [
        {
          id: "cal-1",
          kind: "interaction",
          record: "person_ada",
          locator: "calendar:1",
          occurred: "2026-04-13T10:00:00Z",
          channel: "meeting",
        },
        {
          id: "cal-2",
          kind: "interaction",
          record: "person_ada",
          locator: "calendar:2",
          occurred: "2026-04-14T10:00:00Z",
          channel: "meeting",
        },
      ],
    });

    const data = readObject(
      await runChapterPlanInProcess(cli, base.wiki),
      "plan",
      (record) => record,
    );
    expect(data["counted"]).toEqual([
      { name: "texts", count: 5 },
      { name: "mail", count: 2 },
      { name: "voice note", count: 1 },
    ]);
    expect(data["contactEpisodes"]).toEqual({
      written: 7,
      other: 3,
      byChannel: [
        { channel: "direct", class: "written", count: 5 },
        { channel: "inbox", class: "written", count: 2 },
        { channel: "meeting", class: "other", count: 2 },
        { channel: "memo", class: "other", count: 1 },
      ],
    });
    expect(data["items"]).toEqual([
      {
        localDay: "2026-04-02",
        source: "chat",
        channel: "direct",
        kind: "interaction",
        locator: "chat:rev-2",
        isNew: true,
        late: false,
      },
      {
        localDay: "2026-04-03",
        source: "chat",
        channel: "direct",
        kind: "interaction",
        locator: "chat:late-1",
        isNew: true,
        late: true,
      },
      {
        localDay: "2026-04-06",
        source: "sms",
        channel: "direct",
        kind: "interaction",
        locator: "sms:1",
        isNew: true,
        late: false,
      },
      {
        localDay: "2026-04-07",
        source: "sms",
        channel: "direct",
        kind: "interaction",
        locator: "sms:2",
        isNew: true,
        late: false,
      },
      {
        localDay: "2026-04-08",
        source: "sms",
        channel: "direct",
        kind: "interaction",
        locator: "sms:3",
        isNew: true,
        late: false,
      },
      {
        localDay: "2026-04-10",
        source: "mail",
        channel: "inbox",
        kind: "interaction",
        locator: "mail:1",
        isNew: true,
        late: false,
      },
      {
        localDay: "2026-04-11",
        source: "mail",
        channel: "inbox",
        kind: "interaction",
        locator: "mail:2",
        isNew: true,
        late: false,
      },
      {
        localDay: "2026-04-12",
        source: "voice",
        channel: "memo",
        kind: "interaction",
        locator: "voice:1",
        isNew: true,
        late: false,
      },
      {
        localDay: "2026-04-13",
        source: "calendar",
        channel: "meeting",
        kind: "interaction",
        locator: "calendar:1",
        isNew: true,
        late: false,
      },
      {
        localDay: "2026-04-14",
        source: "calendar",
        channel: "meeting",
        kind: "interaction",
        locator: "calendar:2",
        isNew: true,
        late: false,
      },
    ]);
  });

  test("wikiCoreFor and checkBatch accept valid countName shapes and refuse invalid shapes with a Repair line", () => {
    const state = stateAddon({
      root: newStateHome(),
      report: stateReportIdentity("fixture-wiki"),
    });

    const validCountNames = [
      { one: "text", many: "texts" },
      { one: "voice note", many: "voice notes" },
      { one: "short voice note", many: "short voice notes" },
    ] as const;

    for (const countName of validCountNames) {
      const declarations: IngestionDeclarations = {
        ...exampleDeclarationsOracle,
        sources: {
          ...exampleDeclarationsOracle.sources,
          chat: { channels: ["direct", "group"], countName },
        },
      };
      expect(() =>
        wikiCoreFor("fixture-wiki", {
          repoRoot: root,
          environment: {},
          ingestion: { ...declarations, state },
          relationship: defaultCombinedRelationshipSettings,
        }),
      ).not.toThrow();
      expect(checkBatch(chatBatch([]), declarations).ok).toBe(true);
    }

    const invalidCases: readonly (readonly [string, unknown])[] = [
      ["upper-case letter in one", { one: "Text", many: "texts" }],
      ["upper-case letter in many", { one: "text", many: "Texts" }],
      ["four words in one", { one: "a b c d", many: "texts" }],
      ["four words in many", { one: "text", many: "a b c d" }],
      ["empty one", { one: "", many: "texts" }],
      ["empty many", { one: "text", many: "" }],
      ["hyphenated word", { one: "e-mail", many: "emails" }],
      ["double space", { one: "voice  note", many: "voice notes" }],
      ["missing many", { one: "text" }],
      ["extra property", { one: "text", many: "texts", extra: "bad" }],
      ["null value", null],
      ["string value", "texts"],
      ["array value", ["text", "texts"]],
    ];

    for (const [label, badCountName] of invalidCases) {
      const badDeclarations = rawDeclarationsWithCountName(badCountName);

      expect(() => {
        Reflect.apply(wikiCoreFor, undefined, [
          "fixture-wiki",
          {
            repoRoot: root,
            environment: {},
            ingestion: { ...badDeclarations, state },
            relationship: defaultCombinedRelationshipSettings,
          },
        ]);
      }, `wikiCoreFor should refuse ${label}`).toThrow(/Repair:/);

      expect(() => {
        Reflect.apply(checkBatch, undefined, [chatBatch([]), badDeclarations]);
      }, `checkBatch should refuse ${label}`).toThrow(/Repair:/);
    }
  });
});

describe("spec D check 9: wikiCoreFor settings validation and declared-source narrowing", () => {
  test("wikiCoreFor refuses a written source without countName whose name is not a count-name word, accepts it non-written or with countName, and spells 1 mail in summaryStem", async () => {
    const state = stateAddon({
      root: newStateHome(),
      report: stateReportIdentity("fixture-wiki"),
    });
    for (const badName of ["mail-v2", "sms2", "chat-work"]) {
      const ingestion = {
        ...exampleDeclarationsOracle,
        sources: {
          ...exampleDeclarationsOracle.sources,
          [badName]: { channels: ["inbox"] },
        },
        state,
      };
      const baseOptions = { repoRoot: root, environment: {}, ingestion };
      expect(() =>
        wikiCoreFor("fixture-wiki", {
          ...baseOptions,
          relationship: {
            ...defaultCombinedRelationshipSettings,
            writtenSources: [badName],
          },
        }),
      ).toThrow(new RegExp(`${badName}.*countName.*Repair:`, "is"));
      expect(() =>
        wikiCoreFor("fixture-wiki", {
          ...baseOptions,
          relationship: defaultCombinedRelationshipSettings,
        }),
      ).not.toThrow();
    }

    const base = await writeRecordedBlocks([]);
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: base.stateHome },
      ingestion: true,
      ingestionSources: {
        "mail-v2": {
          channels: ["inbox"],
          countName: { one: "mail", many: "mails" },
        },
        reflection: { channels: [] },
      },
      relationship: {
        ...defaultCombinedRelationshipSettings,
        writtenSources: ["mail-v2"],
        timeZone: "UTC",
        chapterLength: "monthly",
        clock: () => new Date("2026-05-15T12:00:00Z"),
      },
    });
    await pushBatchInProcess(cli, base.wiki, {
      version: 1,
      source: "mail-v2",
      window: { from: "2025-11-01T00:00:00Z", through: "2025-12-01T00:00:00Z" },
      records: ["person_ada"],
      items: [
        {
          id: "mail-1",
          kind: "interaction",
          record: "person_ada",
          locator: "mail-v2:1",
          occurred: "2025-11-10T09:00:00Z",
          channel: "inbox",
        },
      ],
    });
    const plan = readObject(
      await runChapterPlanInProcess(cli, base.wiki),
      "chapter plan",
      (record) => record,
    );
    expect(plan["summaryStem"]).toBe("1 Nov to 30 Nov 2025 · 1 mail · no gaps");
  });
});

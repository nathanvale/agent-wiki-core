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
import { readObject } from "./support/json.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";

type CandidateLocalDayItem = {
  readonly source: string;
  readonly id: string;
  readonly kind: string;
  readonly channel: string | undefined;
  readonly occurred: string;
  readonly text?: string;
};

async function pushCandidateBatches(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  candidates: readonly CandidateLocalDayItem[],
): Promise<void> {
  const bySource = new Map<string, CandidateLocalDayItem[]>();
  for (const item of candidates) {
    const list = bySource.get(item.source) ?? [];
    list.push(item);
    bySource.set(item.source, list);
  }
  for (const [source, entries] of bySource) {
    await pushBatchInProcess(cli, wiki, {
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
        ...(entry.text === undefined ? {} : { text: entry.text }),
      })),
    });
  }
}

function expectedContactEpisodeCounts(
  selected: readonly CandidateLocalDayItem[],
  timeZone: string,
): { readonly written: number; readonly other: number } {
  const writtenKeys = new Set<string>();
  const otherKeys = new Set<string>();
  for (const entry of selected) {
    if (entry.source === "reflection") continue;
    const day = localDayOf(entry.occurred, timeZone);
    const channelKey = entry.channel ?? entry.source;
    const target =
      entry.source === "chat" || entry.source === "mail"
        ? writtenKeys
        : otherKeys;
    target.add(`${day}\0${channelKey}`);
  }
  return { written: writtenKeys.size, other: otherKeys.size };
}

function assertZonePlan(
  rawPlan: unknown,
  expectedSelected: readonly CandidateLocalDayItem[],
  timeZone: string,
): void {
  const plan = readObject(rawPlan, "plan", (record) => record);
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
  expect(items.length).toBe(expectedSelected.length);
  expect(items.some((item) => item["locator"] === "chat:at-cutoff")).toBe(true);
  expect(items.some((item) => item["locator"] === "chat:after-cutoff")).toBe(
    false,
  );

  const expectedCounts = expectedContactEpisodeCounts(
    expectedSelected,
    timeZone,
  );
  expect(contactEpisodes["written"]).toBe(expectedCounts.written);
  expect(contactEpisodes["other"]).toBe(expectedCounts.other);
  const byChannelTotal = byChannel.reduce(
    (sum, entry) => sum + Number(entry["count"]),
    0,
  );
  expect(byChannelTotal).toBe(expectedCounts.written + expectedCounts.other);

  for (const item of items) {
    const isReflection = item["source"] === "reflection";
    expect(Object.hasOwn(item, "text")).toBe(isReflection);
  }
  expect(plan["counted"]).toEqual([
    { name: "texts", count: 3 },
    { name: "call", count: 1 },
    { name: "mail", count: 1 },
  ]);
}

describe("spec D check 3: local-day evidence mix invariants across time zones", () => {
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

    const candidateItems: readonly CandidateLocalDayItem[] = [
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
    ];
    const expectedSelected = candidateItems.filter(
      (entry) => Date.parse(entry.occurred) <= cutoffMs,
    );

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
      await pushCandidateBatches(cli, base.wiki, candidateItems);
      assertZonePlan(
        await runChapterPlanInProcess(cli, base.wiki),
        expectedSelected,
        timeZone,
      );
    }
  });
});

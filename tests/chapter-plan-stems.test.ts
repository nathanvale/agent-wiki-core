import { describe, expect, test } from "bun:test";
import type { IngestionDeclarations } from "agent-wiki-core/ingestion";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  pushBatchInProcess,
  recordedChapter,
  runChapterPlanInProcess,
} from "./support/chapter-plan.ts";
import { readObject } from "./support/json.ts";
import {
  approvedChapterPlainWith,
  checkRecordedBlocks,
  draftChapterPlainWith,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

const fiveKindSources: IngestionDeclarations["sources"] = {
  chat: { channels: ["direct"], countName: { one: "text", many: "texts" } },
  mail: { channels: ["inbox"], countName: { one: "email", many: "emails" } },
  voice: {
    channels: ["memo"],
    countName: { one: "voice note", many: "voice notes" },
  },
  call: { channels: ["direct"], countName: { one: "call", many: "calls" } },
  letter: { channels: [], countName: { one: "letter", many: "letters" } },
  reflection: { channels: [] },
};

async function pushCountedItems(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  source: string,
  count: number,
  channel?: string,
): Promise<void> {
  const items = Array.from({ length: count }, (_, index) => ({
    id: `${source}-${String(index + 1)}`,
    kind: "interaction",
    record: "person_ada",
    locator: `${source}:${String(index + 1)}`,
    occurred: `2026-04-10T10:${String(index).padStart(2, "0")}:00+01:00`,
    ...(channel === undefined ? {} : { channel }),
  }));
  await pushBatchInProcess(cli, wiki, {
    version: 1,
    source,
    window: {
      from: "2026-04-01T00:00:00+01:00",
      through: "2026-05-01T00:00:00+01:00",
    },
    records: ["person_ada"],
    items,
  });
}

async function checkChapterRecordedWithStems(options: {
  readonly sources: IngestionDeclarations["sources"];
  readonly writtenSources: readonly string[];
  readonly key: string;
  readonly heading: string;
  readonly summaryLine: string;
  readonly provenanceFields: string;
  readonly appearance: "approved" | "draft";
}) {
  const base = await writeRecordedBlocks([]);
  const cli = fixtureWiki({
    environment: { XDG_STATE_HOME: base.stateHome },
    ingestion: true,
    ingestionSources: options.sources,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      writtenSources: options.writtenSources,
    },
  });
  const plain =
    options.appearance === "draft"
      ? draftChapterPlainWith(options.heading, options.summaryLine)
      : approvedChapterPlainWith(options.heading, options.summaryLine);
  const put = await cli.inProcess([
    "fixture-block",
    "put",
    "--wiki",
    base.wiki,
    "--record",
    "person_ada",
    "--section",
    "Relationship",
    "--key",
    options.key,
    "--plain",
    plain,
    "--appearance",
    options.appearance,
    "--written-on",
    "2026-05-02T08:00:00Z",
    "--fields",
    options.provenanceFields,
  ]);
  expect(put.kind).toBe("envelope");
  if (put.kind !== "envelope") {
    throw new Error("Expected envelope from fixture-block put.");
  }
  expect(put.exitCode, put.envelope.message).toBe(0);

  const check = await cli.inProcess(["family", "check", "--wiki", base.wiki]);
  expect(check.kind).toBe("envelope");
  if (check.kind !== "envelope") {
    throw new Error("Expected envelope from family check.");
  }
  expect(check.exitCode, check.envelope.message).toBe(0);
  return readFamilyCheckFindings(check.envelope.result.data).filter(
    (finding) => finding.check === "relationship",
  );
}

describe("spec D check 3: summaryStem and provenanceStem for one, three and five kinds", () => {
  test("spells summaryStem and provenanceStem for one kind, three kinds, and five kinds with folding, and chapters built from them pass family check", async () => {
    const base = await writeRecordedBlocks([
      recordedChapter({
        key: "2026-03 March",
        heading: "2026-03 March · Spring beds cleared",
        summaryLine:
          "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada",
        window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
        approved: "2026-04-02 by Ada",
        appearance: "approved",
      }),
    ]);

    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: base.stateHome },
      ingestion: true,
      ingestionSources: fiveKindSources,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        writtenSources: ["chat", "mail"],
        chapterLength: "monthly",
        clock: () => new Date("2026-05-15T12:00:00Z"),
      },
    });

    await pushCountedItems(cli, base.wiki, "chat", 6, "direct");
    await pushCountedItems(cli, base.wiki, "mail", 0);
    await pushCountedItems(cli, base.wiki, "voice", 0);
    await pushCountedItems(cli, base.wiki, "call", 0);
    await pushCountedItems(cli, base.wiki, "letter", 0);

    const oneKindPlan = readObject(
      await runChapterPlanInProcess(cli, base.wiki),
      "oneKindPlan",
      (record) => record,
    );
    const expectedOneSummary = "1 Apr to 30 Apr 2026 · 6 texts · no gaps";
    const expectedOneProvenance =
      "window 2026-04-01 to 2026-04-30 Europe/Lisbon; counted 6 texts; written episodes 1; other episodes 0; reflections 0; coverage gaps none; read-through 6; evidence basis v1:sha256:3dced34ed2af636d763bb1b7aaad860e5662c67cb54b4a2b0ea9d4c7ae5dbdd3";
    expect(oneKindPlan["summaryStem"]).toBe(expectedOneSummary);
    expect(oneKindPlan["provenanceStem"]).toBe(expectedOneProvenance);

    expect(
      await checkChapterRecordedWithStems({
        sources: fiveKindSources,
        writtenSources: ["chat", "mail"],
        key: "2026-04 April",
        heading: "2026-04 April · Seedlings planted",
        summaryLine: `${expectedOneSummary} · approved by Ada`,
        provenanceFields: `${expectedOneProvenance}; claim evidence 1: chat:1; approved 2026-05-02 by Ada`,
        appearance: "approved",
      }),
    ).toEqual([]);

    await pushCountedItems(cli, base.wiki, "mail", 4, "inbox");
    await pushCountedItems(cli, base.wiki, "voice", 3, "memo");

    const threeKindPlan = readObject(
      await runChapterPlanInProcess(cli, base.wiki),
      "threeKindPlan",
      (record) => record,
    );
    const expectedThreeSummary =
      "1 Apr to 30 Apr 2026 · 6 texts, 4 emails, 3 voice notes · no gaps";
    const expectedThreeProvenance =
      "window 2026-04-01 to 2026-04-30 Europe/Lisbon; counted 6 texts, 4 emails, 3 voice notes; written episodes 2; other episodes 1; reflections 0; coverage gaps none; read-through 13; evidence basis v1:sha256:b09da3a1bb48fef27af2ba947c5af8824daec539ebdd0db05cd4715ac471a3a8";
    expect(threeKindPlan["summaryStem"]).toBe(expectedThreeSummary);
    expect(threeKindPlan["provenanceStem"]).toBe(expectedThreeProvenance);

    expect(
      await checkChapterRecordedWithStems({
        sources: fiveKindSources,
        writtenSources: ["chat", "mail"],
        key: "2026-04 April",
        heading: "2026-04 April · Seedlings planted",
        summaryLine: `${expectedThreeSummary} · approved by Ada`,
        provenanceFields: `${expectedThreeProvenance}; claim evidence 1: chat:1; approved 2026-05-02 by Ada`,
        appearance: "approved",
      }),
    ).toEqual([]);

    await pushCountedItems(cli, base.wiki, "call", 2, "direct");
    await pushCountedItems(cli, base.wiki, "letter", 1);

    const fiveKindPlan = readObject(
      await runChapterPlanInProcess(cli, base.wiki),
      "fiveKindPlan",
      (record) => record,
    );
    const expectedFiveSummary =
      "1 Apr to 30 Apr 2026 · 6 texts, 4 emails, 3 voice notes and 3 other · no gaps";
    const expectedFiveProvenance =
      "window 2026-04-01 to 2026-04-30 Europe/Lisbon; counted 6 texts, 4 emails, 3 voice notes, 2 calls, 1 letter; written episodes 2; other episodes 3; reflections 0; coverage gaps none; read-through 16; evidence basis v1:sha256:35551e6f58af220a2b11913d9cd108c3d2ea297002ae619ba79289da64d1c204";
    expect(fiveKindPlan["summaryStem"]).toBe(expectedFiveSummary);
    expect(fiveKindPlan["provenanceStem"]).toBe(expectedFiveProvenance);

    expect(
      await checkChapterRecordedWithStems({
        sources: fiveKindSources,
        writtenSources: ["chat", "mail"],
        key: "2026-04 April",
        heading: "2026-04 April · Seedlings planted",
        summaryLine: `${expectedFiveSummary} · approved by Ada`,
        provenanceFields: `${expectedFiveProvenance}; claim evidence 1: chat:1; approved 2026-05-02 by Ada`,
        appearance: "approved",
      }),
    ).toEqual([]);
  });
});

describe("spec D check 2: skipped provenance stem and draft so-far summary stem", () => {
  test("provenanceStem carries skipped after a skipped span, summaryStem ends so far while due is false, and chapters built from them pass family check", async () => {
    const afterSeptember = await writeRecordedBlocks([
      recordedChapter({
        key: "2025-09 September",
        heading: "2025-09 September · Harvest finished",
        summaryLine:
          "1 Sep to 30 Sep 2025 · 12 texts · no gaps · approved by Ada",
        window: "2025-09-01 to 2025-09-30 Europe/Lisbon",
        approved: "2025-10-02 by Ada",
        appearance: "approved",
      }),
    ]);

    const skippedCli = fixtureWiki({
      environment: { XDG_STATE_HOME: afterSeptember.stateHome },
      ingestion: true,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        chapterLength: "monthly",
        clock: () => new Date("2026-05-15T12:00:00Z"),
      },
    });
    const skippedPlan = readObject(
      await runChapterPlanInProcess(skippedCli, afterSeptember.wiki),
      "skippedPlan",
      (record) => record,
    );
    const expectedSkippedSummary =
      "1 Nov to 30 Nov 2025 · no messages · 2 gaps";
    const expectedSkippedProvenance =
      "window 2025-11-01 to 2025-11-30 Europe/Lisbon; skipped 2025-10-01 to 2025-10-31; counted none; written episodes 0; other episodes 0; reflections 0; coverage gaps chat 2025-11-01 to 2025-11-30, mail 2025-11-01 to 2025-11-30; read-through 0; evidence basis v1:sha256:039c9d5861f070a5ed3734dbdae9a68ea555408405b8683b97c96928d029ae19";
    expect(skippedPlan["summaryStem"]).toBe(expectedSkippedSummary);
    expect(skippedPlan["provenanceStem"]).toBe(expectedSkippedProvenance);

    const skippedCheckFindings = await checkRecordedBlocks([
      {
        key: "2025-11 November",
        plain: [
          "### 2025-11 November · Quiet autumn month",
          "",
          `${expectedSkippedSummary} · approved by Ada`,
        ].join("\n"),
        appearance: "approved",
        fields: `${expectedSkippedProvenance}; claim evidence none; approved 2026-05-15 by Ada`,
      },
    ]);
    expect(skippedCheckFindings).toEqual([]);

    const afterApril = await writeRecordedBlocks([
      recordedChapter({
        key: "2026-04 April",
        heading: "2026-04 April · Seedlings planted",
        summaryLine:
          "1 Apr to 30 Apr 2026 · 12 texts · no gaps · approved by Ada",
        window: "2026-04-01 to 2026-04-30 Europe/Lisbon",
        approved: "2026-05-02 by Ada",
        appearance: "approved",
      }),
    ]);

    const notDueCli = fixtureWiki({
      environment: { XDG_STATE_HOME: afterApril.stateHome },
      ingestion: true,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        chapterLength: "monthly",
        clock: () => new Date("2026-05-15T12:00:00Z"),
      },
    });
    const notDuePlan = readObject(
      await runChapterPlanInProcess(notDueCli, afterApril.wiki),
      "notDuePlan",
      (record) => record,
    );
    const expectedDraftSummary =
      "1 May to 15 May 2026 so far · no messages · 2 gaps";
    const expectedDraftProvenance =
      "window 2026-05-01 to 2026-05-15 Europe/Lisbon; counted none; written episodes 0; other episodes 0; reflections 0; coverage gaps chat 2026-05-01 to 2026-05-14, mail 2026-05-01 to 2026-05-14; read-through 0; evidence basis v1:sha256:392978fb28f251238e1ad54da43967a549292d43d86ae110c8e024c31fad97d0";
    expect(notDuePlan["due"]).toBe(false);
    expect(notDuePlan["summaryStem"]).toBe(expectedDraftSummary);
    expect(notDuePlan["provenanceStem"]).toBe(expectedDraftProvenance);

    const draftCheckFindings = await checkRecordedBlocks([
      {
        key: "2026-05 May",
        plain: draftChapterPlainWith(
          "2026-05 May · draft, closes 1 Jun",
          `${expectedDraftSummary} · not yet approved`,
        ),
        appearance: "draft",
        fields: `${expectedDraftProvenance}; claim evidence 1: chat:1`,
      },
    ]);
    expect(draftCheckFindings).toEqual([]);
  });
});

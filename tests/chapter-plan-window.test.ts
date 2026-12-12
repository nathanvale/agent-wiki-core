import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  oracleEmptyPlanFields,
  planInProcess,
  recordedChapter,
} from "./support/chapter-plan.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { parseJsonRecord, readObject } from "./support/json.ts";
import {
  recordedRelationshipWiki,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import { defaultRelationshipSettings } from "./support/relationship.ts";
import { root, spawnCliPlain, testTimeoutForCommands } from "./support/wiki.ts";

const realProcessTimeout = testTimeoutForCommands(5);

describe("spec D check 1: chapter plan mounting and public surface", () => {
  test("a tool with only ingestion or only relationship omits chapter from --help, and both mount chapter plan", async () => {
    const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
    const ingestionOnly = spawnCliPlain(consumerCliPath, ["--help"], {
      timeoutMilliseconds: realProcessTimeout,
      extraEnv: {
        FIXTURE_WIKI_INGESTION: "on",
        FIXTURE_WIKI_RELATIONSHIP: "off",
      },
    });
    expect(ingestionOnly.exitCode, ingestionOnly.stderr).toBe(0);
    expect(ingestionOnly.stdout).not.toMatch(/\bchapter\b/);

    const relationshipOnly = spawnCliPlain(consumerCliPath, ["--help"], {
      timeoutMilliseconds: realProcessTimeout,
      extraEnv: {
        FIXTURE_WIKI_INGESTION: "off",
        FIXTURE_WIKI_RELATIONSHIP: "on",
      },
    });
    expect(relationshipOnly.exitCode, relationshipOnly.stderr).toBe(0);
    expect(relationshipOnly.stdout).not.toMatch(/\bchapter\b/);

    const bothOptions = spawnCliPlain(consumerCliPath, ["--help"], {
      timeoutMilliseconds: realProcessTimeout,
      extraEnv: {
        FIXTURE_WIKI_INGESTION: "on",
        FIXTURE_WIKI_RELATIONSHIP: "on",
      },
    });
    expect(bothOptions.exitCode, bothOptions.stderr).toBe(0);
    expect(bothOptions.stdout).toMatch(/\bchapter\b/);

    const relationshipOnlyInProcess = fixtureWiki({
      environment: {},
      ingestion: false,
      relationship: defaultRelationshipSettings,
    });
    const unmountedRun = await relationshipOnlyInProcess.inProcess([
      "chapter",
      "plan",
      "--wiki",
      recordedRelationshipWiki(),
      "--record",
      "person_ada",
    ]);
    expect(unmountedRun.kind).toBe("envelope");
    if (unmountedRun.kind !== "envelope") {
      throw new Error("Expected envelope for unmounted chapter plan.");
    }
    expect(unmountedRun.exitCode, unmountedRun.envelope.message).toBe(2);
    expect(unmountedRun.envelope.message).toMatch(/No declared command/i);
  });

  test("recorded-surface.json lists fixture-wiki.chapter.plan under fixtureDiscovery", () => {
    const recorded = parseJsonRecord(
      readFileSync(join(root, "recorded-surface.json"), "utf8"),
      "recorded-surface.json",
    );
    const fixtureDiscovery = readObject(
      recorded["fixtureDiscovery"],
      "recorded-surface.json.fixtureDiscovery",
      (record) => record,
    );
    const availablePaths = fixtureDiscovery["availablePaths"];
    expect(Array.isArray(availablePaths)).toBe(true);
    expect(availablePaths).toContain("fixture-wiki.chapter.plan");
  });
});

describe("spec D check 2: chapter plan window rule", () => {
  test("with clock at 15 May 2026 and no approved chapter, monthly catches up from 2025-11 and quarterly or unset from 2025-10", async () => {
    const wiki = recordedRelationshipWiki();
    const stateHome = newStateHome();

    const monthly = await planInProcess({
      wiki,
      stateHome,
      clock: "2026-05-15T12:00:00Z",
      chapterLength: "monthly",
    });
    expect(monthly).toEqual({
      window: {
        firstLocalDate: "2025-11-01",
        lastLocalDate: "2025-11-30",
        timeZone: "Europe/Lisbon",
      },
      chapterKey: "2025-11",
      windowLabel: "2025-11 November",
      due: true,
      dueOn: "2025-12-01",
      chapterLength: "monthly",
      skippedSpan: null,
      summaryNow: "Ada coordinates community garden plots.",
      cutoff: "2026-05-15T13:00:00+01:00",
      ...oracleEmptyPlanFields({
        firstLocalDate: "2025-11-01",
        lastLocalDate: "2025-11-30",
        timeZone: "Europe/Lisbon",
        gapFirstLocalDate: "2025-11-01",
        gapLastLocalDate: "2025-11-30",
        gapFromIso: "2025-11-01T00:00:00Z",
        gapThroughIso: "2025-12-01T00:00:00Z",
        summaryDates: "1 Nov to 30 Nov 2025",
      }),
    });

    const quarterly = await planInProcess({
      wiki,
      stateHome,
      clock: "2026-05-15T12:00:00Z",
      chapterLength: "quarterly",
    });
    expect(quarterly).toEqual({
      window: {
        firstLocalDate: "2025-10-01",
        lastLocalDate: "2025-12-31",
        timeZone: "Europe/Lisbon",
      },
      chapterKey: "2025-10",
      windowLabel: "2025-10 Q4 Oct to Dec",
      due: true,
      dueOn: "2026-01-01",
      chapterLength: "quarterly",
      skippedSpan: null,
      summaryNow: "Ada coordinates community garden plots.",
      cutoff: "2026-05-15T13:00:00+01:00",
      ...oracleEmptyPlanFields({
        firstLocalDate: "2025-10-01",
        lastLocalDate: "2025-12-31",
        timeZone: "Europe/Lisbon",
        gapFirstLocalDate: "2025-10-01",
        gapLastLocalDate: "2025-12-31",
        gapFromIso: "2025-10-01T00:00:00+01:00",
        gapThroughIso: "2026-01-01T00:00:00Z",
        summaryDates: "1 Oct to 31 Dec 2025",
      }),
    });

    const unsetLength = await planInProcess({
      wiki,
      stateHome,
      clock: "2026-05-15T12:00:00Z",
    });
    expect(unsetLength).toEqual(quarterly);
  });

  test("advances one window after an approved November, March or April chapter, and holds May on a late closing", async () => {
    const afterNovember = await writeRecordedBlocks([
      recordedChapter({
        key: "2025-11 November",
        heading: "2025-11 November · Autumn seed sorting",
        summaryLine:
          "1 Nov to 30 Nov 2025 · 12 texts · no gaps · approved by Ada",
        window: "2025-11-01 to 2025-11-30 Europe/Lisbon",
        approved: "2025-12-02 by Ada",
        appearance: "approved",
      }),
    ]);
    expect(
      await planInProcess({
        ...afterNovember,
        clock: "2026-05-15T12:00:00Z",
        chapterLength: "monthly",
      }),
    ).toEqual({
      window: {
        firstLocalDate: "2025-12-01",
        lastLocalDate: "2025-12-31",
        timeZone: "Europe/Lisbon",
      },
      chapterKey: "2025-12",
      windowLabel: "2025-12 December",
      due: true,
      dueOn: "2026-01-01",
      chapterLength: "monthly",
      skippedSpan: null,
      summaryNow: "Ada coordinates community garden plots.",
      cutoff: "2026-05-15T13:00:00+01:00",
      ...oracleEmptyPlanFields({
        firstLocalDate: "2025-12-01",
        lastLocalDate: "2025-12-31",
        timeZone: "Europe/Lisbon",
        gapFirstLocalDate: "2025-12-01",
        gapLastLocalDate: "2025-12-31",
        gapFromIso: "2025-12-01T00:00:00Z",
        gapThroughIso: "2026-01-01T00:00:00Z",
        summaryDates: "1 Dec to 31 Dec 2025",
        danglingLocators: [{ chapterKey: "2025-11", count: 1 }],
      }),
      foldDue: ["2025-11"],
      volumeStems: [
        {
          volumeKey: "2025",
          foldedChapters: ["2025-11"],
          titlePrefix: "2025 · volume, 1 chapter",
          summaryStem:
            "1 Jan to 31 Dec 2025 · 1 approved chapter folded on 15 May 2026.",
          provenancePrefix: "foldedChapters 2025-11",
        },
      ],
    });

    const afterMarch = await writeRecordedBlocks([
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
    expect(
      await planInProcess({
        ...afterMarch,
        clock: "2026-05-15T12:00:00Z",
        chapterLength: "monthly",
      }),
    ).toEqual({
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
      ...oracleEmptyPlanFields({
        firstLocalDate: "2026-04-01",
        lastLocalDate: "2026-04-30",
        timeZone: "Europe/Lisbon",
        gapFirstLocalDate: "2026-04-01",
        gapLastLocalDate: "2026-04-30",
        gapFromIso: "2026-04-01T00:00:00+01:00",
        gapThroughIso: "2026-05-01T00:00:00+01:00",
        summaryDates: "1 Apr to 30 Apr 2026",
        danglingLocators: [{ chapterKey: "2026-03", count: 1 }],
      }),
    });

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
    expect(
      await planInProcess({
        ...afterApril,
        clock: "2026-05-15T12:00:00Z",
        chapterLength: "monthly",
      }),
    ).toEqual({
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
      ...oracleEmptyPlanFields({
        firstLocalDate: "2026-05-01",
        lastLocalDate: "2026-05-15",
        timeZone: "Europe/Lisbon",
        gapFirstLocalDate: "2026-05-01",
        gapLastLocalDate: "2026-05-14",
        gapFromIso: "2026-05-01T00:00:00+01:00",
        gapThroughIso: "2026-05-15T00:00:00+01:00",
        summaryDates: "1 May to 15 May 2026 so far",
        danglingLocators: [{ chapterKey: "2026-04", count: 1 }],
      }),
    });

    expect(
      await planInProcess({
        ...afterApril,
        clock: "2026-06-20T12:00:00Z",
        chapterLength: "monthly",
      }),
    ).toEqual({
      window: {
        firstLocalDate: "2026-05-01",
        lastLocalDate: "2026-05-31",
        timeZone: "Europe/Lisbon",
      },
      chapterKey: "2026-05",
      windowLabel: "2026-05 May",
      due: true,
      dueOn: "2026-06-01",
      chapterLength: "monthly",
      skippedSpan: null,
      summaryNow: "Ada coordinates community garden plots.",
      cutoff: "2026-06-20T13:00:00+01:00",
      ...oracleEmptyPlanFields({
        firstLocalDate: "2026-05-01",
        lastLocalDate: "2026-05-31",
        timeZone: "Europe/Lisbon",
        gapFirstLocalDate: "2026-05-01",
        gapLastLocalDate: "2026-05-31",
        gapFromIso: "2026-05-01T00:00:00+01:00",
        gapThroughIso: "2026-06-01T00:00:00+01:00",
        summaryDates: "1 May to 31 May 2026",
        danglingLocators: [{ chapterKey: "2026-04", count: 1 }],
      }),
    });
  });

  test("ignores a live draft chapter above the latest approved chapter and reads a hand-kept chapter from its summary line", async () => {
    const withDraft = await writeRecordedBlocks([
      recordedChapter({
        key: "2026-04 April",
        heading: "2026-04 April · draft, closes 1 May",
        summaryLine:
          "1 Apr to 20 Apr 2026 so far · 12 texts · no gaps · not yet approved",
        window: "2026-04-01 to 2026-04-20 Europe/Lisbon",
        approved: null,
        appearance: "draft",
      }),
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
    expect(
      await planInProcess({
        ...withDraft,
        clock: "2026-05-15T12:00:00Z",
        chapterLength: "monthly",
      }),
    ).toEqual({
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
      ...oracleEmptyPlanFields({
        firstLocalDate: "2026-04-01",
        lastLocalDate: "2026-04-30",
        timeZone: "Europe/Lisbon",
        gapFirstLocalDate: "2026-04-01",
        gapLastLocalDate: "2026-04-30",
        gapFromIso: "2026-04-01T00:00:00+01:00",
        gapThroughIso: "2026-05-01T00:00:00+01:00",
        summaryDates: "1 Apr to 30 Apr 2026",
        danglingLocators: [{ chapterKey: "2026-03", count: 1 }],
      }),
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
    expect(
      await planInProcess({
        wiki: handKeptWiki,
        stateHome: newStateHome(),
        clock: "2026-05-15T12:00:00Z",
        chapterLength: "monthly",
      }),
    ).toEqual({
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
      ...oracleEmptyPlanFields({
        firstLocalDate: "2026-04-01",
        lastLocalDate: "2026-04-30",
        timeZone: "Europe/Lisbon",
        gapFirstLocalDate: "2026-04-01",
        gapLastLocalDate: "2026-04-30",
        gapFromIso: "2026-04-01T00:00:00+01:00",
        gapThroughIso: "2026-05-01T00:00:00+01:00",
        summaryDates: "1 Apr to 30 Apr 2026",
      }),
    });
  });

  test("ignores a recorded non-draft chapter whose block entry carries no approved field above an approved earlier chapter", async () => {
    const withoutApproval = await writeRecordedBlocks([
      recordedChapter({
        key: "2026-04 April",
        heading: "2026-04 April · Seedlings planted",
        summaryLine:
          "1 Apr to 30 Apr 2026 · 12 texts · no gaps · approved by Ada",
        window: "2026-04-01 to 2026-04-30 Europe/Lisbon",
        approved: null,
        appearance: "approved",
      }),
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

    expect(
      await planInProcess({
        ...withoutApproval,
        clock: "2026-05-15T12:00:00Z",
        chapterLength: "monthly",
      }),
    ).toEqual({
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
      ...oracleEmptyPlanFields({
        firstLocalDate: "2026-04-01",
        lastLocalDate: "2026-04-30",
        timeZone: "Europe/Lisbon",
        gapFirstLocalDate: "2026-04-01",
        gapLastLocalDate: "2026-04-30",
        gapFromIso: "2026-04-01T00:00:00+01:00",
        gapThroughIso: "2026-05-01T00:00:00+01:00",
        summaryDates: "1 Apr to 30 Apr 2026",
        danglingLocators: [{ chapterKey: "2026-03", count: 1 }],
      }),
    });
  });
});

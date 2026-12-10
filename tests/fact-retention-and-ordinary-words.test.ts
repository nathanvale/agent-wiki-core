import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  standingFactsHeader,
  standingFactsHeading,
} from "../src/relationship/fact-tables/rules.ts";
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { readRecordsArray } from "./support/chapter-plan.ts";
import {
  buildChapterBlock,
  buildDraftSection,
  readPlanStems,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import {
  blockPutArgv,
  recordedRelationshipWiki,
} from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";

const fixedClock = "2026-10-04T10:00:00Z";
const closingDay = "2026-10-04";

function makeCli(stateHome: string, ordinaryWords?: readonly string[]) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "quarterly",
      clock: () => new Date(fixedClock),
      ...(ordinaryWords === undefined ? {} : { ordinaryWords }),
    },
  });
}

function standingFactsPlain(rows: readonly string[]): string {
  return [
    `### ${standingFactsHeading}`,
    "",
    `| ${standingFactsHeader.join(" | ")} |`,
    "| --- | --- | --- | --- |",
    ...rows,
  ].join("\n");
}

function writeLogRows(wiki: string, rows: readonly string[]): void {
  const folder = join(wiki, "weekly-log");
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, "2026.tsv"),
    `${[weeklyLogHeader, ...rows].join("\n")}\n`,
    "utf8",
  );
}

function lineNumberOf(text: string, needle: string): number {
  const index = text.split("\n").findIndex((line) => line.includes(needle));
  expect(index).toBeGreaterThanOrEqual(0);
  return index + 1;
}

async function runPlanDraft(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  draftPath: string,
) {
  const outcome = await cli.inProcess([
    "chapter",
    "plan",
    "--wiki",
    wiki,
    "--record",
    "person_ada",
    "--draft",
    draftPath,
  ]);
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") throw new Error("Expected envelope");
  expect(outcome.exitCode, outcome.envelope.message).toBe(0);
  const data = readObject(
    outcome.envelope.result.data,
    "chapter plan data",
    (r) => r,
  );
  const draft = readObject(data["draft"], "chapter plan data.draft", (r) => r);
  return {
    status: String(draft["status"]),
    findings: readRecordsArray(draft["findings"], "draft.findings"),
  };
}

describe("spec K ticket 2 AC 2: fact-retention check and ordinaryWords", () => {
  test("passes when pet name, date, and count are backed by table or log, and flags each missing backing row with line and kind", async () => {
    const wiki = recordedRelationshipWiki();
    writeLogRows(wiki, [
      "L1\t2026-09-14\t2026-W38\tperson_ada\tinteraction\tWalked 3 laps by the river\t2026-09-14\tchat:m1\t-\t-\tnormal\t-",
    ]);
    const stateHome = newStateHome();
    const cli = makeCli(stateHome);
    const planOutcome = await cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
    ]);
    expect(planOutcome.kind).toBe("envelope");
    if (planOutcome.kind !== "envelope") throw new Error("Expected envelope");
    const planData = readObject(
      planOutcome.envelope.result.data,
      "plan data",
      (r) => r,
    );
    const windowLabel = String(planData["windowLabel"]);
    const stems = await readPlanStems(cli, wiki);

    const claimText = "- Observed: We walked Piper for 3 laps on 14 Sep.";
    const backedDraft = writeDraftFile(
      buildDraftSection(
        [
          [
            standingFactsPlain([
              "| Pet | Piper (terrier) | 2024 | 2026-09-14 |",
            ]),
            "provenance: row 1: group=people-and-animals; known-by=said; evidence=log L1",
          ].join("\n"),
          buildChapterBlock({
            heading: `${windowLabel} · River walk with Piper`,
            summaryLine: `${stems.summaryStem} · approved by Owner`,
            claims: [claimText],
            provenanceLine: `${stems.provenanceStem}; claim evidence 1: log L1; approved ${closingDay} by Owner`,
          }),
        ],
        { summary: "Ada stays close through quiet walks." },
      ),
    );
    const backedAudit = await runPlanDraft(cli, wiki, backedDraft);
    expect(backedAudit.findings).toEqual([]);
    expect(backedAudit.status).toBe("awaiting-approval");

    const noTableText = buildDraftSection(
      [
        buildChapterBlock({
          heading: `${windowLabel} · River walk with Piper`,
          summaryLine: `${stems.summaryStem} · approved by Owner`,
          claims: [claimText],
          provenanceLine: `${stems.provenanceStem}; claim evidence 1: log L1; approved ${closingDay} by Owner`,
        }),
      ],
      { summary: "Ada stays close through quiet walks." },
    );
    const noTableAudit = await runPlanDraft(
      cli,
      wiki,
      writeDraftFile(noTableText),
    );
    const noTableRetention = noTableAudit.findings.filter(
      (f) => f["kind"] === "fact-not-retained",
    );
    const noTableClaimLine = lineNumberOf(noTableText, claimText);
    expect(noTableRetention.length).toBe(1);
    expect(noTableRetention[0]?.["line"]).toBe(noTableClaimLine);
    expect(String(noTableRetention[0]?.["detail"])).toContain(
      'mentions name "Piper"',
    );

    const unbackedWiki = recordedRelationshipWiki();
    const unbackedStateHome = newStateHome();
    const unbackedCli = makeCli(unbackedStateHome);
    const unbackedStems = await readPlanStems(unbackedCli, unbackedWiki);

    const noLogText = buildDraftSection(
      [
        [
          standingFactsPlain(["| Pet | Piper (terrier) | 2024 | 2026-09-14 |"]),
          "provenance: row 1: group=people-and-animals; known-by=said; evidence=log L1",
        ].join("\n"),
        buildChapterBlock({
          heading: `${windowLabel} · River walk`,
          summaryLine: `${unbackedStems.summaryStem} · approved by Owner`,
          claims: [claimText],
          provenanceLine: `${unbackedStems.provenanceStem}; claim evidence none; approved ${closingDay} by Owner`,
        }),
      ],
      { summary: "Ada stays close through quiet walks." },
    );
    const noLogAudit = await runPlanDraft(
      unbackedCli,
      unbackedWiki,
      writeDraftFile(noLogText),
    );
    const noLogRetention = noLogAudit.findings.filter(
      (f) => f["kind"] === "fact-not-retained",
    );
    const noLogClaimLine = lineNumberOf(noLogText, claimText);
    expect(noLogRetention.length).toBe(1);
    expect(noLogRetention[0]?.["line"]).toBe(noLogClaimLine);
    expect(String(noLogRetention[0]?.["detail"])).toContain(
      'mentions number "3"',
    );

    const unbackedText = buildDraftSection(
      [
        buildChapterBlock({
          heading: `${windowLabel} · River walk`,
          summaryLine: `${unbackedStems.summaryStem} · approved by Owner`,
          claims: [claimText],
          provenanceLine: `${unbackedStems.provenanceStem}; claim evidence none; approved ${closingDay} by Owner`,
        }),
      ],
      { summary: "Ada stays close through quiet walks." },
    );
    const unbackedDraft = writeDraftFile(unbackedText);
    const unbackedAudit = await runPlanDraft(
      unbackedCli,
      unbackedWiki,
      unbackedDraft,
    );
    const retentionFindings = unbackedAudit.findings.filter(
      (f) => f["kind"] === "fact-not-retained",
    );
    const unbackedClaimLine = lineNumberOf(unbackedText, claimText);
    expect(retentionFindings.length).toBe(3);
    const details = retentionFindings.map((f) => String(f["detail"]));
    expect(details.some((d) => d.includes('mentions name "Piper"'))).toBe(true);
    expect(details.some((d) => d.includes('mentions number "3"'))).toBe(true);
    expect(details.some((d) => d.includes('mentions date "14 Sep"'))).toBe(
      true,
    );
    for (const finding of retentionFindings) {
      expect(finding["line"]).toBe(unbackedClaimLine);
    }
  });

  test("negative controls: exempts first word, I/contractions, sentence starts, months, weekdays, possessives, ordinaryWords, Pattern mark, and Owner confirmed date", async () => {
    const wiki = recordedRelationshipWiki();
    const stateHome = newStateHome();
    const cli = makeCli(stateHome, ["allotment"]);

    const earlier1 = await cli.inProcess(
      blockPutArgv(wiki, {
        key: "2026-01 Q1 Jan to Mar",
        plain: [
          "### 2026-01 Q1 Jan to Mar · Winter start",
          "",
          "1 Jan to 31 Mar 2026 · no messages · no gaps · approved by Owner",
        ].join("\n"),
        appearance: "approved",
        fields:
          "window 2026-01-01 to 2026-03-31 Europe/Lisbon; counted none; written episodes 0; other episodes 0; reflections 0; coverage gaps none; read-through 0; evidence basis v2:sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa; claim evidence none; approved 2026-04-01 by Owner",
      }),
    );
    expect(earlier1.kind).toBe("envelope");
    const earlier2 = await cli.inProcess(
      blockPutArgv(wiki, {
        key: "2026-04 Q2 Apr to Jun",
        plain: [
          "### 2026-04 Q2 Apr to Jun · Spring check-in",
          "",
          "1 Apr to 30 Jun 2026 · no messages · no gaps · approved by Owner",
        ].join("\n"),
        appearance: "approved",
        fields:
          "window 2026-04-01 to 2026-06-30 Europe/Lisbon; counted none; written episodes 0; other episodes 0; reflections 0; coverage gaps none; read-through 0; evidence basis v2:sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb; claim evidence none; approved 2026-07-01 by Owner",
      }),
    );
    expect(earlier2.kind).toBe("envelope");

    const planOutcome = await cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
    ]);
    expect(planOutcome.kind).toBe("envelope");
    if (planOutcome.kind !== "envelope") throw new Error("Expected envelope");
    const planData = readObject(
      planOutcome.envelope.result.data,
      "plan data",
      (r) => r,
    );
    const windowLabel = String(planData["windowLabel"]);
    const stems = await readPlanStems(cli, wiki);

    const observedClaim =
      "- Observed: Earlier I noticed I'm calmer when I've walked Piper's route on Tuesday in September. Usually we pause? Really: quiet mornings! Later we enjoy Allotment walks.";
    const draftText = buildDraftSection(
      [
        [
          standingFactsPlain(["| Pet | Piper (terrier) | 2024 | 2026-09-14 |"]),
          "provenance: row 1: group=people-and-animals; known-by=said; evidence=chapter 2026-04",
        ].join("\n"),
        buildChapterBlock({
          heading: `${windowLabel} · Steady autumn`,
          summaryLine: `${stems.summaryStem} · approved by Owner`,
          claims: [
            observedClaim,
            `- Pattern: Calm rhythm holds across quarters; Owner confirmed ${closingDay}`,
          ],
          provenanceLine: `${stems.provenanceStem}; claim evidence 1: chapter 2026-04 | 2: chapter 2026-01, chapter 2026-04; approved ${closingDay} by Owner`,
        }),
        [
          "### 2026-04 Q2 Apr to Jun · Spring check-in",
          "",
          "1 Apr to 30 Jun 2026 · no messages · no gaps · approved by Owner",
        ].join("\n"),
        [
          "### 2026-01 Q1 Jan to Mar · Winter start",
          "",
          "1 Jan to 31 Mar 2026 · no messages · no gaps · approved by Owner",
        ].join("\n"),
      ],
      { summary: "Ada keeps steady walks through autumn." },
    );
    const draft = writeDraftFile(draftText);
    const audit = await runPlanDraft(cli, wiki, draft);
    expect(
      audit.findings.filter((f) => f["kind"] === "fact-not-retained"),
    ).toEqual([]);

    const withoutOrdinaryCli = makeCli(stateHome);
    const positiveAudit = await runPlanDraft(withoutOrdinaryCli, wiki, draft);
    const positiveRetention = positiveAudit.findings.filter(
      (f) => f["kind"] === "fact-not-retained",
    );
    expect(positiveRetention.length).toBe(1);
    expect(positiveRetention[0]?.["line"]).toBe(
      lineNumberOf(draftText, observedClaim),
    );
    expect(String(positiveRetention[0]?.["detail"])).toContain(
      'mentions name "Allotment"',
    );
  });

  test("omitting a generated brief whose date is held nowhere else does not emit fact-not-retained, while drafting it emits view-drafted", async () => {
    const wiki = recordedRelationshipWiki();
    const stateHome = newStateHome();
    const cli = makeCli(stateHome);

    const putBrief = await cli.inProcess(
      blockPutArgv(wiki, {
        key: "The story so far",
        plain: [
          "### The story so far",
          "",
          "- **Next cue:** Dinner planned for 2026-11-20.",
        ].join("\n"),
        appearance: "generated",
        fields: "claim evidence none; read 2026-10-04",
      }),
    );
    expect(putBrief.kind).toBe("envelope");

    const cleanDraft = writeDraftFile(buildDraftSection([], { summary: null }));
    const cleanAudit = await runPlanDraft(cli, wiki, cleanDraft);
    expect(
      cleanAudit.findings.some((f) => f["kind"] === "fact-not-retained"),
    ).toBe(false);

    const draftedBrief = writeDraftFile(
      buildDraftSection(
        [
          [
            "### The story so far",
            "",
            "- **Next cue:** Catch up soon.",
            "provenance: claim evidence none; read 2026-10-04",
          ].join("\n"),
        ],
        { summary: null },
      ),
    );
    const draftedAudit = await runPlanDraft(cli, wiki, draftedBrief);
    expect(
      draftedAudit.findings.some((f) => f["kind"] === "view-drafted"),
    ).toBe(true);
    expect(
      draftedAudit.findings.some((f) => f["kind"] === "fact-not-retained"),
    ).toBe(false);
  });

  test("wikiCoreFor throws on blank ordinaryWords entry and defaults omitted ordinaryWords to empty list", () => {
    expect(() =>
      fixtureWiki({
        environment: {},
        ingestion: true,
        relationship: {
          ...defaultCombinedRelationshipSettings,
          ordinaryWords: ["   "],
        },
      }),
    ).toThrow(/ordinaryWords/i);

    expect(() =>
      fixtureWiki({
        environment: {},
        ingestion: true,
        relationship: defaultCombinedRelationshipSettings,
      }),
    ).not.toThrow();
  });
});

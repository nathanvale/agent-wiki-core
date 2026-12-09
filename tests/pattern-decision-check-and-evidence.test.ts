import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { pushBatchInProcess, recordedChapter } from "./support/chapter-plan.ts";
import { runChapterApplyInProcess } from "./support/chapter-apply.ts";
import { writeDraftFile } from "./support/draft-audit.ts";
import {
  buildFoldDraft,
  seedFourChaptersOf2025,
  sydneyFoldCli,
} from "./support/fold-volume.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readObject, readString } from "./support/json.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import { testFolder } from "./support/test-folder.ts";

const fixedClock = "2026-05-15T12:00:00Z";

function mountedCli(stateHome: string) {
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

function writeLogFile(wiki: string, rows: readonly string[]): void {
  const dir = join(wiki, "weekly-log");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "2026.tsv"),
    `${[weeklyLogHeader, ...rows].join("\n")}\n`,
    "utf8",
  );
}

function writeDraft(rows: readonly string[]): string {
  const path = join(testFolder("pattern-decision-check-"), "draft.tsv");
  writeFileSync(path, `${rows.join("\n")}\n`, "utf8");
  return path;
}

function readDraftFindings(data: unknown): readonly {
  readonly check: string;
  readonly kind: string;
  readonly detail: string;
}[] {
  const root = readObject(data, "planData", (fields) => fields);
  const draft = readObject(root["draft"], "draft", (fields) => fields);
  const raw = draft["findings"];
  if (!Array.isArray(raw)) throw new Error("Expected draft.findings array.");
  return raw.map((item, index) =>
    readObject(item, `findings[${String(index)}]`, (fields) => ({
      check: readString(fields["check"], "check"),
      kind: readString(fields["kind"], "kind"),
      detail: readString(fields["detail"], "detail"),
    })),
  );
}

function rowLine(input: {
  readonly id: string;
  readonly date: string;
  readonly week: string;
  readonly kind: string;
  readonly what?: string;
  readonly evidence?: string;
  readonly refs?: string;
  readonly level?: string;
}): string {
  return [
    input.id,
    input.date,
    input.week,
    "person_ada",
    input.kind,
    input.what ?? "Recurring pattern note.",
    "-",
    input.evidence ?? "chat:held-1",
    input.refs ?? "-",
    "-",
    input.level ?? "normal",
    "-",
  ].join("\t");
}

async function seedDecisionWiki() {
  const seeded = await writeRecordedBlocks([
    recordedChapter({
      key: "2026-04 April",
      heading: "2026-04 April · Spring notes",
      summaryLine:
        "1 Apr to 30 Apr 2026 · 12 texts · no gaps · approved by Ada",
      window: "2026-04-01 to 2026-04-30 Europe/Lisbon",
      approved: "2026-05-01 by Ada",
      appearance: "approved",
    }),
  ]);
  const cli = mountedCli(seeded.stateHome);
  await pushBatchInProcess(cli, seeded.wiki, {
    version: 1,
    source: "chat",
    window: {
      from: "2026-04-01T00:00:00Z",
      through: "2026-05-15T12:00:00Z",
    },
    records: ["person_ada"],
    items: [
      {
        id: "held-1",
        kind: "interaction",
        record: "person_ada",
        locator: "chat:held-1",
        occurred: "2026-04-10T10:00:00Z",
        channel: "direct",
      },
      {
        id: "held-2",
        kind: "interaction",
        record: "person_ada",
        locator: "chat:held-2",
        occurred: "2026-05-05T10:00:00Z",
        channel: "direct",
      },
    ],
  });
  return { ...seeded, cli };
}

describe("P1-1: family check skips withdrawn pattern decision rows", () => {
  test("invalid hand-kept pattern-confirmed fails family check and appending a correction withdraws it to 0 findings", async () => {
    const { wiki, cli } = await seedDecisionWiki();
    const initialRows = [
      rowLine({
        id: "L1",
        date: "2026-04-10",
        week: "2026-W15",
        kind: "conflict",
        evidence: "chat:held-1",
      }),
      rowLine({
        id: "L2",
        date: "2026-05-05",
        week: "2026-W19",
        kind: "repair",
        evidence: "chat:held-2",
      }),
      rowLine({
        id: "L3",
        date: "2026-05-15",
        week: "2026-W20",
        kind: "pattern-confirmed",
        evidence: "chat:held-1, chat:held-2",
        refs: "L1, L2",
      }),
    ];
    writeLogFile(wiki, initialRows);

    const beforeOutcome = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(beforeOutcome.kind).toBe("envelope");
    if (beforeOutcome.kind !== "envelope") return;
    const beforeFindings = readFamilyCheckFindings(
      beforeOutcome.envelope.result.data,
    );
    expect(beforeFindings.map((finding) => finding.kind)).toEqual([
      "pattern-kind-mixed",
    ]);
    expect(beforeFindings[0]?.detail).toContain("correction");

    writeLogFile(wiki, [
      ...initialRows,
      rowLine({
        id: "L4",
        date: "2026-05-15",
        week: "2026-W20",
        kind: "correction",
        what: "Withdrew invalid mixed-kind pattern decision.",
        evidence: "chat:held-1",
        refs: "L3",
      }),
    ]);

    const afterOutcome = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(afterOutcome.kind).toBe("envelope");
    if (afterOutcome.kind !== "envelope") return;
    expect(readFamilyCheckFindings(afterOutcome.envelope.result.data)).toEqual(
      [],
    );
  });

  test("sealed pattern-confirmed whose cited sighting is withdrawn clears once a correction also withdraws the decision", async () => {
    const { wiki, cli } = await seedDecisionWiki();
    const seedDraft = writeDraft([
      rowLine({
        id: "L1",
        date: "2026-04-10",
        week: "2026-W15",
        kind: "conflict",
        evidence: "chat:held-1",
      }),
      rowLine({
        id: "L2",
        date: "2026-05-05",
        week: "2026-W19",
        kind: "conflict",
        evidence: "chat:held-2",
      }),
      rowLine({
        id: "L3",
        date: "2026-05-15",
        week: "2026-W20",
        kind: "pattern-confirmed",
        evidence: "chat:held-1, chat:held-2",
        refs: "L1, L2",
      }),
    ]);
    const applyInitial = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      seedDraft,
    ]);
    expect(applyInitial.kind).toBe("envelope");
    if (applyInitial.kind === "envelope") {
      expect(applyInitial.exitCode).toBe(0);
    }

    const withdrawSightingDraft = writeDraft([
      rowLine({
        id: "L4",
        date: "2026-05-15",
        week: "2026-W20",
        kind: "correction",
        what: "Withdrew sighting L2 after review.",
        evidence: "chat:held-2",
        refs: "L2",
      }),
    ]);
    const applySightingCorrection = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      withdrawSightingDraft,
    ]);
    expect(applySightingCorrection.kind).toBe("envelope");
    if (applySightingCorrection.kind === "envelope") {
      expect(applySightingCorrection.exitCode).toBe(0);
    }

    const staleOutcome = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(staleOutcome.kind).toBe("envelope");
    if (staleOutcome.kind !== "envelope") return;
    const staleFindings = readFamilyCheckFindings(
      staleOutcome.envelope.result.data,
    );
    expect(staleFindings.map((finding) => finding.kind)).toEqual([
      "row-withheld",
    ]);

    const withdrawDecisionDraft = writeDraft([
      rowLine({
        id: "L5",
        date: "2026-05-15",
        week: "2026-W20",
        kind: "correction",
        what: "Withdrew superseded pattern decision L3.",
        evidence: "chat:held-1",
        refs: "L3",
      }),
    ]);
    const applyDecisionCorrection = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      withdrawDecisionDraft,
    ]);
    expect(applyDecisionCorrection.kind).toBe("envelope");
    if (applyDecisionCorrection.kind === "envelope") {
      expect(applyDecisionCorrection.exitCode).toBe(0);
    }

    const clearedOutcome = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(clearedOutcome.kind).toBe("envelope");
    if (clearedOutcome.kind !== "envelope") return;
    expect(
      readFamilyCheckFindings(clearedOutcome.envelope.result.data),
    ).toEqual([]);
  });
});

describe("P2-1: family check builds detector spans including folded approved chapters", () => {
  test("pattern-confirmed citing sightings in two folded approved chapters passes weekly-log plan --draft and family check", async () => {
    const stateHome = newStateHome();
    const { wiki } = await seedFourChaptersOf2025({
      stateHome,
      include2026Chapter: true,
      patternChapter2026: true,
      briefLine:
        "- **Ask about:** Rain hike memories ([2025-07](#^c-2025-07)).",
    });

    const kept2026 = [
      "### 2026-01 Q1 Jan to Mar · New year walks",
      "",
      "1 Jan to 31 Mar 2026 · 4 texts · no gaps · approved by Owner",
      "",
      "- Observed: We walked along the bay.",
      "- Pattern: We keep returning to quiet walks; Owner confirmed 2026-04-02",
    ].join("\n");
    const briefUpdated = [
      "### The story so far",
      "",
      "- **Ask about:** Rain hike memories ([2025-07](#^v-2025)).",
      "provenance: claim evidence 1: chapter 2025-07",
    ].join("\n");

    const foldCli = sydneyFoldCli(stateHome, "2026-04-03T10:00:00Z");
    const foldDraft = writeDraftFile(
      buildFoldDraft({
        briefBlock: briefUpdated,
        kept2026Block: kept2026,
        volumeSummary:
          "1 Jan to 31 Dec 2025 · 4 approved chapters folded on 3 Apr 2026.",
      }),
    );
    const appliedFold = await runChapterApplyInProcess(
      foldCli,
      wiki,
      foldDraft,
    );
    expect(appliedFold.exitCode, appliedFold.envelope.message).toBe(0);

    const sightingsDraft = writeDraft([
      rowLine({
        id: "L1",
        date: "2025-01-15",
        week: "2025-W03",
        kind: "conflict",
        evidence: "chapter 2025-01",
      }),
      rowLine({
        id: "L2",
        date: "2025-07-15",
        week: "2025-W29",
        kind: "conflict",
        evidence: "chapter 2025-07",
      }),
    ]);
    const applySightings = await foldCli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      sightingsDraft,
    ]);
    expect(applySightings.kind).toBe("envelope");
    if (applySightings.kind === "envelope") {
      expect(applySightings.exitCode).toBe(0);
    }

    const decisionDraft = writeDraft([
      rowLine({
        id: "L3",
        date: "2026-04-03",
        week: "2026-W14",
        kind: "pattern-confirmed",
        evidence: "chapter 2025-01, chapter 2025-07",
        refs: "L1, L2",
      }),
    ]);
    const planOutcome = await foldCli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      decisionDraft,
    ]);
    expect(planOutcome.kind).toBe("envelope");
    if (planOutcome.kind !== "envelope") return;
    expect(readDraftFindings(planOutcome.envelope.result.data)).toEqual([]);

    const applyDecision = await foldCli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      decisionDraft,
    ]);
    expect(applyDecision.kind).toBe("envelope");
    if (applyDecision.kind === "envelope") {
      expect(applyDecision.exitCode).toBe(0);
    }

    const checkOutcome = await foldCli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(checkOutcome.kind).toBe("envelope");
    if (checkOutcome.kind !== "envelope") return;
    expect(readFamilyCheckFindings(checkOutcome.envelope.result.data)).toEqual(
      [],
    );
  });
});

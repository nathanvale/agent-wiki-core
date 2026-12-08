import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { blockKeyFromPlainBlock } from "../src/note-surface/rules.ts";
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import { runChapterApplyInProcess } from "./support/chapter-apply.ts";
import { readRecordsArray } from "./support/chapter-plan.ts";
import { writeDraftFile } from "./support/draft-audit.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  buildFoldDraft,
  seedFourChaptersOf2025,
  sydneyFoldCli,
} from "./support/fold-volume.ts";
import { readObject } from "./support/json.ts";
import {
  blockPutArgv,
  chapterFields,
} from "./support/relationship-recorded.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

describe("spec K ticket 3 AC 2: all four chapter-key readers survive a fold", () => {
  test("brief link #^v-2025, pattern claim, weekly-log check, and weekly-log draft audit accept folded key 2025-07", async () => {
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
      buildFoldDraft({ briefBlock: briefUpdated, kept2026Block: kept2026 }),
    );
    const applied = await runChapterApplyInProcess(foldCli, wiki, foldDraft);
    expect(applied.exitCode, applied.envelope.message).toBe(0);

    mkdirSync(join(wiki, "weekly-log"), { recursive: true });
    writeFileSync(
      join(wiki, "weekly-log/2026.tsv"),
      `${[
        weeklyLogHeader,
        "L1\t2026-04-03\t2026-W14\tperson_ada\tinteraction\tRecalled ridge hike\t-\tchapter 2025-07\t-\t-\tnormal\t-",
      ].join("\n")}\n`,
      "utf8",
    );

    const familyRun = await foldCli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(familyRun.kind).toBe("envelope");
    if (familyRun.kind === "envelope") {
      expect(readFamilyCheckFindings(familyRun.envelope.result.data)).toEqual(
        [],
      );
    }

    const logDraft = writeDraftFile(
      "L2\t2026-04-03\t2026-W14\tperson_ada\tinteraction\tMentioned rain jacket\t-\tchapter 2025-07\t-\t-\tnormal\t-\n",
    );
    const logPlan = await foldCli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      logDraft,
    ]);
    expect(logPlan.kind).toBe("envelope");
    if (logPlan.kind === "envelope") {
      expect(logPlan.exitCode, logPlan.envelope.message).toBe(0);
      const data = readObject(
        logPlan.envelope.result.data,
        "logPlan.data",
        (r) => r,
      );
      const draft = readObject(data["draft"], "logPlan.draft", (r) => r);
      expect(draft["findings"]).toEqual([]);
      expect(draft["status"]).toBe("awaiting-approval");
    }
  });

  test("brief link rejects stale #^c-2025-07 and wrong-volume #^v-2024 after 2025-07 is folded", async () => {
    const stateHome = newStateHome();
    const { wiki } = await seedFourChaptersOf2025({ stateHome });
    const cli = sydneyFoldCli(stateHome, "2026-01-02T10:00:00Z");

    const badChapterAnchorDraft = writeDraftFile(
      buildFoldDraft({
        briefBlock: [
          "### The story so far",
          "",
          "- **Ask about:** Rain hike memories ([2025-07](#^c-2025-07)).",
          "provenance: claim evidence 1: chapter 2025-07",
        ].join("\n"),
      }),
    );
    const badChapterPlan = await cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      badChapterAnchorDraft,
    ]);
    expect(badChapterPlan.kind).toBe("envelope");
    if (badChapterPlan.kind === "envelope") {
      const data = readObject(
        badChapterPlan.envelope.result.data,
        "data",
        (r) => r,
      );
      const findings = readRecordsArray(
        readObject(data["draft"], "draft", (r) => r)["findings"],
        "findings",
      );
      expect(
        findings.some((f) => f["kind"] === "read-model-unknown-chapter"),
      ).toBe(true);
    }

    const wrongVolumeDraft = writeDraftFile(
      buildFoldDraft({
        briefBlock: [
          "### The story so far",
          "",
          "- **Ask about:** Rain hike memories ([2025-07](#^v-2024)).",
          "provenance: claim evidence 1: chapter 2025-07",
        ].join("\n"),
      }),
    );
    const wrongVolumePlan = await cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      wrongVolumeDraft,
    ]);
    expect(wrongVolumePlan.kind).toBe("envelope");
    if (wrongVolumePlan.kind === "envelope") {
      const data = readObject(
        wrongVolumePlan.envelope.result.data,
        "data",
        (r) => r,
      );
      const findings = readRecordsArray(
        readObject(data["draft"], "draft", (r) => r)["findings"],
        "findings",
      );
      expect(
        findings.some((f) => f["kind"] === "read-model-unknown-chapter"),
      ).toBe(true);
    }
  });

  test("pattern check fires pattern-overlapping-windows when a pattern cites folded 2025-07 and an overlapping window", async () => {
    const stateHome = newStateHome();
    const { wiki } = await seedFourChaptersOf2025({ stateHome });
    const foldCli = sydneyFoldCli(stateHome, "2026-04-03T10:00:00Z");
    const foldDraft = writeDraftFile(buildFoldDraft({}));
    const applied = await runChapterApplyInProcess(foldCli, wiki, foldDraft);
    expect(applied.exitCode, applied.envelope.message).toBe(0);

    const overlappingPlain = [
      "### 2025-08 Q3 Aug · Overlap check",
      "",
      "1 Aug to 31 Aug 2025 · 4 texts · no gaps · approved by Owner",
      "",
      "- Observed: We walked in late winter.",
      "- Pattern: We keep returning to ridge walks; Owner confirmed 2026-04-02",
    ].join("\n");
    const put = await foldCli.inProcess(
      blockPutArgv(wiki, {
        key: blockKeyFromPlainBlock(overlappingPlain),
        plain: overlappingPlain,
        appearance: "approved",
        fields: chapterFields({
          window: "2025-08-01 to 2025-08-31 Australia/Sydney",
          counted: "4 texts",
          writtenEpisodes: "2",
          claimEvidence: "1: chat:1 | 2: chapter 2025-07, chapter 2025-08",
          approved: "2026-04-02 by Owner",
        }),
      }),
    );
    expect(put.kind).toBe("envelope");
    if (put.kind === "envelope") {
      expect(put.exitCode, put.envelope.message).toBe(0);
    }

    const familyRun = await foldCli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(familyRun.kind).toBe("envelope");
    if (familyRun.kind === "envelope") {
      const findings = readFamilyCheckFindings(familyRun.envelope.result.data);
      expect(
        findings.some(
          (finding) => finding.kind === "pattern-overlapping-windows",
        ),
      ).toBe(true);
    }
  });
});

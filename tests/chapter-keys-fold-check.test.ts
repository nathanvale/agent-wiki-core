import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  blockKeyFromPlainBlock,
  nativeBlockHandle,
  normalizePlainBlock,
  surfaceRevision,
} from "../src/note-surface/rules.ts";
import type {
  BlockEntry,
  BlockKey,
  SectionRead,
} from "../src/note-surface/rules.ts";
import { recordChapterKeysForSection } from "../src/relationship/chapter-keys/rules.ts";
import { parseRelationshipSection } from "../src/relationship/section/rules.ts";
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import {
  chapterApplyPersonNote,
  createChapterApplyWiki,
  runChapterApplyInProcess,
} from "./support/chapter-apply.ts";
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

function sectionReadWithSingleBlock(
  plain: string,
  entry: BlockEntry | null,
): SectionRead {
  const key = blockKeyFromPlainBlock(plain);
  const normalized = normalizePlainBlock(plain);
  const entries = new Map<BlockKey, BlockEntry>();
  if (entry !== null) entries.set(key, entry);
  return {
    note: {
      recordId: "person_ada",
      section: "Relationship",
      revision: surfaceRevision(),
      location: { label: "wiki/people/ada-mercer.md", href: null },
      context: {
        title: "Ada Mercer",
        headerFields: {},
        headings: [{ name: "Relationship", hasContent: true }],
      },
      blocks: [
        {
          key,
          plain: normalized,
          sealedText: normalized,
          appearance: { kind: "plain" },
          handle: nativeBlockHandle(),
          adapterKey: null,
        },
      ],
      findings: [],
      unmarkedBlocks: [],
    },
    entries,
    leftNote: [],
    pending: null,
  };
}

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
      buildFoldDraft({
        briefBlock: briefUpdated,
        kept2026Block: kept2026,
        volumeSummary:
          "1 Jan to 31 Dec 2025 · 4 approved chapters folded on 3 Apr 2026.",
      }),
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
    const foldDraft = writeDraftFile(
      buildFoldDraft({
        volumeSummary:
          "1 Jan to 31 Dec 2025 · 4 approved chapters folded on 3 Apr 2026.",
      }),
    );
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

  test("malformed volume provenance contributes zero folded keys and fails citation checks", async () => {
    const volumePlain = [
      "### 2025 · volume, 1 chapter · Malformed provenance",
      "",
      "1 Jan to 31 Dec 2025 · 1 approved chapter folded on 5 Apr 2026.",
      "",
      "- Observed: We hiked together in the rain.",
    ].join("\n");
    const volumeKey = blockKeyFromPlainBlock(volumePlain);
    const malformedFields =
      "foldedChapters 2025-07; claim evidence 1: chapter 2025-07; extraField bogus";
    const section = sectionReadWithSingleBlock(volumePlain, {
      seal: "stub-seal",
      fields: malformedFields,
      writtenAt: "2026-04-05T10:00:00Z",
      route: "chapter apply",
      version: 1,
    });
    const keys = recordChapterKeysForSection(
      parseRelationshipSection(section, "Relationship"),
    );
    expect(keys.volumeByFoldedKey.size).toBe(0);
    expect(keys.has("2025-07")).toBe(false);

    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki({
      noteText: chapterApplyPersonNote({
        summary: "Ada has been a close friend across our regular catch-ups.",
        relationship: "",
      }),
    });
    const cli = sydneyFoldCli(stateHome, "2026-04-05T10:00:00Z");
    const putVolume = await cli.inProcess(
      blockPutArgv(wiki, {
        key: volumeKey,
        plain: volumePlain,
        appearance: "approved",
        fields: malformedFields,
      }),
    );
    expect(putVolume.kind).toBe("envelope");
    const briefPlain = [
      "### The story so far",
      "",
      "- **Ask about:** Rain hike memories ([2025-07](#^v-2025)).",
    ].join("\n");
    const putBrief = await cli.inProcess(
      blockPutArgv(wiki, {
        key: blockKeyFromPlainBlock(briefPlain),
        plain: briefPlain,
        appearance: "command",
        fields: "claim evidence 1: chapter 2025-07",
      }),
    );
    expect(putBrief.kind).toBe("envelope");

    const familyRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(familyRun.kind).toBe("envelope");
    if (familyRun.kind === "envelope") {
      const findings = readFamilyCheckFindings(familyRun.envelope.result.data);
      expect(
        findings.some(
          (finding) => finding.kind === "read-model-unknown-chapter",
        ),
      ).toBe(true);
    }
  });

  test("markdown-only volume with malformed heading does not authorize 2025-07 citations", async () => {
    const malformedVolumePlain = [
      "### 2025 · volume, bad",
      "",
      "1 Jan to 31 Dec 2025 · 1 approved chapter folded on 5 Apr 2026.",
      "",
      "- Observed: We hiked together in the rain.",
    ].join("\n");
    const section = sectionReadWithSingleBlock(malformedVolumePlain, null);
    const keys = recordChapterKeysForSection(
      parseRelationshipSection(section, "Relationship"),
    );
    expect(keys.markdownOnlyVolumes.size).toBe(0);
    expect(keys.has("2025-07")).toBe(false);

    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki({
      noteText: chapterApplyPersonNote({
        summary: "Ada has been a close friend across our regular catch-ups.",
        relationship: malformedVolumePlain,
      }),
    });
    const cli = sydneyFoldCli(stateHome, "2026-04-05T10:00:00Z");
    const briefPlain = [
      "### The story so far",
      "",
      "- **Ask about:** Rain hike memories ([2025-07](#^v-2025)).",
    ].join("\n");
    const putBrief = await cli.inProcess(
      blockPutArgv(wiki, {
        key: blockKeyFromPlainBlock(briefPlain),
        plain: briefPlain,
        appearance: "command",
        fields: "claim evidence 1: chapter 2025-07",
      }),
    );
    expect(putBrief.kind).toBe("envelope");
    const familyRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(familyRun.kind).toBe("envelope");
    if (familyRun.kind === "envelope") {
      const findings = readFamilyCheckFindings(familyRun.envelope.result.data);
      expect(
        findings.some(
          (finding) => finding.kind === "read-model-unknown-chapter",
        ),
      ).toBe(true);
    }
  });

  test("volume shape check fails closed on unknown claim evidence and claim evidence none when claims are listed", async () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki({
      noteText: chapterApplyPersonNote({
        summary: "Ada has been a close friend across our regular catch-ups.",
        relationship: "",
      }),
    });
    const cli = sydneyFoldCli(stateHome, "2026-04-05T10:00:00Z");
    const volumePlain = [
      "### 2025 · volume, 1 chapter · Evidence shape check",
      "",
      "1 Jan to 31 Dec 2025 · 1 approved chapter folded on 5 Apr 2026.",
      "",
      "- Observed: We hiked together in the rain.",
    ].join("\n");
    for (const badFields of [
      "foldedChapters 2025-07; claim evidence 1: nonsense",
      "foldedChapters 2025-07; claim evidence none",
    ]) {
      const put = await cli.inProcess(
        blockPutArgv(wiki, {
          key: blockKeyFromPlainBlock(volumePlain),
          plain: volumePlain,
          appearance: "approved",
          fields: badFields,
        }),
      );
      expect(put.kind).toBe("envelope");
      const familyRun = await cli.inProcess([
        "family",
        "check",
        "--wiki",
        wiki,
      ]);
      expect(familyRun.kind).toBe("envelope");
      if (familyRun.kind === "envelope") {
        const findings = readFamilyCheckFindings(
          familyRun.envelope.result.data,
        );
        expect(
          findings.some(
            (finding) => finding.kind === "shape-provenance-malformed",
          ),
        ).toBe(true);
      }
    }
  });
});

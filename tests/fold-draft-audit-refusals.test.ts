import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  chapterApplyPersonNote,
  createChapterApplyWiki,
  pushAprilChatBatch,
  runChapterApplyInProcess,
} from "./support/chapter-apply.ts";
import { readRecordsArray } from "./support/chapter-plan.ts";
import { writeDraftFile } from "./support/draft-audit.ts";
import {
  approved2025Q3Fields,
  approved2025Q3Plain,
  foldRefusalCli,
  seedRecordedChapter,
} from "./support/fold-volume.ts";
import { newStateHome, storedIn } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { chapterFields } from "./support/relationship-recorded.ts";

async function auditKindsFor(input: {
  readonly cli: ReturnType<typeof foldRefusalCli>;
  readonly wiki: string;
  readonly draftText: string;
}): Promise<readonly string[]> {
  const draftPath = writeDraftFile(input.draftText);
  const run = await input.cli.inProcess([
    "chapter",
    "plan",
    "--wiki",
    input.wiki,
    "--record",
    "person_ada",
    "--draft",
    draftPath,
  ]);
  expect(run.kind).toBe("envelope");
  if (run.kind !== "envelope") return [];
  expect(run.exitCode, run.envelope.message).toBe(0);
  const data = readObject(run.envelope.result.data, "plan.data", (r) => r);
  const findings = readRecordsArray(
    readObject(data["draft"], "plan.draft", (r) => r)["findings"],
    "plan.draft.findings",
  );
  return findings.map((entry) => String(entry["kind"]));
}

describe("spec K ticket 3 AC 3: fold audit refusals", () => {
  test("refuses folding a current-year chapter with fold-too-recent", async () => {
    const stateHome = newStateHome();
    const { wiki, cli } = await seedRecordedChapter({
      stateHome,
      chapterPlain: [
        "### 2026-01 Q1 Jan to Mar · New year walks",
        "",
        "1 Jan to 31 Mar 2026 · 4 texts · no gaps · approved by Owner",
        "",
        "- Observed: We walked along the bay.",
      ].join("\n"),
      chapterFieldsText: chapterFields({
        window: "2026-01-01 to 2026-03-31 Australia/Sydney",
        counted: "4 texts",
        writtenEpisodes: "2",
        claimEvidence: "1: chat:1",
        approved: "2026-04-02 by Owner",
      }),
    });
    const kinds = await auditKindsFor({
      cli,
      wiki,
      draftText: [
        "## Relationship",
        "",
        "### 2026 · volume, 1 chapter · Early fold attempt",
        "",
        "1 Jan to 31 Dec 2026 · 1 approved chapter folded on 5 Apr 2026.",
        "",
        "- Observed: We walked along the bay.",
        "provenance: foldedChapters 2026-01; claim evidence 1: chapter 2026-01",
      ].join("\n"),
    });
    expect(kinds).toContain("fold-too-recent");
  });

  test("refuses folding a hand-kept chapter with fold-not-approved", async () => {
    const stateHome = newStateHome();
    const handKept = [
      "### 2025-01 Q1 Jan to Mar · Hand-kept winter",
      "",
      "1 Jan to 31 Mar 2025 · 2 texts · no gaps · approved by Owner",
      "",
      "- Observed: We met for coffee.",
    ].join("\n");
    const { wiki, cli } = await seedRecordedChapter({
      stateHome,
      chapterPlain: approved2025Q3Plain,
      chapterFieldsText: approved2025Q3Fields,
      handKeptBody: handKept,
    });
    const kinds = await auditKindsFor({
      cli,
      wiki,
      draftText: [
        "## Relationship",
        "",
        "### 2025 · volume, 2 chapters · Folding hand-kept chapter",
        "",
        "1 Jan to 31 Dec 2025 · 2 approved chapters folded on 5 Apr 2026.",
        "",
        "- Observed: We met for coffee and hiked in the rain.",
        "provenance: foldedChapters 2025-01, 2025-07; claim evidence 1: chapter 2025-01, chapter 2025-07",
      ].join("\n"),
    });
    expect(kinds).toContain("fold-not-approved");
  });

  test("refuses folding a chapter whose claims lose an unbacked fact with fold-loses-fact", async () => {
    const stateHome = newStateHome();
    const { wiki, cli } = await seedRecordedChapter({
      stateHome,
      chapterPlain: [
        "### 2025-07 Q3 Jul to Sep · Piper joins the hike",
        "",
        "1 Jul to 30 Sep 2025 · 4 texts · no gaps · approved by Owner",
        "",
        "- Observed: We walked with Piper along the ridge.",
      ].join("\n"),
      chapterFieldsText: approved2025Q3Fields,
    });
    const kinds = await auditKindsFor({
      cli,
      wiki,
      draftText: [
        "## Relationship",
        "",
        "### 2025 · volume, 1 chapter · Folding without fact table",
        "",
        "1 Jan to 31 Dec 2025 · 1 approved chapter folded on 5 Apr 2026.",
        "",
        "- Observed: We walked along the ridge.",
        "provenance: foldedChapters 2025-07; claim evidence 1: chapter 2025-07",
      ].join("\n"),
    });
    expect(kinds).toContain("fold-loses-fact");
  });

  test("refuses removing an earlier chapter unlisted in any volume with earlier-chapter-missing", async () => {
    const stateHome = newStateHome();
    const { wiki, cli } = await seedRecordedChapter({
      stateHome,
      chapterPlain: approved2025Q3Plain,
      chapterFieldsText: approved2025Q3Fields,
    });
    const kinds = await auditKindsFor({
      cli,
      wiki,
      draftText: [
        "## Relationship",
        "",
        "### Standing facts",
        "",
        "| Fact | Value | Since | As of |",
        "| --- | --- | --- | --- |",
        "| Meeting spot | Sunday coffee at the bay | 2025-07-10 | 2025-07-12 |",
        "provenance: row 1: group=preferences; known-by=said; evidence=chat:1",
      ].join("\n"),
    });
    expect(kinds).toContain("earlier-chapter-missing");
  });

  test("refuses a later draft that drops an already-folded key with fold-key-dropped", async () => {
    const stateHome = newStateHome();
    const { wiki, cli } = await seedRecordedChapter({
      stateHome,
      chapterPlain: approved2025Q3Plain,
      chapterFieldsText: approved2025Q3Fields,
    });
    const initialFoldDraft = writeDraftFile(
      [
        "## Relationship",
        "",
        "### 2025 · volume, 1 chapter · Steady year",
        "",
        "1 Jan to 31 Dec 2025 · 1 approved chapter folded on 5 Apr 2026.",
        "",
        "- Observed: We hiked in the rain and shared soup.",
        "provenance: foldedChapters 2025-07; claim evidence 1: chapter 2025-07",
      ].join("\n"),
    );
    const applied = await runChapterApplyInProcess(cli, wiki, initialFoldDraft);
    expect(applied.exitCode, applied.envelope.message).toBe(0);

    const kinds = await auditKindsFor({
      cli,
      wiki,
      draftText: [
        "## Relationship",
        "",
        "### 2025 · volume, 1 chapter · Dropped key",
        "",
        "1 Jan to 31 Dec 2025 · 1 approved chapter folded on 5 Apr 2026.",
        "",
        "- Observed: We hiked in the rain.",
        "provenance: foldedChapters 2025-04; claim evidence 1: chapter 2025-04",
      ].join("\n"),
    });
    expect(kinds).toContain("fold-key-dropped");
    expect(kinds).toContain("fold-not-due");
  });

  test("refuses a volume whose title chapter count disagrees with foldedChapters with fold-title-differs", async () => {
    const stateHome = newStateHome();
    const { wiki, cli } = await seedRecordedChapter({
      stateHome,
      chapterPlain: approved2025Q3Plain,
      chapterFieldsText: approved2025Q3Fields,
    });
    const kinds = await auditKindsFor({
      cli,
      wiki,
      draftText: [
        "## Relationship",
        "",
        "### 2025 · volume, 3 chapters · Wrong chapter count",
        "",
        "1 Jan to 31 Dec 2025 · 1 approved chapter folded on 5 Apr 2026.",
        "",
        "- Observed: We hiked together in the rain.",
        "provenance: foldedChapters 2025-07; claim evidence 1: chapter 2025-07",
      ].join("\n"),
    });
    expect(kinds).toContain("fold-title-differs");
  });

  test("refuses listing a chapter in foldedChapters while the chapter remains in the note with fold-not-due", async () => {
    const stateHome = newStateHome();
    const { wiki, cli } = await seedRecordedChapter({
      stateHome,
      chapterPlain: approved2025Q3Plain,
      chapterFieldsText: approved2025Q3Fields,
    });
    const kinds = await auditKindsFor({
      cli,
      wiki,
      draftText: [
        "## Relationship",
        "",
        approved2025Q3Plain,
        "",
        "### 2025 · volume, 1 chapter · Kept in note and listed as folded",
        "",
        "1 Jan to 31 Dec 2025 · 1 approved chapter folded on 5 Apr 2026.",
        "",
        "- Observed: We hiked together in the rain and shared soup.",
        "provenance: foldedChapters 2025-07; claim evidence 1: chapter 2025-07",
      ].join("\n"),
    });
    expect(kinds).toContain("fold-not-due");
  });

  test("refuses a new volume draft missing its provenance line on chapter plan and chapter apply", async () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki({
      noteText: chapterApplyPersonNote({
        summary: "Ada has been a close friend across our regular catch-ups.",
        relationship: "",
      }),
    });
    const cli = foldRefusalCli(stateHome);
    await pushAprilChatBatch(cli, wiki);

    const draftText = [
      "## Relationship",
      "",
      "### 2025 · volume, 1 chapter · Missing provenance",
      "",
      "1 Jan to 31 Dec 2025 · 1 approved chapter folded on 5 Apr 2026.",
      "",
      "- Observed: We hiked together in the rain and shared soup.",
    ].join("\n");
    const kinds = await auditKindsFor({ cli, wiki, draftText });
    expect(kinds).toContain("provenance-missing");

    const notePath = join(wiki, "wiki/people/ada-mercer.md");
    const noteBytesBefore = readFileSync(notePath);
    const blockEntriesBefore = storedIn(stateHome).blockEntries;
    const draftPath = writeDraftFile(draftText);
    const applied = await runChapterApplyInProcess(cli, wiki, draftPath);
    expect(applied.exitCode, applied.envelope.message).toBe(3);
    expect(applied.envelope.result.causeCode).toBe("DOMAIN_WIKI_WRITE_REFUSED");
    expect(applied.envelope.result.transactionState).toBe("unchanged");
    expect(applied.envelope.message).toContain("provenance-missing");
    expect(applied.envelope.message).toContain("Repair:");
    expect(readFileSync(notePath)).toEqual(noteBytesBefore);
    expect(storedIn(stateHome).blockEntries).toEqual(blockEntriesBefore);
  });

  test("refuses Inferred volume health claim while permitting Owner's word claim", async () => {
    const stateHome = newStateHome();
    const { wiki } = await seedRecordedChapter({
      stateHome,
      chapterPlain: approved2025Q3Plain,
      chapterFieldsText: approved2025Q3Fields,
    });
    const cli = foldRefusalCli(stateHome, "2026-04-05T10:00:00Z", [
      "depression",
    ]);
    const volumeBase = [
      "## Relationship",
      "",
      "### 2025 · volume, 1 chapter · Health word check",
      "",
      "1 Jan to 31 Dec 2025 · 1 approved chapter folded on 5 Apr 2026.",
      "",
    ];
    const inferredKinds = await auditKindsFor({
      cli,
      wiki,
      draftText: [
        ...volumeBase,
        "- Inferred: I think depression explains our distance.",
        "provenance: foldedChapters 2025-07; claim evidence 1: chapter 2025-07",
      ].join("\n"),
    });
    expect(inferredKinds).toContain("inferred-health");

    const ownerKinds = await auditKindsFor({
      cli,
      wiki,
      draftText: [
        ...volumeBase,
        "- Owner's word: Ada shared that depression shaped the winter.",
        "provenance: foldedChapters 2025-07; claim evidence 1: chapter 2025-07",
      ].join("\n"),
    });
    expect(ownerKinds).not.toContain("inferred-health");
  });

  test("refuses unknown volume claim evidence and claim evidence none when claims are listed", async () => {
    const stateHome = newStateHome();
    const { wiki, cli } = await seedRecordedChapter({
      stateHome,
      chapterPlain: approved2025Q3Plain,
      chapterFieldsText: approved2025Q3Fields,
    });
    const base = [
      "## Relationship",
      "",
      "### 2025 · volume, 1 chapter · Bad evidence",
      "",
      "1 Jan to 31 Dec 2025 · 1 approved chapter folded on 5 Apr 2026.",
      "",
      "- Observed: We hiked together in the rain and shared soup.",
    ];
    const unknownKinds = await auditKindsFor({
      cli,
      wiki,
      draftText: [
        ...base,
        "provenance: foldedChapters 2025-07; claim evidence 1: nonsense",
      ].join("\n"),
    });
    expect(unknownKinds).toContain("provenance-malformed");

    const noneKinds = await auditKindsFor({
      cli,
      wiki,
      draftText: [
        ...base,
        "provenance: foldedChapters 2025-07; claim evidence none",
      ].join("\n"),
    });
    expect(noneKinds).toContain("provenance-malformed");
  });

  test("refuses folding 2025-04 when a hand-kept 2025-04 chapter remains in the note", async () => {
    const stateHome = newStateHome();
    const handKept202504 = [
      "### 2025-04 Apr · Hand-kept spring",
      "",
      "1 Apr to 30 Apr 2025 · 2 texts · no gaps · approved by Owner",
      "",
      "- Observed: We met for tea.",
    ].join("\n");
    const approved202504 = [
      "### 2025-04 Q2 Apr to Jun · Approved spring",
      "",
      "1 Apr to 30 Jun 2025 · 4 texts · no gaps · approved by Owner",
      "",
      "- Observed: We walked along the ridge.",
    ].join("\n");
    const { wiki, cli } = await seedRecordedChapter({
      stateHome,
      chapterPlain: approved202504,
      chapterFieldsText: chapterFields({
        window: "2025-04-01 to 2025-06-30 Australia/Sydney",
        counted: "4 texts",
        writtenEpisodes: "2",
        claimEvidence: "1: chat:1",
        approved: "2025-07-02 by Owner",
      }),
      handKeptBody: handKept202504,
    });
    const kinds = await auditKindsFor({
      cli,
      wiki,
      draftText: [
        "## Relationship",
        "",
        handKept202504,
        "",
        "### 2025 · volume, 1 chapter · Folding duplicate key",
        "",
        "1 Jan to 31 Dec 2025 · 1 approved chapter folded on 5 Apr 2026.",
        "",
        "- Observed: We walked along the ridge.",
        "provenance: foldedChapters 2025-04; claim evidence 1: chapter 2025-04",
      ].join("\n"),
    });
    expect(kinds).toContain("fold-not-due");
  });

  test("excludes faulted chapter provenance from foldDue and refuses folding it", async () => {
    const stateHome = newStateHome();
    const { wiki, cli } = await seedRecordedChapter({
      stateHome,
      chapterPlain: approved2025Q3Plain,
      chapterFieldsText: `${approved2025Q3Fields}; extraField bogus`,
    });
    const planRun = await cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
    ]);
    expect(planRun.kind).toBe("envelope");
    if (planRun.kind === "envelope") {
      const data = readObject(
        planRun.envelope.result.data,
        "plan.data",
        (r) => r,
      );
      expect(data["foldDue"]).toEqual([]);
    }
    const kinds = await auditKindsFor({
      cli,
      wiki,
      draftText: [
        "## Relationship",
        "",
        "### 2025 · volume, 1 chapter · Faulted chapter fold",
        "",
        "1 Jan to 31 Dec 2025 · 1 approved chapter folded on 5 Apr 2026.",
        "",
        "- Observed: We hiked together in the rain and shared soup.",
        "provenance: foldedChapters 2025-07; claim evidence 1: chapter 2025-07",
      ].join("\n"),
    });
    expect(kinds).toContain("fold-not-approved");
  });

  test("refuses a new volume whose summary line disagrees with summaryStem with fold-title-differs", async () => {
    const stateHome = newStateHome();
    const { wiki, cli } = await seedRecordedChapter({
      stateHome,
      chapterPlain: approved2025Q3Plain,
      chapterFieldsText: approved2025Q3Fields,
    });
    const kinds = await auditKindsFor({
      cli,
      wiki,
      draftText: [
        "## Relationship",
        "",
        "### 2025 · volume, 1 chapter · Wrong summary stem",
        "",
        "1 Jan to 31 Dec 2024 · 99 approved chapters folded on 1 Jan 2024.",
        "",
        "- Observed: We hiked together in the rain and shared soup.",
        "provenance: foldedChapters 2025-07; claim evidence 1: chapter 2025-07",
      ].join("\n"),
    });
    expect(kinds).toContain("fold-title-differs");
  });
});

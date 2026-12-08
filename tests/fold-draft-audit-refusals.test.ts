import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { blockKeyFromPlainBlock } from "../src/note-surface/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  chapterApplyPersonNote,
  createChapterApplyWiki,
  pushAprilChatBatch,
  runChapterApplyInProcess,
} from "./support/chapter-apply.ts";
import { readRecordsArray } from "./support/chapter-plan.ts";
import { writeDraftFile } from "./support/draft-audit.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import {
  blockPutArgv,
  chapterFields,
} from "./support/relationship-recorded.ts";

function makeFoldCli(stateHome: string, clockIso = "2026-04-05T10:00:00Z") {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    calendar: { timeZone: "Australia/Sydney", clock: () => new Date(clockIso) },
    relationship: {
      sectionHeading: "Relationship",
      writtenSources: ["chat", "mail"],
      reflectionSource: "reflection",
      chapterLength: "quarterly",
      labelWords: ["flaky"],
      toneWords: ["warm"],
      healthWords: ["allergy"],
      emptyHeadings: ["Notes"],
    },
  });
}

async function auditKindsFor(input: {
  readonly cli: ReturnType<typeof makeFoldCli>;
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

async function seedRecordedChapter(input: {
  readonly stateHome: string;
  readonly chapterPlain: string;
  readonly chapterFieldsText: string;
  readonly handKeptBody?: string;
}): Promise<{
  readonly wiki: string;
  readonly cli: ReturnType<typeof makeFoldCli>;
}> {
  const wiki = createChapterApplyWiki({
    noteText: chapterApplyPersonNote({
      summary: "Ada has been a close friend across our regular catch-ups.",
      relationship: input.handKeptBody ?? "",
    }),
  });
  const cli = makeFoldCli(input.stateHome);
  await pushAprilChatBatch(cli, wiki);
  const put = await cli.inProcess(
    blockPutArgv(wiki, {
      key: blockKeyFromPlainBlock(input.chapterPlain),
      plain: input.chapterPlain,
      appearance: "approved",
      fields: input.chapterFieldsText,
    }),
  );
  expect(put.kind).toBe("envelope");
  if (put.kind === "envelope") {
    expect(put.exitCode, put.envelope.message).toBe(0);
  }
  return { wiki, cli };
}

const approved2025Q3Plain = [
  "### 2025-07 Q3 Jul to Sep · Rain on the ridge",
  "",
  "1 Jul to 30 Sep 2025 · 4 texts · no gaps · approved by Owner",
  "",
  "- Observed: We hiked together in the rain and shared soup.",
].join("\n");

const approved2025Q3Fields = chapterFields({
  window: "2025-07-01 to 2025-09-30 Australia/Sydney",
  counted: "4 texts",
  writtenEpisodes: "2",
  claimEvidence: "1: chat:1",
  approved: "2025-10-02 by Owner",
});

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
        "### The story so far",
        "",
        "- **Next:** Coffee on Sunday.",
        "provenance: claim evidence 1: chat:1",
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
    const cli = makeFoldCli(stateHome);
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

    const draftPath = writeDraftFile(draftText);
    const applied = await runChapterApplyInProcess(cli, wiki, draftPath);
    expect(applied.exitCode).not.toBe(0);
    const noteAfter = readFileSync(
      join(wiki, "wiki/people/ada-mercer.md"),
      "utf8",
    );
    expect(noteAfter).not.toContain("2025 · volume, 1 chapter");
  });
});

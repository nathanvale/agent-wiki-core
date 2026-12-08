import { expect } from "bun:test";
import { join } from "node:path";
import { blockKeyFromPlainBlock } from "../../src/note-surface/rules.ts";
import { fixtureWiki } from "../fixtures/consumer.ts";
import {
  chapterApplyPersonNote,
  createChapterApplyWiki,
  pushAprilChatBatch,
} from "./chapter-apply.ts";
import {
  approvedChapterPlainWith,
  blockPutArgv,
  chapterFields,
} from "./relationship-recorded.ts";

export const sydneyNewYearClock = "2025-12-31T13:30:00Z";

export function sydneyFoldCli(
  stateHome: string,
  clockIso = sydneyNewYearClock,
) {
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

async function putBlockAndExpectOk(
  cli: ReturnType<typeof sydneyFoldCli>,
  wiki: string,
  block: {
    readonly appearance: "approved" | "command";
    readonly plain: string;
    readonly fields: string;
  },
): Promise<void> {
  const put = await cli.inProcess(
    blockPutArgv(wiki, {
      key: blockKeyFromPlainBlock(block.plain),
      plain: block.plain,
      appearance: block.appearance,
      fields: block.fields,
    }),
  );
  expect(put.kind).toBe("envelope");
  if (put.kind === "envelope") {
    expect(put.exitCode, put.envelope.message).toBe(0);
  }
}

function quarterChapter(input: {
  readonly key: string;
  readonly quarterLabel: string;
  readonly moment: string;
  readonly firstDate: string;
  readonly lastDate: string;
  readonly friendlySpan: string;
  readonly approvedDate: string;
  readonly claim: string;
}): { readonly plain: string; readonly fields: string } {
  const plain = [
    `### ${input.key} ${input.quarterLabel} · ${input.moment}`,
    `${input.friendlySpan} · 4 texts · no gaps · approved by Owner`,
    "",
    `- Observed: ${input.claim}`,
  ].join("\n");
  const fields = chapterFields({
    window: `${input.firstDate} to ${input.lastDate} Australia/Sydney`,
    counted: "4 texts",
    writtenEpisodes: "2",
    claimEvidence: "1: chat:1",
    approved: `${input.approvedDate} by Owner`,
  });
  return { plain, fields };
}

export async function seedFourChaptersOf2025(input: {
  readonly stateHome: string;
  readonly includeHandKept2024?: boolean;
  readonly include2026Chapter?: boolean;
  readonly briefLine?: string;
  readonly briefClaimEvidence?: string;
  readonly patternChapter2026?: boolean;
}): Promise<{
  readonly wiki: string;
  readonly notePath: string;
  readonly cli: ReturnType<typeof sydneyFoldCli>;
  readonly chapters2025PlainByKey: Readonly<Record<string, string>>;
  readonly chapter2026Plain: string | null;
}> {
  const handKept2024 =
    input.includeHandKept2024 === true
      ? [
          "### 2024-10 Q4 Oct to Dec · Hand-kept autumn",
          "",
          "1 Oct to 31 Dec 2024 · 2 texts · no gaps · approved by Owner",
          "",
          "- Observed: We had coffee together.",
        ].join("\n")
      : "";
  const wiki = createChapterApplyWiki({
    noteText: chapterApplyPersonNote({
      summary: "Ada has been a close friend across our regular catch-ups.",
      ...(handKept2024 === "" ? {} : { relationship: handKept2024 }),
    }),
  });
  const cli = sydneyFoldCli(input.stateHome);
  await pushAprilChatBatch(cli, wiki);

  const q1 = quarterChapter({
    key: "2025-01",
    quarterLabel: "Q1 Jan to Mar",
    moment: "Quiet winter starts",
    firstDate: "2025-01-01",
    lastDate: "2025-03-31",
    friendlySpan: "1 Jan to 31 Mar 2025",
    approvedDate: "2025-04-02",
    claim: "We met for coffee along the creek.",
  });
  const q2 = quarterChapter({
    key: "2025-04",
    quarterLabel: "Q2 Apr to Jun",
    moment: "Steady spring walks",
    firstDate: "2025-04-01",
    lastDate: "2025-06-30",
    friendlySpan: "1 Apr to 30 Jun 2025",
    approvedDate: "2025-07-02",
    claim: "We walked along the ridge together.",
  });
  const q3 = quarterChapter({
    key: "2025-07",
    quarterLabel: "Q3 Jul to Sep",
    moment: "Rain on the ridge",
    firstDate: "2025-07-01",
    lastDate: "2025-09-30",
    friendlySpan: "1 Jul to 30 Sep 2025",
    approvedDate: "2025-10-02",
    claim: "We hiked together in the rain and shared soup.",
  });
  const q4 = quarterChapter({
    key: "2025-10",
    quarterLabel: "Q4 Oct to Dec",
    moment: "Year-end coffee",
    firstDate: "2025-10-01",
    lastDate: "2025-12-31",
    friendlySpan: "1 Oct to 31 Dec 2025",
    approvedDate: "2025-12-31",
    claim: "We wrapped up the season with coffee.",
  });

  const blocks: {
    readonly appearance: "approved" | "command";
    readonly plain: string;
    readonly fields: string;
  }[] = [];

  if (input.briefLine !== undefined) {
    blocks.push({
      appearance: "command",
      plain: ["### The story so far", "", input.briefLine].join("\n"),
      fields: `claim evidence ${input.briefClaimEvidence ?? "1: chapter 2025-07"}`,
    });
  }
  let chapter2026Plain: string | null = null;
  if (input.include2026Chapter === true) {
    const plain2026 =
      input.patternChapter2026 === true
        ? [
            "### 2026-01 Q1 Jan to Mar · New year walks",
            "",
            "1 Jan to 31 Mar 2026 · 4 texts · no gaps · approved by Owner",
            "",
            "- Observed: We walked along the bay.",
            "- Pattern: We keep returning to quiet walks; Owner confirmed 2026-04-02",
          ].join("\n")
        : approvedChapterPlainWith(
            "2026-01 Q1 Jan to Mar · New year walks",
            "1 Jan to 31 Mar 2026 · 4 texts · no gaps · approved by Owner",
          );
    chapter2026Plain = plain2026;
    const fields2026 = chapterFields({
      window: "2026-01-01 to 2026-03-31 Australia/Sydney",
      counted: "4 texts",
      writtenEpisodes: "2",
      claimEvidence:
        input.patternChapter2026 === true
          ? "1: chat:1 | 2: chapter 2025-07, chapter 2026-01"
          : "1: chat:1",
      approved: "2026-04-02 by Owner",
    });
    blocks.push({
      appearance: "approved",
      plain: plain2026,
      fields: fields2026,
    });
  }

  blocks.push(
    { appearance: "approved", plain: q4.plain, fields: q4.fields },
    { appearance: "approved", plain: q3.plain, fields: q3.fields },
    { appearance: "approved", plain: q2.plain, fields: q2.fields },
    { appearance: "approved", plain: q1.plain, fields: q1.fields },
  );

  for (const block of blocks) {
    await putBlockAndExpectOk(cli, wiki, block);
  }
  return {
    wiki,
    notePath: join(wiki, "wiki/people/ada-mercer.md"),
    cli,
    chapters2025PlainByKey: {
      "2025-01": q1.plain,
      "2025-04": q2.plain,
      "2025-07": q3.plain,
      "2025-10": q4.plain,
    },
    chapter2026Plain,
  };
}

export function buildFoldDraft(input: {
  readonly briefBlock?: string;
  readonly kept2026Block?: string;
  readonly volumeHeading?: string;
  readonly volumeSummary?: string;
  readonly volumeProvenance?: string;
}): string {
  const parts = [
    "## Relationship",
    "",
    ...(input.briefBlock === undefined ? [] : [input.briefBlock, ""]),
    ...(input.kept2026Block === undefined ? [] : [input.kept2026Block, ""]),
    `### ${input.volumeHeading ?? "2025 · volume, 4 chapters · The move to Brampton Bay"}`,
    "",
    input.volumeSummary ??
      "1 Jan to 31 Dec 2025 · 4 approved chapters folded on 1 Jan 2026.",
    "",
    "- Observed: We kept steady quarterly coffee catch-ups and ridge walks.",
    "- Pattern: Across all four chapters we stayed in regular contact.",
    `provenance: ${input.volumeProvenance ?? "foldedChapters 2025-01, 2025-04, 2025-07, 2025-10; claim evidence 1: chapter 2025-01, chapter 2025-07 | 2: chapter 2025-04, chapter 2025-10"}`,
  ];
  return parts.join("\n");
}

export function foldRefusalCli(
  stateHome: string,
  clockIso = "2026-04-05T10:00:00Z",
  healthWords: readonly string[] = ["allergy"],
) {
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
      healthWords,
      emptyHeadings: ["Notes"],
    },
  });
}

export const approved2025Q3Plain = [
  "### 2025-07 Q3 Jul to Sep · Rain on the ridge",
  "",
  "1 Jul to 30 Sep 2025 · 4 texts · no gaps · approved by Owner",
  "",
  "- Observed: We hiked together in the rain and shared soup.",
].join("\n");

export const approved2025Q3Fields = chapterFields({
  window: "2025-07-01 to 2025-09-30 Australia/Sydney",
  counted: "4 texts",
  writtenEpisodes: "2",
  claimEvidence: "1: chat:1",
  approved: "2025-10-02 by Owner",
});

export async function seedRecordedChapter(input: {
  readonly stateHome: string;
  readonly chapterPlain: string;
  readonly chapterFieldsText: string;
  readonly handKeptBody?: string;
}): Promise<{
  readonly wiki: string;
  readonly cli: ReturnType<typeof foldRefusalCli>;
}> {
  const wiki = createChapterApplyWiki({
    noteText: chapterApplyPersonNote({
      summary: "Ada has been a close friend across our regular catch-ups.",
      relationship: input.handKeptBody ?? "",
    }),
  });
  const cli = foldRefusalCli(input.stateHome);
  await pushAprilChatBatch(cli, wiki);
  await putBlockAndExpectOk(cli, wiki, {
    plain: input.chapterPlain,
    appearance: "approved",
    fields: input.chapterFieldsText,
  });
  return { wiki, cli };
}

import { expect } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "../fixtures/consumer.ts";
import { familyWikiFixture } from "./family-wiki.ts";
import { firstStoreId, newStateHome } from "./ingestion-wiki.ts";
import {
  defaultCombinedRelationshipSettings,
  relationshipPersonNote,
  relationshipPersonTable,
} from "./relationship.ts";
import { readFamilyCheckFindings } from "./seal-check.ts";

export const validEvidenceBasis = `v1:sha256:${"a".repeat(64)}`;

export const approvedChapterPlain = [
  "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
  "",
  "1 Jul to 30 Sep 2026 · 612 texts, 140 emails, 26 voice notes · no gaps · approved by Ada",
  "",
  "- Observed: We met twice for coffee after the August mix-up.",
  "- Inferred: Short voice calls cleared up a schedule clash.",
  "- Pattern: We repair quickly after a direct call; Owner confirmed 2026-10-03",
].join("\n");

export const singleClaimApprovedChapterPlain = [
  "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
  "",
  "1 Jul to 30 Sep 2026 · 12 texts · no gaps · approved by Ada",
  "",
  "- Observed: We met twice for coffee after the August mix-up.",
].join("\n");

export const noClaimApprovedChapterPlain = [
  "### 2026-07 Q3 Jul to Sep · A quiet summer",
  "",
  "1 Jul to 30 Sep 2026 · no messages · no gaps · approved by Ada",
].join("\n");

export const draftChapterPlain = [
  "### 2026-10 Q4 Oct to Dec · draft, closes 1 Jan",
  "",
  "1 Oct to 20 Nov 2026 so far · 42 texts, 10 emails · no gaps · not yet approved",
  "Suggested moment: Planning the winter seed swap",
  "Recalled ideas from Hold Me Tight: Name the cycle / Stay reachable / Repair early",
  "",
  "- Observed: We checked in twice about the winter roster.",
].join("\n");

export const briefPlain = [
  "### The story so far",
  "",
  "- **Next:** Walk at the park on Saturday morning. ([2026-07](#^c-2026-07))",
].join("\n");

export function approvedChapterPlainWith(
  heading: string,
  summaryLine: string,
): string {
  return [
    `### ${heading}`,
    "",
    summaryLine,
    "",
    "- Observed: We met twice for coffee after the August mix-up.",
  ].join("\n");
}

export function draftChapterPlainWith(
  heading: string,
  summaryLine: string,
): string {
  return [
    `### ${heading}`,
    "",
    summaryLine,
    "Suggested moment: Planning the winter seed swap",
    "Recalled ideas from Hold Me Tight: Name the cycle / Stay reachable / Repair early",
    "",
    "- Observed: We checked in twice about the winter roster.",
  ].join("\n");
}

export function chapterFields(
  overrides: {
    readonly window?: string;
    readonly skipped?: string;
    readonly counted?: string;
    readonly writtenEpisodes?: string;
    readonly otherEpisodes?: string;
    readonly reflections?: string;
    readonly coverageGaps?: string;
    readonly readThrough?: string;
    readonly evidenceBasis?: string;
    readonly claimEvidence?: string;
    readonly recalledIdeas?: string;
    readonly approved?: string | null;
  } = {},
): string {
  const parts = [
    `window ${overrides.window ?? "2026-07-01 to 2026-09-30 Europe/Lisbon"}`,
    ...(overrides.skipped === undefined
      ? []
      : [`skipped ${overrides.skipped}`]),
    `counted ${overrides.counted ?? "612 texts, 140 emails, 26 voice notes"}`,
    `written episodes ${overrides.writtenEpisodes ?? "14"}`,
    `other episodes ${overrides.otherEpisodes ?? "2"}`,
    `reflections ${overrides.reflections ?? "3"}`,
    `coverage gaps ${overrides.coverageGaps ?? "none"}`,
    `read-through ${overrides.readThrough ?? "901"}`,
    `evidence basis ${overrides.evidenceBasis ?? validEvidenceBasis}`,
    `claim evidence ${overrides.claimEvidence ?? "1: chat:t62-0924"}`,
  ];
  if (overrides.recalledIdeas !== undefined) {
    parts.push(`recalled ideas ${overrides.recalledIdeas}`);
  }
  if (overrides.approved !== null) {
    parts.push(`approved ${overrides.approved ?? "2026-10-03 by Ada"}`);
  }
  return parts.join("; ");
}

export type RecordedBlockSpec = {
  readonly key: string;
  readonly plain: string;
  readonly appearance: "approved" | "draft" | "generated" | "command";
  readonly fields?: string;
  readonly omit?: readonly string[];
};

export function recordedRelationshipWiki(
  options: { readonly relationship?: string; readonly myNotes?: string } = {},
): string {
  const wiki = familyWikiFixture({
    table: relationshipPersonTable,
    notes: {
      "wiki/people/ada-mercer.md": relationshipPersonNote({
        recordId: "person_ada",
        ...(options.relationship === undefined
          ? {}
          : { relationship: options.relationship }),
        ...(options.myNotes === undefined ? {} : { myNotes: options.myNotes }),
      }),
    },
  });
  writeFileSync(
    join(wiki, "item-store-id.json"),
    JSON.stringify({ version: 1, storeId: firstStoreId }),
  );
  return wiki;
}

export function blockPutArgv(
  wiki: string,
  block: RecordedBlockSpec,
): readonly string[] {
  const argv = [
    "fixture-block",
    "put",
    "--wiki",
    wiki,
    "--record",
    "person_ada",
    "--section",
    "Relationship",
    "--key",
    block.key,
    "--plain",
    block.plain,
    "--appearance",
    block.appearance,
    "--written-on",
    "2026-10-03T08:00:00Z",
  ];
  if (block.fields !== undefined) {
    argv.push("--fields", block.fields);
  }
  for (const omitted of block.omit ?? []) {
    argv.push("--omit", omitted);
  }
  return argv;
}

export async function writeRecordedBlocks(
  blocks: readonly RecordedBlockSpec[],
) {
  const wiki = recordedRelationshipWiki({ relationship: "" });
  const stateHome = newStateHome();
  const writer = fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: defaultCombinedRelationshipSettings,
  });

  for (const block of blocks) {
    const put = await writer.inProcess(blockPutArgv(wiki, block));
    expect(put.kind).toBe("envelope");
    if (put.kind !== "envelope") {
      throw new Error("Expected envelope from fixture-block put.");
    }
    expect(put.exitCode, put.envelope.message).toBe(0);
  }
  return { wiki, stateHome, writer };
}

export async function checkRecordedBlocksWithWiki(
  blocks: readonly RecordedBlockSpec[],
) {
  const { wiki, writer } = await writeRecordedBlocks(blocks);

  const check = await writer.inProcess(["family", "check", "--wiki", wiki]);
  expect(check.kind).toBe("envelope");
  if (check.kind !== "envelope") {
    throw new Error("Expected envelope from family check.");
  }
  expect(check.exitCode, check.envelope.message).toBe(0);
  const findings = readFamilyCheckFindings(check.envelope.result.data).filter(
    (finding) => finding.check === "relationship",
  );
  return {
    findings,
    wiki,
    notePath: join(wiki, "wiki/people/ada-mercer.md"),
  };
}

export async function checkRecordedBlocks(
  blocks: readonly RecordedBlockSpec[],
) {
  const outcome = await checkRecordedBlocksWithWiki(blocks);
  return outcome.findings;
}

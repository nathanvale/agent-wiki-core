import { expect } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { blockKeyMark } from "../../src/note-surface/rules.ts";
import {
  relationshipSectionWords,
  scanBodyItems,
} from "../../src/relationship/section/body/rules.ts";
import { parseClaimEvidence } from "../../src/relationship/section/claim-evidence/rules.ts";
import {
  parseChapterProvenance,
  provenanceStemFieldKeys,
} from "../../src/relationship/section/provenance/rules.ts";
import {
  formatSummaryStem,
  parseSummaryLine,
} from "../../src/relationship/section/summary-line/rules.ts";
import {
  parseChapterTitle,
  windowLabelForWindow,
} from "../../src/relationship/section/title/rules.ts";
import { parseJsonRecord, readObject, readString } from "./json.ts";
import { root } from "./wiki.ts";

const relationshipsReferencePath = join(
  root,
  "skills",
  "wiki",
  "references",
  "relationships.md",
);
export const fullSkillPath = join(root, "skills", "wiki", "SKILL.md");
export const publicSurfacePath = join(root, "public-surface.json");

export const expectedLensWordingOracle =
  "Use the lens of <BOOK> by <AUTHOR>. First state the book's three core ideas in one line each, then apply them.";

export const expectedThreeStepsOracle: readonly string[] = [
  "1. **Discover with `--help`.** Run the consumer wiki's command-line tool with `--help` to list the mounted routes, then run the chosen route with `--help` to read its options and wiki root option. Done when you have the exact command route and options for the task, or have confirmed from `--help` that no mounted route fits.",
  "2. **Act through the route.** Start a new record with `note create`, file an unfiled note with `note file`, and import, move, read, and change notes through the matching mounted route using the options from `--help`. When `--help` lists no mounted route for the task, stop and report the missing route instead of writing, copying, or moving note files by hand. Never edit a note directly, even to fix a finding. Run the repair the finding names instead. Done when the route completes and its command result confirms the outcome, or you have stopped and reported the missing route.",
  "3. **Check before filing.** Run `note check` against the wiki root before treating any new or changed note as filed, and apply each finding's repair until `note check` exits 0 with zero findings. Done when `note check` passes on the current wiki root with zero findings.",
];

export const expectedRelationalAnglesOracle: readonly string[] = [
  "the live dimension",
  "the pattern between us",
  "the owner's part",
  "verbs in motion",
  "both true",
  "closeness and space",
  "rituals",
  "rupture and repair",
  "the story we tell",
];

export const expectedVoiceRulesOracle: readonly string[] = [
  "reveal, do not categorise",
  "hold two truths",
  "describe the dance, not the dancer",
  "start with the owner's part",
  "say it plainly",
  "without rancour",
  "give the same benefit of the doubt",
  "leave room for their side",
  "write as if they will read it",
  "mark observation, inference and the owner's word",
  "plain over literary",
];

export const requiredPageTokensOracle: readonly string[] = [
  "Esther Perel",
  "James Baldwin",
  "chapter plan",
  "ingestion-batch push",
  "refersTo",
  "summaryStem",
  "provenanceStem",
  "claim evidence",
  "recalled ideas",
  "approved by <attribution>",
  "approved <ISO date> by <attribution>",
  "provenance: <fields>",
  "A quiet, steady month",
  "chapter plan --draft",
  "awaiting-approval",
  "provenance-differs",
  "chapter apply",
  "family check",
  "note check",
];

export const requiredPagePatternsOracle: readonly RegExp[] = [
  /never.*impersonat/i,
  /not due/i,
  /three questions/i,
  /scratch file outside the wiki/i,
  /first person/i,
  /third person/i,
  /200 characters/i,
  /context.*every time|every read/i,
  /findings list.*not.*exit code/i,
  /local midnight/i,
  /changed lines/i,
  /three core ideas/i,
  /remembered later/i,
  /health/i,
  /leave room for their side/i,
];

const handEditInstructionPatterns: readonly RegExp[] = [
  /\b(?:open|edit|modify|update|change|patch)\s+the\s+note\s+(?:file\s+)?(?:directly|by\s+hand|manually)\b/i,
  /\bappend\s+(?:the\s+chapter\s+)?(?:directly\s+)?to\s+the\s+note(?:\s+file)?\b/i,
  /\bwrite\s+(?:the\s+(?:section|chapter)\s+)?(?:directly\s+)?(?:to|into)\s+the\s+note(?:\s+file)?\s+by\s+hand\b/i,
  /\bpaste\s+(?:the\s+(?:chapter|draft|section)\s+)?(?:directly\s+)?into\s+the\s+note\b/i,
];

export function readRelationshipsReference(): string {
  expect(existsSync(relationshipsReferencePath)).toBe(true);
  return readFileSync(relationshipsReferencePath, "utf8");
}

export function sectionLinesUnder(markdown: string, heading: string): string[] {
  const lines = markdown.split("\n");
  const startIndex = lines.findIndex((line) => line.trim() === `## ${heading}`);
  if (startIndex === -1) throw new Error(`Missing heading ## ${heading}`);
  const rest = lines.slice(startIndex + 1);
  const nextHeadingIndex = rest.findIndex((line) => line.startsWith("## "));
  return nextHeadingIndex === -1 ? rest : rest.slice(0, nextHeadingIndex);
}

function parseTableRow(line: string): readonly string[] {
  return line
    .trim()
    .slice(1, -1)
    .split("|")
    .map((cell) => cell.trim());
}

export function markdownTableUnder(
  markdown: string,
  heading: string,
): {
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
} {
  const sectionLines = sectionLinesUnder(markdown, heading);
  const headerIndex = sectionLines.findIndex((line) =>
    line.trim().startsWith("|"),
  );
  if (headerIndex === -1) {
    throw new Error(`Missing Markdown table under ## ${heading}`);
  }
  const headers = parseTableRow(sectionLines[headerIndex] ?? "");
  const rows: (readonly string[])[] = [];
  for (const line of sectionLines.slice(headerIndex + 2)) {
    if (!line.trim().startsWith("|")) break;
    rows.push(parseTableRow(line));
  }
  return { headers, rows };
}

export function handEditInstructionFindings(text: string): string[] {
  const findings: string[] = [];
  for (const line of text.split("\n")) {
    if (/\b(?:never|do not|don't)\b/i.test(line)) continue;
    for (const pattern of handEditInstructionPatterns) {
      if (pattern.test(line)) findings.push(line.trim());
    }
  }
  return findings;
}

export function extractWorkedExampleMarkdown(markdown: string): string {
  const section = sectionLinesUnder(markdown, "Format reference").join("\n");
  const match = /```markdown\n([\s\S]*?)\n```/.exec(section);
  if (match === null || match[1] === undefined) {
    throw new Error(
      "Missing markdown worked example under ## Format reference",
    );
  }
  return match[1];
}

export function liveFormatReferenceLabels(): readonly string[] {
  const memoMarks = [
    "- Observed: Example claim.",
    "- Inferred: Example claim.",
    "- Owner's word: Example claim.",
    "- Pattern: Example claim. Owner confirmed 2026-04-01.",
  ];
  const scanned = scanBodyItems(
    memoMarks.map((text, index) => ({ text, line: index + 1 })),
    "chapter-body",
  );
  const parsedMarks = scanned.items.flatMap((item) =>
    item.kind === "chapter-claim" && item.mark !== null
      ? [`${item.mark}:`]
      : [],
  );
  expect(parsedMarks).toEqual([
    "Observed:",
    "Inferred:",
    "Owner's word:",
    "Pattern:",
  ]);

  const draftSummary = formatSummaryStem({
    firstLocalDate: "2026-04-01",
    lastLocalDate: "2026-04-15",
    soFar: true,
    counted: [],
    gapCount: 0,
  });
  expect(
    parseSummaryLine(`${draftSummary}${blockKeyMark}not yet approved`, {
      isDraft: true,
    }).ok,
  ).toBe(true);
  expect(
    parseSummaryLine(
      `1 Apr to 30 Apr 2026${blockKeyMark}1 text${blockKeyMark}1 gap${blockKeyMark}approved by Owner`,
      { isDraft: false },
    ).ok,
  ).toBe(true);

  const sampleWindowLabel = windowLabelForWindow(
    { firstLocalDate: "2026-04-01", lastLocalDate: "2026-04-30" },
    "monthly",
  );
  expect(
    parseChapterTitle(`${sampleWindowLabel}${blockKeyMark}Quiet weeks`).kind,
  ).toBe("approved");
  expect(
    parseChapterTitle(`${sampleWindowLabel}${blockKeyMark}draft, closes 30 Apr`)
      .kind,
  ).toBe("draft");
  expect(
    parseClaimEvidence("1: chat:msg-1 | 2: chapter 2026-03"),
  ).not.toBeNull();
  expect(parseClaimEvidence("none")).not.toBeNull();

  const sampleProvenance = parseChapterProvenance(
    [
      "window 2026-04-01 to 2026-04-30 Europe/Lisbon",
      "skipped 2026-03-01 to 2026-03-31",
      "counted 2 texts",
      "written episodes 2",
      "other episodes 0",
      "reflections 1",
      "remembered later 1",
      "coverage gaps none",
      "read-through 3",
      `evidence basis v1:sha256:${"a".repeat(64)}`,
      "claim evidence 1: chat:msg-1",
      "recalled ideas Sample Book: idea one / idea two / idea three",
      "approved 2026-05-01 by Owner",
    ].join("; "),
    false,
  );
  expect(sampleProvenance.faults).toEqual([]);

  return [
    blockKeyMark.trim(),
    "draft, closes",
    "so far",
    "not yet approved",
    "approved by",
    "no messages",
    "no gaps",
    "1 gap",
    relationshipSectionWords.briefHeading,
    relationshipSectionWords.suggestedMomentPrefix.trim(),
    relationshipSectionWords.recalledIdeasPrefix.trim(),
    relationshipSectionWords.provenancePrefix,
    relationshipSectionWords.ownerConfirmed,
    relationshipSectionWords.toneUnclear,
    ...provenanceStemFieldKeys,
    "claim evidence",
    "recalled ideas",
    "approved",
    "chapter <yyyy-mm>",
    ...parsedMarks,
  ];
}

export function formatReferenceDriftFindings(
  formatSectionText: string,
  expectedLabels: readonly string[],
): string[] {
  return expectedLabels.filter((label) => !formatSectionText.includes(label));
}

export function fixtureLensBookTitles(): readonly string[] {
  const raw = readFileSync(
    join(root, "tests", "fixtures", "person-note-wiki", "archetypes.json"),
    "utf8",
  );
  const parsed = parseJsonRecord(raw, "archetypes.json");
  const archetypes = readObject(
    parsed["archetypes"],
    "archetypes.json.archetypes",
    (record) => record,
  );
  const titles: string[] = [];
  for (const [name, entry] of Object.entries(archetypes)) {
    const entryRecord = readObject(entry, `archetype ${name}`, (r) => r);
    const lens = entryRecord["lens"];
    if (lens === undefined) continue;
    const lensRecord = readObject(lens, `archetype ${name}.lens`, (r) => r);
    titles.push(readString(lensRecord["book"], `archetype ${name}.lens.book`));
  }
  return titles;
}

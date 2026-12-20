import { expect } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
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
export const publicSurfacePath = join(root, "recorded-surface.json");

export const expectedLensWordingOracle =
  "Use the lens of <BOOK> by <AUTHOR>. First state the book's three core ideas in one line each, then apply them.";

export const expectedThreeStepsOracle: readonly string[] = [
  "1. **Discover with `--help`.** Run the consumer wiki's command-line tool with `--help` to list the mounted routes, then run the chosen route with `--help` to read its options and wiki root option. Done when you have the exact command route and options for the task, or have confirmed from `--help` that no mounted route fits.",
  "2. **Act through the route.** Start a new record with `note create`, file an unfiled note with `note file`, and import, move, read, and change notes through the matching mounted route using the options from `--help`. When `--help` lists no mounted route for the task, stop and report the missing route instead of writing, copying, or moving note files by hand. Never edit a note directly, even to fix a finding. Run the repair the finding names instead. A refusal from the agent guard is final; writing the file through a shell or any other tool is the same breach. Done when the route completes and its command result confirms the outcome, or you have stopped and reported the missing route.",
  "3. **Check before filing.** Run `note check` (Markdown) and `family check` (the note contract) against the wiki root before treating any new or changed note as filed, and apply each finding's repair until both pass with zero findings. Done when `note check` and `family check` both pass on the current wiki root with zero findings.",
];

export const expectedRelationalAnglesOracle: readonly string[] = [
  "the active dimension",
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

const handEditTarget =
  "(?:the\\s+note(?:\\s+file)?|(?:the|a)\\s+(?:weekly\\s+)?log(?:\\s+file)?|weekly-log\\/\\d{4}\\.tsv)";

const handEditInstructionPatterns: readonly RegExp[] = [
  new RegExp(
    `\\b(?:open|edit|modify|update|change|patch)\\s+${handEditTarget}\\s+(?:directly|by\\s+hand|manually)\\b`,
    "i",
  ),
  new RegExp(
    `\\bappend\\s+(?:(?:the\\s+chapter|rows?|a\\s+row|log\\s+rows?)\\s+)?(?:directly\\s+)?to\\s+${handEditTarget}\\b`,
    "i",
  ),
  new RegExp(
    `\\bwrite\\s+(?:(?:the\\s+(?:section|chapter)|rows?|a\\s+row|log\\s+rows?)\\s+)?(?:directly\\s+)?(?:to|into)\\s+${handEditTarget}\\s+by\\s+hand\\b`,
    "i",
  ),
  new RegExp(
    `\\bpaste\\s+(?:(?:the\\s+(?:chapter|draft|section)|rows?|a\\s+row|log\\s+rows?)\\s+)?(?:directly\\s+)?into\\s+${handEditTarget}\\b`,
    "i",
  ),
];

export function readRelationshipsReference(): string {
  expect(existsSync(relationshipsReferencePath)).toBe(true);
  return readFileSync(relationshipsReferencePath, "utf8");
}

export function sectionLinesUnderHeading(
  markdown: string,
  headingLine: string,
): string[] {
  const lines = markdown.split("\n");
  const startIndex = lines.findIndex((line) => line.trim() === headingLine);
  if (startIndex === -1) {
    throw new Error(`Missing heading ${headingLine}`);
  }
  const levelMatch = /^(#+)\s/.exec(headingLine);
  const headingLevel = levelMatch?.[1]?.length ?? 2;
  const rest = lines.slice(startIndex + 1);
  const nextHeadingIndex = rest.findIndex((line) => {
    const match = /^(#+)\s/.exec(line);
    return match !== null && (match[1]?.length ?? 0) <= headingLevel;
  });
  return nextHeadingIndex === -1 ? rest : rest.slice(0, nextHeadingIndex);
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
    for (const clause of line.split(/(?:[;!?]+|\.(?!\w))+/)) {
      if (/\b(?:never|do not|don't)\b/i.test(clause)) continue;
      for (const pattern of handEditInstructionPatterns) {
        if (pattern.test(clause)) {
          findings.push(clause.trim());
          break;
        }
      }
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

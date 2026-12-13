import { describe, expect, test } from "bun:test";
import { get_encoding } from "tiktoken";
import {
  formatReferenceProse,
  liveFormatReferenceLabels,
  removeFormatReferenceCodeSpan,
  formatReferenceDriftFindings,
} from "./support/wiki-skill-format-reference.ts";
import {
  handEditInstructionFindings,
  readRelationshipsReference,
  sectionLinesUnder,
} from "./support/wiki-skill-relationships.ts";

const specWAvoidTermsOracle: readonly RegExp[] = [
  /\bchapter edit\b/i,
  /\bamendment\b/i,
  /\bchapter update\b/i,
  /\bpatch\b/i,
  /\brevision ticket\b/i,
  /\bedit proposal\b/i,
  /\bunlock\b/i,
  /\barchive\b/i,
  /\bchapter snapshot\b/i,
  /\bbackup\b/i,
  /\bhistory row\b/i,
  /\brecheck\b/i,
  /\bpattern audit\b/i,
  /\bpattern refresh\b/i,
];

function tokenCountFor(
  text: string,
  encodingName: "o200k_base" | "cl100k_base",
): number {
  const encoding = get_encoding(encodingName);
  try {
    return encoding.encode_ordinary(text).length;
  } finally {
    encoding.free();
  }
}

describe("spec W AC 10: relationships skill page revision rules, grammar, and token budget", () => {
  test("states all four chapter revision rules with zero hand-edit instructions, zero em/en dashes, zero ~/ paths, and zero Spec W Avoid terms", () => {
    const page = readRelationshipsReference();
    const revisionsSection = sectionLinesUnder(page, "Chapter revisions").join(
      "\n",
    );

    expect(revisionsSection).toMatch(/never edit a sealed approved chapter/i);
    expect(revisionsSection).toContain("chapter reopen");
    expect(revisionsSection).toContain("--because-file");
    expect(revisionsSection).toMatch(
      /ask the owner to reopen it with a reason/i,
    );
    expect(revisionsSection).toContain("chapter plan --revise");
    expect(revisionsSection).toContain("chapter apply --draft --revise");
    expect(revisionsSection).toMatch(
      /drafted, audited, and approved like any closing/i,
    );
    expect(revisionsSection).toContain("`reconfirm`");
    expect(revisionsSection).toMatch(/read `reconfirm` to the owner/i);
    expect(handEditInstructionFindings(page)).toEqual([]);
    expect(page).not.toMatch(/[\u2013\u2014]/);
    expect(page).not.toContain("~/");

    const avoidHits = specWAvoidTermsOracle
      .filter((pattern) => pattern.test(page))
      .map((pattern) => pattern.source);
    expect(avoidHits).toEqual([]);
  });

  test("format reference covers summary revision tail, Revised because line, and provenance revised/replaces fields with perturbation negative controls", () => {
    const page = readRelationshipsReference();
    const prose = formatReferenceProse(page);

    expect(prose).toContain("`· revised <d Mon> <yyyy>`");
    expect(prose).toContain("`Revised because: <reason>`");
    expect(prose).toContain("`revised`");
    expect(prose).toContain("`replaces`");

    const revisionLabels = liveFormatReferenceLabels().filter((label) =>
      [
        "· revised <d Mon> <yyyy>",
        "Revised because: <reason>",
        "revised",
        "replaces",
      ].includes(label.span),
    );
    expect(revisionLabels).toHaveLength(4);
    expect(formatReferenceDriftFindings(page, revisionLabels)).toEqual([]);

    for (const label of revisionLabels) {
      const mutated = removeFormatReferenceCodeSpan({
        markdown: page,
        label,
      });
      expect(
        formatReferenceDriftFindings(mutated, revisionLabels),
        `perturbation for ${label.scope} label: ${label.span}`,
      ).toContain(label.span);
    }
  });

  test("stays strictly at or below 5,000 tokens in both o200k_base and cl100k_base", () => {
    const page = readRelationshipsReference();
    expect(tokenCountFor(page, "o200k_base")).toBeLessThanOrEqual(5_000);
    expect(tokenCountFor(page, "cl100k_base")).toBeLessThanOrEqual(5_000);
  });
});

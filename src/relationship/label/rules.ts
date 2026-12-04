import type { ParsedRelationshipBlock } from "../section/rules.ts";

type LabelFinding = {
  readonly kind: string;
  readonly detail: string;
};

export function labelFindingsForBlock(
  block: ParsedRelationshipBlock,
  pattern: RegExp | null,
): LabelFinding[] {
  if (pattern === null) return [];
  const findings: LabelFinding[] = [];
  for (const item of block.items) {
    const text =
      item.kind === "brief-line" ||
      item.kind === "chapter-claim" ||
      item.kind === "prose" ||
      item.kind === "wrapped-claim" ||
      item.kind === "draft-line" ||
      item.kind === "draft-line-invalid"
        ? item.text
        : null;
    if (text !== null && pattern.test(text)) {
      findings.push({
        kind: "label-word",
        detail:
          "A label word describes the person rather than what happens between you.",
      });
    }
  }
  return findings;
}

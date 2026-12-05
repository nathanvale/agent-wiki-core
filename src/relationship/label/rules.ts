import type { ParsedRelationshipBlock } from "../section/rules.ts";

type LabelFinding = {
  readonly kind: string;
  readonly detail: string;
  readonly itemIndex: number;
};

export function labelFindingsForBlock(
  block: ParsedRelationshipBlock,
  pattern: RegExp | null,
): LabelFinding[] {
  if (pattern === null) return [];
  const findings: LabelFinding[] = [];
  for (let index = 0; index < block.items.length; index += 1) {
    const item = block.items[index];
    if (item === undefined) continue;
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
        itemIndex: index,
      });
    }
  }
  return findings;
}

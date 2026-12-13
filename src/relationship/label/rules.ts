import type { BlockBodyItem } from "../section/body/rules.ts";
import type { ParsedRelationshipBlock } from "../section/rules.ts";

type LabelFinding = {
  readonly kind: string;
  readonly detail: string;
  readonly itemIndex: number;
};

function labelCheckedTextOf(item: BlockBodyItem): string | null {
  switch (item.kind) {
    case "brief-line":
    case "chapter-claim":
    case "prose":
    case "wrapped-claim":
    case "draft-line":
    case "draft-line-invalid":
    case "revision-reason":
    case "revision-reason-invalid":
      return item.text;
    case "blockquote":
    case "fenced-block":
    case "unknown-heading":
    case "provenance":
      return null;
    default: {
      const unhandled: never = item;
      return unhandled;
    }
  }
}

export function labelFindingsForBlock(
  block: ParsedRelationshipBlock,
  pattern: RegExp | null,
): LabelFinding[] {
  if (pattern === null) return [];
  const findings: LabelFinding[] = [];
  for (let index = 0; index < block.items.length; index += 1) {
    const item = block.items[index];
    if (item === undefined) continue;
    const text = labelCheckedTextOf(item);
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

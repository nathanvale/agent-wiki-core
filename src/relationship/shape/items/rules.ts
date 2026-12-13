import type { BlockBodyItem } from "../../section/body/rules.ts";

export type ShapeFinding = {
  readonly kind: string;
  readonly detail: string;
  readonly isProvenance?: true;
  readonly isSummaryLine?: true;
  readonly itemIndex?: number;
};

export function itemShapeFindings(
  item: BlockBodyItem,
  itemIndex: number,
): ShapeFinding[] {
  switch (item.kind) {
    case "blockquote":
    case "draft-line":
    case "revision-reason":
      return [];
    case "fenced-block":
      return [
        {
          kind: "shape-fenced-block",
          detail:
            "A fenced code block is not allowed inside the relationship section.",
          itemIndex,
        },
      ];
    case "unknown-heading":
      return [
        {
          kind: "shape-unknown-heading",
          detail: `Heading "${item.heading}" is not a known relationship block.`,
          itemIndex,
        },
      ];
    case "provenance":
      return [
        {
          kind: "shape-provenance-line",
          detail:
            "A provenance: line belongs only in a draft file, never in a note.",
          itemIndex,
        },
      ];
    case "prose":
      return [
        {
          kind: "shape-prose-line",
          detail:
            "Every line in a relationship block must be a single-line bullet.",
          itemIndex,
        },
      ];
    case "wrapped-claim":
      return [
        {
          kind: "shape-wrapped-claim",
          detail:
            "A claim or brief line must stay on one physical line and never wrap.",
          itemIndex,
        },
      ];
    case "draft-line-invalid":
      return [{ kind: "shape-draft-line", detail: item.detail, itemIndex }];
    case "revision-reason-invalid":
      return [
        { kind: "shape-revision-reason", detail: item.detail, itemIndex },
      ];
    case "brief-line": {
      const findings: ShapeFinding[] = [];
      if (!item.cueValid) {
        findings.push({
          kind: "shape-brief-cue",
          detail:
            'A brief line must open with a bold cue of the form "- **<Cue>:** <text>".',
          itemIndex,
        });
      }
      if (item.hasVisibleEvidence) {
        findings.push({
          kind: "shape-claim-evidence",
          detail:
            "A brief line must show no footnote or trailing bracketed evidence list.",
          itemIndex,
        });
      }
      return findings;
    }
    case "chapter-claim": {
      const findings: ShapeFinding[] = [];
      if (item.mark === null) {
        findings.push({
          kind: "shape-memo-mark",
          detail:
            'Every chapter claim must open with "Observed:", "Inferred:", "Owner\'s word:" or "Pattern:".',
          itemIndex,
        });
      }
      if (item.hasVisibleEvidence) {
        findings.push({
          kind: "shape-claim-evidence",
          detail:
            "A claim line must show no footnote or trailing bracketed evidence list.",
          itemIndex,
        });
      }
      return findings;
    }
    default: {
      const unhandled: never = item;
      return unhandled;
    }
  }
}

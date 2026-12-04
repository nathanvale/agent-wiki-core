import type { BlockBodyItem } from "../section/body/rules.ts";
import type { ClaimEvidenceMap } from "../section/claim-evidence/rules.ts";
import type {
  ParsedBriefBlock,
  ParsedRelationshipSection,
} from "../section/rules.ts";

type ReadModelFinding = {
  readonly kind: string;
  readonly detail: string;
};

type BriefLineItem = Extract<BlockBodyItem, { readonly kind: "brief-line" }>;

const briefChapterLinkPattern = /\[([^\]]*)\]\(#\^c-([^)]+)\)/g;

function firstBrokenBriefLink(
  text: string,
  chaptersInNote: ReadonlySet<string>,
): string | null {
  for (const matched of text.matchAll(briefChapterLinkPattern)) {
    const label = matched[1] ?? "";
    const target = matched[2] ?? "";
    if (!chaptersInNote.has(target) || label !== target) {
      return target;
    }
  }
  return null;
}

function findingForBriefLine(
  position: number,
  line: BriefLineItem,
  claimEvidence: ClaimEvidenceMap | null,
  chaptersInNote: ReadonlySet<string>,
): ReadModelFinding | null {
  if (claimEvidence !== null) {
    const entries = claimEvidence.get(position);
    if (entries === undefined) {
      return {
        kind: "read-model-evidence-missing",
        detail: `Brief line ${String(position)} is not named in its claim evidence map.`,
      };
    }
    if (entries.length === 0) {
      return {
        kind: "read-model-evidence-missing",
        detail: `Brief line ${String(position)} has an empty evidence list.`,
      };
    }
    const unknownEntry = entries.find((entry) => entry.kind === "unknown");
    if (unknownEntry !== undefined) {
      return {
        kind: "read-model-unknown-entry",
        detail: `Brief line ${String(position)} carries unknown evidence entry "${unknownEntry.raw}".`,
      };
    }
    const missingChapter = entries.find(
      (entry) => entry.kind === "chapter" && !chaptersInNote.has(entry.key),
    );
    if (missingChapter !== undefined && missingChapter.kind === "chapter") {
      return {
        kind: "read-model-unknown-chapter",
        detail: `Brief line ${String(position)} cites chapter "${missingChapter.key}", which this note does not hold.`,
      };
    }
  }
  const brokenLink = firstBrokenBriefLink(line.text, chaptersInNote);
  if (brokenLink !== null) {
    return {
      kind: "read-model-unknown-chapter",
      detail: `Brief line ${String(position)} links to chapter "${brokenLink}", which this note does not hold.`,
    };
  }
  return null;
}

function readModelFindingsForBrief(
  block: ParsedBriefBlock,
  chaptersInNote: ReadonlySet<string>,
): ReadModelFinding[] {
  if (block.entry === null) return [];
  const claimEvidence = block.provenance?.claimEvidence ?? null;
  const briefLines = block.items.flatMap((item) =>
    item.kind === "brief-line" ? [item] : [],
  );
  const lineFindings = briefLines.flatMap((line, index) => {
    const finding = findingForBriefLine(
      index + 1,
      line,
      claimEvidence,
      chaptersInNote,
    );
    return finding === null ? [] : [finding];
  });
  const extraMapFindings =
    claimEvidence === null
      ? []
      : [...claimEvidence.keys()]
          .filter((position) => position > briefLines.length)
          .map((position) => ({
            kind: "read-model-map-entry",
            detail: `Brief claim evidence entry ${String(position)} names no brief line.`,
          }));
  return [...lineFindings, ...extraMapFindings];
}

export function readModelFindingsForSection(
  parsed: ParsedRelationshipSection,
): ReadModelFinding[] {
  const chaptersInNote = new Set<string>(
    parsed.blocks.flatMap((block) =>
      block.kind === "chapter" && block.title.key !== null
        ? [block.title.key]
        : [],
    ),
  );
  return parsed.blocks.flatMap((block) =>
    block.kind === "brief"
      ? readModelFindingsForBrief(block, chaptersInNote)
      : [],
  );
}

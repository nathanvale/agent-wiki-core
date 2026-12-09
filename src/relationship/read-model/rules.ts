import type { RecordId } from "../../note-surface/rules.ts";
import {
  type RecordChapterKeys,
  recordChapterKeysForSection,
  volumeForFoldedKey,
} from "../chapter-keys/rules.ts";
import type { BlockBodyItem } from "../section/body/rules.ts";
import type {
  ClaimEvidenceMap,
  EvidenceEntry,
} from "../section/claim-evidence/rules.ts";
import { recordedClaimEvidenceOf } from "../section/rules.ts";
import type {
  ParsedBriefBlock,
  ParsedRelationshipSection,
} from "../section/rules.ts";
import type { WeeklyLogRowRecords } from "../weekly-log/rules.ts";

type ReadModelFinding = {
  readonly kind: string;
  readonly detail: string;
};

type BriefLineItem = Extract<BlockBodyItem, { readonly kind: "brief-line" }>;

const chapterBlockAnchorPrefix = "#^c-";
const volumeBlockAnchorPrefix = "#^v-";

type BriefBlockLink =
  | {
      readonly kind: "chapter";
      readonly label: string;
      readonly target: string;
    }
  | {
      readonly kind: "volume";
      readonly label: string;
      readonly target: string;
    };

function chapterLinksInBriefText(text: string): readonly BriefBlockLink[] {
  const links: BriefBlockLink[] = [];
  Bun.markdown.render(text, {
    link(children, meta) {
      if (meta.href.startsWith(chapterBlockAnchorPrefix)) {
        links.push({
          kind: "chapter",
          label: children,
          target: meta.href.slice(chapterBlockAnchorPrefix.length),
        });
      } else if (meta.href.startsWith(volumeBlockAnchorPrefix)) {
        links.push({
          kind: "volume",
          label: children,
          target: meta.href.slice(volumeBlockAnchorPrefix.length),
        });
      }
      return children;
    },
  });
  return links;
}

function firstBrokenBriefLinkDetail(
  position: number,
  text: string,
  chapterKeys: RecordChapterKeys,
): string | null {
  for (const link of chapterLinksInBriefText(text)) {
    if (link.kind === "chapter") {
      if (!chapterKeys.inNoteKeys.has(link.target)) {
        return `Brief line ${String(position)} links to chapter "${link.target}", which this note does not hold in full.`;
      }
      if (link.label !== link.target) {
        return `Brief line ${String(position)} link text "${link.label}" does not match chapter key "${link.target}".`;
      }
      continue;
    }
    const expectedVolume = volumeForFoldedKey(chapterKeys, link.label);
    if (expectedVolume === null || expectedVolume !== link.target) {
      return `Brief line ${String(position)} links chapter "${link.label}" to volume "${link.target}", which does not hold that folded chapter.`;
    }
  }
  return null;
}

function logEntryFindingForBriefLine(input: {
  readonly position: number;
  readonly entries: readonly EvidenceEntry[];
  readonly recordId: RecordId;
  readonly logRowRecords: WeeklyLogRowRecords;
}): ReadModelFinding | null {
  const { position, entries, recordId, logRowRecords } = input;
  if (logRowRecords.kind === "unavailable") return null;
  for (const entry of entries) {
    if (entry.kind !== "log") continue;
    const rowRecord = logRowRecords.records.get(entry.id);
    if (rowRecord === undefined) {
      return {
        kind: "read-model-log-missing",
        detail: `Brief line ${String(position)} cites "${entry.raw}", which does not match any weekly log row.`,
      };
    }
    if (rowRecord !== recordId) {
      return {
        kind: "read-model-log-other-record",
        detail: `Brief line ${String(position)} cites "${entry.raw}", which belongs to record "${rowRecord}", not "${recordId}".`,
      };
    }
  }
  return null;
}

function findingForBriefLine(input: {
  readonly position: number;
  readonly line: BriefLineItem;
  readonly claimEvidence: ClaimEvidenceMap | null;
  readonly chapterKeys: RecordChapterKeys;
  readonly recordId: RecordId;
  readonly logRowRecords: WeeklyLogRowRecords;
}): ReadModelFinding | null {
  const {
    position,
    line,
    claimEvidence,
    chapterKeys,
    recordId,
    logRowRecords,
  } = input;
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
    const malformedLink = entries.find(
      (entry) => entry.kind === "link-malformed",
    );
    if (malformedLink !== undefined) {
      return {
        kind: "evidence-link-malformed",
        detail: `Brief line ${String(position)} carries malformed link reference "${malformedLink.raw}". Repair: cite a valid link reference ("link x" followed by 24 lowercase hex digits) or remove it.`,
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
      (entry) => entry.kind === "chapter" && !chapterKeys.has(entry.key),
    );
    if (missingChapter !== undefined && missingChapter.kind === "chapter") {
      return {
        kind: "read-model-unknown-chapter",
        detail: `Brief line ${String(position)} cites chapter "${missingChapter.key}", which this note does not hold.`,
      };
    }
    const logFinding = logEntryFindingForBriefLine({
      position,
      entries,
      recordId,
      logRowRecords,
    });
    if (logFinding !== null) return logFinding;
  }
  const brokenLinkDetail = firstBrokenBriefLinkDetail(
    position,
    line.text,
    chapterKeys,
  );
  if (brokenLinkDetail !== null) {
    return {
      kind: "read-model-unknown-chapter",
      detail: brokenLinkDetail,
    };
  }
  return null;
}

function readModelFindingsForBrief(input: {
  readonly block: ParsedBriefBlock;
  readonly chapterKeys: RecordChapterKeys;
  readonly recordId: RecordId;
  readonly logRowRecords: WeeklyLogRowRecords;
}): ReadModelFinding[] {
  const { block, chapterKeys, recordId, logRowRecords } = input;
  if (block.entry === null) return [];
  const claimEvidence = recordedClaimEvidenceOf(block);
  const briefLines = block.items.flatMap((item) =>
    item.kind === "brief-line" ? [item] : [],
  );
  const lineFindings = briefLines.flatMap((line, index) => {
    const finding = findingForBriefLine({
      position: index + 1,
      line,
      claimEvidence,
      chapterKeys,
      recordId,
      logRowRecords,
    });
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

export function readModelFindingsForSection(input: {
  readonly parsed: ParsedRelationshipSection;
  readonly recordId: RecordId;
  readonly logRowRecords: WeeklyLogRowRecords;
}): ReadModelFinding[] {
  const { parsed, recordId, logRowRecords } = input;
  const chapterKeys = recordChapterKeysForSection(parsed);
  return parsed.blocks.flatMap((block) =>
    block.kind === "brief"
      ? readModelFindingsForBrief({
          block,
          chapterKeys,
          recordId,
          logRowRecords,
        })
      : [],
  );
}

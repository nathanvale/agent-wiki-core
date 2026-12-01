import type {
  BlockKey,
  ObservedBlock,
  RecordId,
  SectionHeading,
} from "agent-wiki-core/notes";
import { normalizePlainBlock } from "../../src/note-surface/rules.ts";
import type { ItemStoreSelection } from "../../src/shared/item-store/identity.ts";
import { readItemStore } from "../../src/shared/item-store/read.ts";

export type ApprovedTextRecord = {
  readonly recordId: RecordId;
  readonly section: SectionHeading;
  readonly blockKey: BlockKey;
  readonly plainText: string;
};

function toObjectMaps(
  items: readonly unknown[],
): readonly Map<string, unknown>[] {
  const result: Map<string, unknown>[] = [];
  for (const item of items) {
    if (typeof item === "object" && item !== null && !Array.isArray(item)) {
      result.push(new Map<string, unknown>(Object.entries(item)));
    }
  }
  return result;
}

function parsePendingTargetBlocks(
  rawJson: string,
): readonly Map<string, unknown>[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return [];
  }
  if (Array.isArray(parsed)) {
    return toObjectMaps(parsed);
  }
  if (typeof parsed === "object" && parsed !== null) {
    const entries = new Map<string, unknown>(Object.entries(parsed));
    const blocks = entries.get("blocks");
    if (Array.isArray(blocks)) {
      return toObjectMaps(blocks);
    }
  }
  return [];
}

function isApprovedTargetWithText(
  item: Map<string, unknown>,
  blockKey: BlockKey,
  plainText: string,
): boolean {
  if (item.get("kind") !== "put" || item.get("key") !== blockKey) return false;
  if (item.get("plainText") !== plainText) return false;
  const appearance = item.get("appearance");
  if (
    typeof appearance !== "object" ||
    appearance === null ||
    Array.isArray(appearance)
  ) {
    return false;
  }
  const appearanceMap = new Map<string, unknown>(Object.entries(appearance));
  return appearanceMap.get("kind") === "approved";
}

export type ApprovedTextLedger = {
  readonly recordObserved: (
    recordId: RecordId,
    section: SectionHeading,
    blocks: readonly ObservedBlock[],
  ) => void;
  readonly recordApproved: (entry: ApprovedTextRecord) => void;
  readonly entries: () => readonly ApprovedTextRecord[];
  readonly assertAllKeptInStore: (selection: ItemStoreSelection) => void;
};

export function createApprovedTextLedger(): ApprovedTextLedger {
  const recorded: ApprovedTextRecord[] = [];
  const seen = new Set<string>();

  function recordApproved(entry: ApprovedTextRecord): void {
    const normalized = normalizePlainBlock(entry.plainText);
    const dedupeKey = `${entry.recordId}\0${entry.section}\0${entry.blockKey}\0${normalized}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    recorded.push({
      recordId: entry.recordId,
      section: entry.section,
      blockKey: entry.blockKey,
      plainText: normalized,
    });
  }

  return {
    recordObserved(recordId, section, blocks) {
      for (const block of blocks) {
        if (
          block.plain !== null &&
          block.appearance.kind === "callout" &&
          block.appearance.callout === "approved"
        ) {
          recordApproved({
            recordId,
            section,
            blockKey: block.key,
            plainText: block.plain,
          });
        }
      }
    },

    recordApproved,

    entries() {
      return [...recorded];
    },

    assertAllKeptInStore(selection) {
      const outcome = readItemStore(selection);
      if (outcome.kind !== "ok") {
        throw new Error(
          `Approved text check could not read item store (${outcome.kind}).`,
        );
      }
      const { blockEntries, pendingPublications } = outcome.value;
      for (const expected of recorded) {
        const inEntries = blockEntries.some(
          (entry) =>
            entry.recordId === expected.recordId &&
            entry.section === expected.section &&
            entry.blockKey === expected.blockKey &&
            entry.plainText === expected.plainText,
        );
        if (inEntries) continue;

        const inPending = pendingPublications.some((pending) => {
          if (
            pending.recordId !== expected.recordId ||
            pending.section !== expected.section
          ) {
            return false;
          }
          const targetBlocks = parsePendingTargetBlocks(
            pending.targetBlocksJson,
          );
          return targetBlocks.some((item) =>
            isApprovedTargetWithText(
              item,
              expected.blockKey,
              expected.plainText,
            ),
          );
        });
        if (inPending) continue;

        throw new Error(
          `Approved text for block "${expected.blockKey}" in "${expected.recordId}" / "${expected.section}" is missing from block entries, kept versions, and pending publications.`,
        );
      }
    },
  };
}

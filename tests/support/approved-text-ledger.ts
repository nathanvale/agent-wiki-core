import type {
  BlockKey,
  ObservedBlock,
  RecordId,
  SectionHeading,
} from "agent-wiki-core/notes";
import type { ItemStoreSelection } from "../../src/shared/item-store/identity.ts";
import { readItemStore } from "../../src/shared/item-store/read.ts";

export type ApprovedTextRecord = {
  readonly recordId: RecordId;
  readonly section: SectionHeading;
  readonly blockKey: BlockKey;
  readonly plainText: string;
};

export type ExpectedLedgerOracle = {
  readonly count: number;
  readonly keys?: readonly BlockKey[];
};

function normalizeOraclePlainBlock(plain: string): string {
  const lines = plain
    .replaceAll("\r\n", "\n")
    .replaceAll("\r", "\n")
    .split("\n");
  if (lines.length === 0) return "";
  const heading = lines[0] ?? "";
  let bodyStart = 1;
  while (bodyStart < lines.length && (lines[bodyStart] ?? "").trim() === "") {
    bodyStart += 1;
  }
  let bodyEnd = lines.length;
  while (bodyEnd > bodyStart && (lines[bodyEnd - 1] ?? "").trim() === "") {
    bodyEnd -= 1;
  }
  return [heading, ...lines.slice(bodyStart, bodyEnd)].join("\n");
}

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
  readonly assertAllKeptInStore: (
    selection: ItemStoreSelection,
    expected?: ExpectedLedgerOracle,
  ) => void;
};

function assertExpectedOracle(
  recorded: readonly ApprovedTextRecord[],
  expected: ExpectedLedgerOracle | undefined,
): void {
  if (expected === undefined) return;
  if (recorded.length !== expected.count) {
    throw new Error(
      `Approved text ledger expected ${String(expected.count)} entries, found ${String(recorded.length)}.`,
    );
  }
  if (expected.keys === undefined) return;
  const actualKeys = [
    ...new Set(recorded.map((entry) => entry.blockKey)),
  ].toSorted();
  const expectedKeys = [...new Set(expected.keys)].toSorted();
  if (
    actualKeys.length !== expectedKeys.length ||
    actualKeys.some((key, index) => key !== expectedKeys[index])
  ) {
    throw new Error(
      `Approved text ledger keys [${actualKeys.join(", ")}] did not match expected [${expectedKeys.join(", ")}].`,
    );
  }
}

export function createApprovedTextLedger(): ApprovedTextLedger {
  const recorded: ApprovedTextRecord[] = [];
  const seen = new Set<string>();

  function recordApproved(entry: ApprovedTextRecord): void {
    const normalized = normalizeOraclePlainBlock(entry.plainText);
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

    assertAllKeptInStore(selection, expected) {
      assertExpectedOracle(recorded, expected);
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

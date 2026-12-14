import type { StoreEpoch } from "../../ingestion/batch/rules.ts";
import {
  optionalStoreReadOutcome,
  readingStore,
  storeFormatVersionOf,
} from "./database.ts";
import type { ItemStoreSelection } from "./identity.ts";
import { itemKeyOf } from "./item-subject.ts";
import { revisionsIn } from "./read.ts";
import type { StoredItemRevision } from "./read.ts";
import {
  itemEligibleStateOf,
  readHighestArrival,
  readStoreEpoch,
  retractionKeysOf,
  retractionsIn,
} from "./retractions.ts";
import type { ItemEligibleState } from "./retractions.ts";
import type { StoreRefusalReason } from "./rules.ts";

type StoredItemSnapshot = Omit<
  StoredItemRevision,
  "fingerprint" | "operationId"
> & {
  readonly eligibility: ItemEligibleState;
  readonly revisionCount: number;
};

type ReadStoredItemsSnapshotOutcome =
  | {
      readonly kind: "items";
      readonly formatVersion: number;
      readonly storeEpoch: StoreEpoch;
      readonly readThrough: number;
      readonly items: readonly StoredItemSnapshot[];
    }
  | { readonly kind: "no-store"; readonly storeEpoch: StoreEpoch }
  | {
      readonly kind: "refused";
      readonly reason: StoreRefusalReason;
      readonly message: string;
    };

function snapshotsFromRevisions(
  revisions: readonly StoredItemRevision[],
  retractedKeys: ReadonlySet<string>,
): readonly StoredItemSnapshot[] {
  const byKey = new Map<
    string,
    { readonly latest: StoredItemSnapshot; readonly count: number }
  >();
  for (const revision of revisions) {
    const key = itemKeyOf(revision.source, revision.id);
    const count = (byKey.get(key)?.count ?? 0) + 1;
    const {
      fingerprint: unusedFingerprint,
      operationId: unusedOperationId,
      ...fields
    } = revision;
    void unusedFingerprint;
    void unusedOperationId;
    byKey.set(key, {
      count,
      latest: {
        ...fields,
        eligibility: itemEligibleStateOf(
          revision.source,
          revision.id,
          retractedKeys,
        ),
        revisionCount: count,
      },
    });
  }
  return [...byKey.values()].map((entry) => entry.latest);
}

export function readStoredItemSnapshots(
  selection: ItemStoreSelection,
): ReadStoredItemsSnapshotOutcome {
  const outcome = readingStore<ReadStoredItemsSnapshotOutcome>(
    selection,
    (database) => {
      const formatVersion = storeFormatVersionOf(database);
      const revisions = revisionsIn(database, formatVersion);
      const retractions = retractionsIn(database, formatVersion);
      return {
        kind: "items",
        formatVersion,
        storeEpoch: readStoreEpoch(database, formatVersion),
        readThrough: readHighestArrival(database, formatVersion),
        items: snapshotsFromRevisions(revisions, retractionKeysOf(retractions)),
      };
    },
    { readOnly: true },
  );
  return optionalStoreReadOutcome(outcome);
}

import type { Database } from "bun:sqlite";
import { statSync } from "node:fs";
import type { ErasureRequestId } from "../../ingestion/erasure/rules.ts";
import type { SuiteFolder } from "../state-folders.ts";
import {
  type StoredBlockEntry,
  resolveRequiredItemStore,
  sectionBlockEntriesIn,
} from "./blocks.ts";
import {
  openItemStoreReadOnly,
  storeFormatVersionOf,
  verifyStoreFormatAndIdentity,
} from "./database.ts";
import {
  assertOpenStoreEpochAndErasure,
  requireEpochFloor,
} from "./epoch-floor.ts";
import { storeRefusalFrom } from "./refusals.ts";
import type { StoreRefusalReason } from "./rules.ts";

export type StoredBlockVersionsOutcome =
  | {
      readonly kind: "ok";
      readonly entries: readonly StoredBlockEntry[];
    }
  | { readonly kind: "missing" }
  | {
      readonly kind: "refused";
      readonly reason: StoreRefusalReason;
      readonly message: string;
      readonly pendingRequestId?: ErasureRequestId;
    };

export function readStoredBlockVersions(input: {
  readonly cli: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly suite?: SuiteFolder;
  readonly wikiRoot: string;
  readonly recordId: string;
  readonly section: string;
}): StoredBlockVersionsOutcome {
  const resolved = resolveRequiredItemStore({
    cli: input.cli,
    environment: input.environment,
    wikiRoot: input.wikiRoot,
    ...(input.suite === undefined ? {} : { suite: input.suite }),
  });
  if (resolved.kind === "refused") {
    return {
      kind: "refused",
      reason: "store-error",
      message: resolved.message,
    };
  }
  const { selection } = resolved;
  let database: Database | null = null;
  try {
    const floorState = requireEpochFloor(selection);
    if (statSync(selection.path, { throwIfNoEntry: false }) === undefined) {
      return { kind: "missing" };
    }
    database = openItemStoreReadOnly(selection.path);
    database.run("BEGIN");
    if (verifyStoreFormatAndIdentity(database, selection) === "empty") {
      return { kind: "missing" };
    }
    assertOpenStoreEpochAndErasure(
      database,
      storeFormatVersionOf(database),
      floorState,
      { selection },
    );
    return {
      kind: "ok",
      entries: sectionBlockEntriesIn(database, {
        recordId: input.recordId,
        section: input.section,
      }),
    };
  } catch (error) {
    return { kind: "refused", ...storeRefusalFrom(error, selection.path) };
  } finally {
    if (database?.inTransaction) database.run("ROLLBACK");
    database?.close();
  }
}

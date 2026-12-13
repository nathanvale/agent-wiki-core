import type { Database } from "bun:sqlite";
import type { RecordId } from "../../note-surface/rules.ts";
import {
  type StoreOutcome,
  type StoreWriteOutcome,
  hasTable,
  readingStore,
  refuseStoreLayout,
  writingStoreTransaction,
} from "./database.ts";
import type { ItemStoreSelection } from "./identity.ts";
import {
  type CloseReopenOutcome,
  type ClosedReopenRequest,
  type IsoInstant,
  type OpenReopenOutcome,
  type OpenReopenRequest,
  type OperationId,
  type ProposedReopenLine,
  type ProposedReopenRequest,
  type RecordProposedLinesOutcome,
  type ReopenReason,
  type ReopenRequest,
  mergeProposedReopenLines,
  parseReopenRequestRow,
} from "./reopen-requests/rules.ts";
import type { BlockSeal, ChapterKey, LogRowNumber } from "./rules.ts";

const reopenSelectColumns =
  "record_id, chapter_key, state, reason, proposed_lines, target_seal, revised_after_log_row, opened_at, updated_at, closed_at, operation_id";

function readRowIn(
  database: Database,
  recordId: RecordId,
  chapterKey: ChapterKey,
): ReopenRequest | null {
  const raw = database
    .query<unknown, [string, string]>(
      `SELECT ${reopenSelectColumns} FROM reopen_requests WHERE record_id = ? AND chapter_key = ?`,
    )
    .get(recordId, chapterKey);
  if (raw === null) return null;
  const parsed = parseReopenRequestRow(raw);
  if (parsed === null) {
    refuseStoreLayout('the store table "reopen_requests" holds an invalid row');
  }
  return parsed;
}

function readOpenRowForRecordIn(
  database: Database,
  recordId: RecordId,
): OpenReopenRequest | null {
  const raw = database
    .query<unknown, [string]>(
      `SELECT ${reopenSelectColumns} FROM reopen_requests WHERE record_id = ? AND state = 'open' LIMIT 1`,
    )
    .get(recordId);
  if (raw === null) return null;
  const parsed = parseReopenRequestRow(raw);
  if (parsed === null || parsed.state !== "open") {
    refuseStoreLayout('the store table "reopen_requests" holds an invalid row');
  }
  return parsed;
}

export function readReopenRequest(input: {
  readonly selection: ItemStoreSelection;
  readonly recordId: RecordId;
  readonly chapterKey: ChapterKey;
}): StoreOutcome<ReopenRequest | null> {
  return readingStore(
    input.selection,
    (database) => {
      if (!hasTable(database, "reopen_requests")) return null;
      return readRowIn(database, input.recordId, input.chapterKey);
    },
    { readOnly: true },
  );
}

export function readOpenReopenRequestForRecord(input: {
  readonly selection: ItemStoreSelection;
  readonly recordId: RecordId;
}): StoreOutcome<OpenReopenRequest | null> {
  return readingStore(
    input.selection,
    (database) => {
      if (!hasTable(database, "reopen_requests")) return null;
      return readOpenRowForRecordIn(database, input.recordId);
    },
    { readOnly: true },
  );
}

function parseReopenRows(
  rawRows: readonly unknown[],
): readonly ReopenRequest[] {
  const rows: ReopenRequest[] = [];
  for (const raw of rawRows) {
    const parsed = parseReopenRequestRow(raw);
    if (parsed === null) {
      refuseStoreLayout(
        'the store table "reopen_requests" holds an invalid row',
      );
    }
    rows.push(parsed);
  }
  return rows;
}

export function readReopenRequestsForRecord(input: {
  readonly selection: ItemStoreSelection;
  readonly recordId: RecordId;
}): StoreOutcome<readonly ReopenRequest[]> {
  return readingStore(
    input.selection,
    (database) => {
      if (!hasTable(database, "reopen_requests")) return [];
      const rawRows = database
        .query<unknown, [string]>(
          `SELECT ${reopenSelectColumns} FROM reopen_requests WHERE record_id = ? ORDER BY chapter_key ASC`,
        )
        .all(input.recordId);
      return parseReopenRows(rawRows);
    },
    { readOnly: true },
  );
}

export function readAllReopenRequests(input: {
  readonly selection: ItemStoreSelection;
}): StoreOutcome<readonly ReopenRequest[]> {
  return readingStore(
    input.selection,
    (database) => {
      if (!hasTable(database, "reopen_requests")) return [];
      const rawRows = database
        .query<unknown, []>(
          `SELECT ${reopenSelectColumns} FROM reopen_requests ORDER BY record_id ASC, chapter_key ASC`,
        )
        .all();
      return parseReopenRows(rawRows);
    },
    { readOnly: true },
  );
}

export function openReopenRequest(input: {
  readonly selection: ItemStoreSelection;
  readonly recordId: RecordId;
  readonly chapterKey: ChapterKey;
  readonly reason: ReopenReason;
  readonly targetSeal: BlockSeal;
  readonly nowIso: IsoInstant;
  readonly operationId: OperationId;
}): StoreWriteOutcome<OpenReopenOutcome> {
  return writingStoreTransaction<OpenReopenOutcome>(
    input.selection,
    (database) => {
      const openOther = readOpenRowForRecordIn(database, input.recordId);
      if (openOther !== null && openOther.chapterKey !== input.chapterKey) {
        return {
          commit: false,
          value: {
            kind: "refused",
            reason: "other-chapter-open",
            openChapterKey: openOther.chapterKey,
          },
        };
      }
      const existing = readRowIn(database, input.recordId, input.chapterKey);
      if (existing !== null && existing.state === "open") {
        if (existing.reason === input.reason) {
          return {
            commit: false,
            value: { kind: "unchanged", request: existing },
          };
        }
        return {
          commit: false,
          value: { kind: "refused", reason: "different-reason-open" },
        };
      }
      if (existing !== null && existing.state === "proposed") {
        database
          .query(
            "UPDATE reopen_requests SET state = 'open', reason = ?, target_seal = ?, updated_at = ?, operation_id = ? WHERE record_id = ? AND chapter_key = ?",
          )
          .run(
            input.reason,
            input.targetSeal,
            input.nowIso,
            input.operationId,
            input.recordId,
            input.chapterKey,
          );
        const updated: OpenReopenRequest = {
          state: "open",
          recordId: input.recordId,
          chapterKey: input.chapterKey,
          reason: input.reason,
          proposedLines: existing.proposedLines,
          targetSeal: input.targetSeal,
          openedAt: existing.openedAt,
          updatedAt: input.nowIso,
          operationId: input.operationId,
        };
        return { commit: true, value: { kind: "opened", request: updated } };
      }
      database
        .query(
          "INSERT INTO reopen_requests (record_id, chapter_key, state, reason, proposed_lines, target_seal, revised_after_log_row, opened_at, updated_at, closed_at, operation_id) VALUES (?, ?, 'open', ?, '', ?, NULL, ?, ?, NULL, ?) ON CONFLICT(record_id, chapter_key) DO UPDATE SET state = 'open', reason = excluded.reason, proposed_lines = '', target_seal = excluded.target_seal, revised_after_log_row = NULL, opened_at = excluded.opened_at, updated_at = excluded.updated_at, closed_at = NULL, operation_id = excluded.operation_id",
        )
        .run(
          input.recordId,
          input.chapterKey,
          input.reason,
          input.targetSeal,
          input.nowIso,
          input.nowIso,
          input.operationId,
        );
      const opened: OpenReopenRequest = {
        state: "open",
        recordId: input.recordId,
        chapterKey: input.chapterKey,
        reason: input.reason,
        proposedLines: [],
        targetSeal: input.targetSeal,
        openedAt: input.nowIso,
        updatedAt: input.nowIso,
        operationId: input.operationId,
      };
      return { commit: true, value: { kind: "opened", request: opened } };
    },
  );
}

function appendProposedLinesToExisting(
  database: Database,
  existing: OpenReopenRequest | ProposedReopenRequest,
  input: {
    readonly recordId: RecordId;
    readonly chapterKey: ChapterKey;
    readonly lines: readonly [ProposedReopenLine, ...ProposedReopenLine[]];
    readonly targetSeal: BlockSeal;
    readonly nowIso: IsoInstant;
    readonly operationId: OperationId;
  },
):
  | { readonly commit: true; readonly value: RecordProposedLinesOutcome }
  | { readonly commit: false; readonly value: RecordProposedLinesOutcome } {
  const merged = mergeProposedReopenLines({
    existing: existing.proposedLines,
    incoming: input.lines,
  });
  if (!merged.ok) {
    return {
      commit: false,
      value: { kind: "refused", reason: "proposed-lines-too-long" },
    };
  }
  if (merged.added.length === 0) {
    return {
      commit: false,
      value: { kind: "recorded", request: existing, addedLines: [] },
    };
  }
  const nextTargetSeal =
    existing.state === "open" ? existing.targetSeal : input.targetSeal;
  database
    .query(
      "UPDATE reopen_requests SET proposed_lines = ?, target_seal = ?, updated_at = ?, operation_id = ? WHERE record_id = ? AND chapter_key = ?",
    )
    .run(
      merged.serialized,
      nextTargetSeal,
      input.nowIso,
      input.operationId,
      input.recordId,
      input.chapterKey,
    );
  const updated: OpenReopenRequest | ProposedReopenRequest =
    existing.state === "open"
      ? {
          ...existing,
          proposedLines: merged.merged,
          updatedAt: input.nowIso,
          operationId: input.operationId,
        }
      : {
          ...existing,
          proposedLines: merged.merged,
          targetSeal: input.targetSeal,
          updatedAt: input.nowIso,
          operationId: input.operationId,
        };
  return {
    commit: true,
    value: { kind: "recorded", request: updated, addedLines: merged.added },
  };
}

export function recordProposedReopenLines(input: {
  readonly selection: ItemStoreSelection;
  readonly recordId: RecordId;
  readonly chapterKey: ChapterKey;
  readonly lines: readonly [ProposedReopenLine, ...ProposedReopenLine[]];
  readonly targetSeal: BlockSeal;
  readonly nowIso: IsoInstant;
  readonly operationId: OperationId;
}): StoreWriteOutcome<RecordProposedLinesOutcome> {
  return writingStoreTransaction<RecordProposedLinesOutcome>(
    input.selection,
    (database) => {
      const existing = readRowIn(database, input.recordId, input.chapterKey);
      if (
        existing !== null &&
        (existing.state === "open" || existing.state === "proposed")
      ) {
        return appendProposedLinesToExisting(database, existing, input);
      }
      const merged = mergeProposedReopenLines({
        existing: [],
        incoming: input.lines,
      });
      if (!merged.ok) {
        return {
          commit: false,
          value: { kind: "refused", reason: "proposed-lines-too-long" },
        };
      }
      database
        .query(
          "INSERT INTO reopen_requests (record_id, chapter_key, state, reason, proposed_lines, target_seal, revised_after_log_row, opened_at, updated_at, closed_at, operation_id) VALUES (?, ?, 'proposed', '', ?, ?, NULL, ?, ?, NULL, ?) ON CONFLICT(record_id, chapter_key) DO UPDATE SET state = 'proposed', reason = '', proposed_lines = excluded.proposed_lines, target_seal = excluded.target_seal, revised_after_log_row = NULL, opened_at = excluded.opened_at, updated_at = excluded.updated_at, closed_at = NULL, operation_id = excluded.operation_id",
        )
        .run(
          input.recordId,
          input.chapterKey,
          merged.serialized,
          input.targetSeal,
          input.nowIso,
          input.nowIso,
          input.operationId,
        );
      const proposed: ProposedReopenRequest = {
        state: "proposed",
        recordId: input.recordId,
        chapterKey: input.chapterKey,
        proposedLines: merged.merged,
        targetSeal: input.targetSeal,
        openedAt: input.nowIso,
        updatedAt: input.nowIso,
        operationId: input.operationId,
      };
      return {
        commit: true,
        value: {
          kind: "recorded",
          request: proposed,
          addedLines: merged.added,
        },
      };
    },
  );
}

type CloseReopenMode =
  | { readonly kind: "dismiss" }
  | {
      readonly kind: "revision";
      readonly expectedTargetSeal: BlockSeal;
      readonly revisedAfterLogRow: LogRowNumber;
    };

type CloseReopenInput = {
  readonly selection: ItemStoreSelection;
  readonly recordId: RecordId;
  readonly chapterKey: ChapterKey;
  readonly nowIso: IsoInstant;
  readonly operationId: OperationId;
  readonly mode?: CloseReopenMode;
};

function closedRequestOf(
  existing: OpenReopenRequest | ProposedReopenRequest,
  input: Pick<CloseReopenInput, "nowIso" | "operationId">,
  resolution: ClosedReopenRequest["resolution"],
): ClosedReopenRequest {
  return {
    state: "closed",
    recordId: existing.recordId,
    chapterKey: existing.chapterKey,
    proposedLines: existing.proposedLines,
    targetSeal: existing.targetSeal,
    openedAt: existing.openedAt,
    updatedAt: input.nowIso,
    closedAt: input.nowIso,
    operationId: input.operationId,
    resolution,
  };
}

function closeRevisionRequestIn(
  database: Database,
  existing: ReopenRequest,
  input: CloseReopenInput,
  mode: Extract<CloseReopenMode, { readonly kind: "revision" }>,
): { readonly commit: boolean; readonly value: CloseReopenOutcome } {
  if (existing.state === "closed") {
    return existing.resolution.kind === "revised" &&
      existing.targetSeal === mode.expectedTargetSeal
      ? { commit: false, value: { kind: "unchanged", request: existing } }
      : {
          commit: false,
          value: { kind: "refused", reason: "not-open-for-target" },
        };
  }
  if (
    existing.state !== "open" ||
    existing.targetSeal !== mode.expectedTargetSeal
  ) {
    return {
      commit: false,
      value: { kind: "refused", reason: "not-open-for-target" },
    };
  }
  database
    .query(
      "UPDATE reopen_requests SET state = 'closed', revised_after_log_row = ?, updated_at = ?, closed_at = ?, operation_id = ? WHERE record_id = ? AND chapter_key = ?",
    )
    .run(
      mode.revisedAfterLogRow,
      input.nowIso,
      input.nowIso,
      input.operationId,
      input.recordId,
      input.chapterKey,
    );
  const closed = closedRequestOf(existing, input, {
    kind: "revised",
    reason: existing.reason,
    revisedAfterLogRow: mode.revisedAfterLogRow,
  });
  return { commit: true, value: { kind: "revised", request: closed } };
}

export function closeReopenRequest(
  input: CloseReopenInput,
): StoreWriteOutcome<CloseReopenOutcome> {
  const mode: CloseReopenMode = input.mode ?? { kind: "dismiss" };
  return writingStoreTransaction<CloseReopenOutcome>(
    input.selection,
    (database) => {
      const existing = readRowIn(database, input.recordId, input.chapterKey);
      if (existing === null) {
        return {
          commit: false,
          value: { kind: "refused", reason: "no-request" },
        };
      }
      if (mode.kind === "revision") {
        return closeRevisionRequestIn(database, existing, input, mode);
      }
      if (existing.state === "closed") {
        return {
          commit: false,
          value: { kind: "unchanged", request: existing },
        };
      }
      database
        .query(
          "UPDATE reopen_requests SET state = 'closed', updated_at = ?, closed_at = ?, operation_id = ? WHERE record_id = ? AND chapter_key = ?",
        )
        .run(
          input.nowIso,
          input.nowIso,
          input.operationId,
          input.recordId,
          input.chapterKey,
        );
      const closed = closedRequestOf(
        existing,
        input,
        existing.state === "open"
          ? { kind: "dismissed-open", reason: existing.reason }
          : { kind: "dismissed-proposal" },
      );
      return { commit: true, value: { kind: "dismissed", request: closed } };
    },
  );
}

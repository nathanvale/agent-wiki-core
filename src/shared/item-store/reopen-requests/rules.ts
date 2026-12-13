import { z } from "zod";
import type { RecordId } from "../../../note-surface/rules.ts";
import {
  type BlockSeal,
  type ChapterKey,
  type LogRowNumber,
  parseBlockSeal,
  parseChapterKey,
  parseLogRowNumber,
} from "../rules.ts";

export const reopenReasonLimit = 200;
export const reopenProposedLinesLimit = 2000;

export function hasControlOrLineEnd(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f || code === 0x2028 || code === 0x2029) {
      return true;
    }
  }
  return false;
}

const reopenReasonSchema = z
  .string()
  .refine(
    (value) =>
      value.length > 0 &&
      value === value.trim() &&
      !hasControlOrLineEnd(value) &&
      [...value].length <= reopenReasonLimit,
  )
  .brand<"ReopenReason">();

export type ReopenReason = z.infer<typeof reopenReasonSchema>;

const proposedReopenLineSchema = z
  .string()
  .refine(
    (value) =>
      value.length > 0 &&
      value === value.trim() &&
      !value.includes("\r") &&
      !value.includes("\n"),
  )
  .brand<"ProposedReopenLine">();

export type ProposedReopenLine = z.infer<typeof proposedReopenLineSchema>;

const operationIdSchema = z.string().min(1).brand<"OperationId">();

export type OperationId = z.infer<typeof operationIdSchema>;

const isoInstantSchema = z.iso.datetime({ offset: true }).brand<"IsoInstant">();

export type IsoInstant = z.infer<typeof isoInstantSchema>;

export function parseReopenReasonBrand(raw: string): ReopenReason | null {
  const parsed = reopenReasonSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function parseProposedReopenLine(
  raw: string,
): ProposedReopenLine | null {
  const parsed = proposedReopenLineSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function parseOperationId(raw: string): OperationId | null {
  const parsed = operationIdSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function parseIsoInstant(raw: string): IsoInstant | null {
  const parsed = isoInstantSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

const reopenRequestRowSchema = z.strictObject({
  record_id: z.string().min(1),
  chapter_key: z.string(),
  state: z.enum(["proposed", "open", "closed"]),
  reason: z.string(),
  proposed_lines: z.string(),
  target_seal: z.string(),
  revised_after_log_row: z.number().nullable(),
  opened_at: z.string(),
  updated_at: z.string(),
  closed_at: z.string().nullable(),
  operation_id: z.string(),
});

export type ProposedReopenRequest = {
  readonly state: "proposed";
  readonly recordId: RecordId;
  readonly chapterKey: ChapterKey;
  readonly proposedLines: readonly [
    ProposedReopenLine,
    ...ProposedReopenLine[],
  ];
  readonly targetSeal: BlockSeal;
  readonly openedAt: IsoInstant;
  readonly updatedAt: IsoInstant;
  readonly operationId: OperationId;
};

export type OpenReopenRequest = {
  readonly state: "open";
  readonly recordId: RecordId;
  readonly chapterKey: ChapterKey;
  readonly reason: ReopenReason;
  readonly proposedLines: readonly ProposedReopenLine[];
  readonly targetSeal: BlockSeal;
  readonly openedAt: IsoInstant;
  readonly updatedAt: IsoInstant;
  readonly operationId: OperationId;
};

type ClosedReopenResolution =
  | { readonly kind: "dismissed-proposal" }
  | { readonly kind: "dismissed-open"; readonly reason: ReopenReason }
  | {
      readonly kind: "revised";
      readonly reason: ReopenReason;
      readonly revisedAfterLogRow: LogRowNumber;
    };

export type ClosedReopenRequest = {
  readonly state: "closed";
  readonly recordId: RecordId;
  readonly chapterKey: ChapterKey;
  readonly proposedLines: readonly ProposedReopenLine[];
  readonly targetSeal: BlockSeal;
  readonly openedAt: IsoInstant;
  readonly updatedAt: IsoInstant;
  readonly closedAt: IsoInstant;
  readonly operationId: OperationId;
  readonly resolution: ClosedReopenResolution;
};

export type ReopenRequest =
  | ProposedReopenRequest
  | OpenReopenRequest
  | ClosedReopenRequest;

export type OpenReopenOutcome =
  | { readonly kind: "opened"; readonly request: OpenReopenRequest }
  | { readonly kind: "unchanged"; readonly request: OpenReopenRequest }
  | {
      readonly kind: "refused";
      readonly reason: "other-chapter-open";
      readonly openChapterKey: ChapterKey;
    }
  | { readonly kind: "refused"; readonly reason: "different-reason-open" };

export type RecordProposedLinesOutcome =
  | {
      readonly kind: "recorded";
      readonly request: ProposedReopenRequest | OpenReopenRequest;
      readonly addedLines: readonly ProposedReopenLine[];
    }
  | { readonly kind: "refused"; readonly reason: "proposed-lines-too-long" };

export type CloseReopenOutcome =
  | { readonly kind: "dismissed"; readonly request: ClosedReopenRequest }
  | { readonly kind: "revised"; readonly request: ClosedReopenRequest }
  | { readonly kind: "unchanged"; readonly request: ClosedReopenRequest }
  | {
      readonly kind: "refused";
      readonly reason: "no-request" | "not-open-for-target";
    };

function parseStoredProposedLines(
  raw: string,
): readonly ProposedReopenLine[] | null {
  if (raw === "") return [];
  if ([...raw].length > reopenProposedLinesLimit) return null;
  const lines: ProposedReopenLine[] = [];
  for (const part of raw.split("\n")) {
    const parsed = parseProposedReopenLine(part);
    if (parsed === null) return null;
    lines.push(parsed);
  }
  return lines;
}

function nonEmptyProposedLines(
  lines: readonly ProposedReopenLine[],
): readonly [ProposedReopenLine, ...ProposedReopenLine[]] | null {
  const [first, ...rest] = lines;
  return first === undefined ? null : [first, ...rest];
}

function formatStoredProposedLines(
  lines: readonly ProposedReopenLine[],
): string {
  return lines.join("\n");
}

type MergeProposedLinesOutcome =
  | {
      readonly ok: true;
      readonly merged: readonly [ProposedReopenLine, ...ProposedReopenLine[]];
      readonly added: readonly ProposedReopenLine[];
      readonly serialized: string;
    }
  | { readonly ok: false; readonly reason: "proposed-lines-too-long" };

export function mergeProposedReopenLines(input: {
  readonly existing: readonly ProposedReopenLine[];
  readonly incoming: readonly [ProposedReopenLine, ...ProposedReopenLine[]];
}): MergeProposedLinesOutcome {
  const seen = new Set<string>(input.existing);
  const added: ProposedReopenLine[] = [];
  const mergedList: ProposedReopenLine[] = [...input.existing];
  for (const line of input.incoming) {
    if (seen.has(line)) continue;
    seen.add(line);
    added.push(line);
    mergedList.push(line);
  }
  const merged = nonEmptyProposedLines(mergedList);
  if (merged === null) {
    return { ok: false, reason: "proposed-lines-too-long" };
  }
  const serialized = formatStoredProposedLines(merged);
  if ([...serialized].length > reopenProposedLinesLimit) {
    return { ok: false, reason: "proposed-lines-too-long" };
  }
  return { ok: true, merged, added, serialized };
}

function parseClosedResolution(input: {
  readonly rawReason: string;
  readonly rawRevisedAfterLogRow: number | null;
}): ClosedReopenResolution | null {
  if (input.rawRevisedAfterLogRow !== null) {
    const reason = parseReopenReasonBrand(input.rawReason);
    const revisedAfterLogRow = parseLogRowNumber(input.rawRevisedAfterLogRow);
    if (reason === null || revisedAfterLogRow === null) return null;
    return { kind: "revised", reason, revisedAfterLogRow };
  }
  if (input.rawReason === "") {
    return { kind: "dismissed-proposal" };
  }
  const reason = parseReopenReasonBrand(input.rawReason);
  return reason === null ? null : { kind: "dismissed-open", reason };
}

type CommonReopenFields = {
  readonly recordId: RecordId;
  readonly chapterKey: ChapterKey;
  readonly proposedLines: readonly ProposedReopenLine[];
  readonly targetSeal: BlockSeal;
  readonly openedAt: IsoInstant;
  readonly updatedAt: IsoInstant;
  readonly operationId: OperationId;
};

type RawReopenRow = z.infer<typeof reopenRequestRowSchema>;

function parseCommonReopenFields(row: RawReopenRow): CommonReopenFields | null {
  const chapterKey = parseChapterKey(row.chapter_key);
  const targetSeal = parseBlockSeal(row.target_seal);
  const openedAt = parseIsoInstant(row.opened_at);
  const updatedAt = parseIsoInstant(row.updated_at);
  const operationId = parseOperationId(row.operation_id);
  const proposedLines = parseStoredProposedLines(row.proposed_lines);
  if (
    chapterKey === null ||
    targetSeal === null ||
    openedAt === null ||
    updatedAt === null ||
    operationId === null ||
    proposedLines === null
  ) {
    return null;
  }
  return {
    recordId: row.record_id,
    chapterKey,
    proposedLines,
    targetSeal,
    openedAt,
    updatedAt,
    operationId,
  };
}

function parseProposedRow(
  row: RawReopenRow,
  common: CommonReopenFields,
): ProposedReopenRequest | null {
  if (
    row.reason !== "" ||
    row.closed_at !== null ||
    row.revised_after_log_row !== null
  ) {
    return null;
  }
  const nonEmpty = nonEmptyProposedLines(common.proposedLines);
  if (nonEmpty === null) return null;
  return {
    state: "proposed",
    recordId: common.recordId,
    chapterKey: common.chapterKey,
    proposedLines: nonEmpty,
    targetSeal: common.targetSeal,
    openedAt: common.openedAt,
    updatedAt: common.updatedAt,
    operationId: common.operationId,
  };
}

function parseOpenRow(
  row: RawReopenRow,
  common: CommonReopenFields,
): OpenReopenRequest | null {
  if (row.closed_at !== null || row.revised_after_log_row !== null) {
    return null;
  }
  const reason = parseReopenReasonBrand(row.reason);
  if (reason === null) return null;
  return {
    state: "open",
    recordId: common.recordId,
    chapterKey: common.chapterKey,
    reason,
    proposedLines: common.proposedLines,
    targetSeal: common.targetSeal,
    openedAt: common.openedAt,
    updatedAt: common.updatedAt,
    operationId: common.operationId,
  };
}

function parseClosedRow(
  row: RawReopenRow,
  common: CommonReopenFields,
): ClosedReopenRequest | null {
  if (row.closed_at === null) return null;
  const closedAt = parseIsoInstant(row.closed_at);
  const resolution = parseClosedResolution({
    rawReason: row.reason,
    rawRevisedAfterLogRow: row.revised_after_log_row,
  });
  if (closedAt === null || resolution === null) return null;
  return {
    state: "closed",
    recordId: common.recordId,
    chapterKey: common.chapterKey,
    proposedLines: common.proposedLines,
    targetSeal: common.targetSeal,
    openedAt: common.openedAt,
    updatedAt: common.updatedAt,
    closedAt,
    operationId: common.operationId,
    resolution,
  };
}

export function parseReopenRequestRow(raw: unknown): ReopenRequest | null {
  const parsed = reopenRequestRowSchema.safeParse(raw);
  if (!parsed.success) return null;
  const common = parseCommonReopenFields(parsed.data);
  if (common === null) return null;
  switch (parsed.data.state) {
    case "proposed":
      return parseProposedRow(parsed.data, common);
    case "open":
      return parseOpenRow(parsed.data, common);
    case "closed":
      return parseClosedRow(parsed.data, common);
    default: {
      const unhandled: never = parsed.data.state;
      return unhandled;
    }
  }
}

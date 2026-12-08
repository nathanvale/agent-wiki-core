import { type SealedRowText, parseRawRowLine } from "../parse/line/rules.ts";
import {
  type LogRowId,
  type LogRowSeal,
  type WeeklyLogRelativePath,
  parseLogRowId,
  parseLogRowSeal,
  weeklyLogHeader,
} from "../rules.ts";
import type { ChainLogRow } from "../seal/rules.ts";

const utf8Encoder = new TextEncoder();

type ParsedDraftLogRow = {
  readonly line: number;
  readonly id: LogRowId | null;
  readonly record: string;
  readonly sealedRowText: SealedRowText;
  readonly seal: LogRowSeal;
};

export type NonEmptyDraftLogRows = readonly [
  ParsedDraftLogRow,
  ...ParsedDraftLogRow[],
];

type DraftTextParseOutcome =
  | { readonly kind: "empty" }
  | {
      readonly kind: "rows";
      readonly rows: NonEmptyDraftLogRows;
      readonly canCheckUnchanged: boolean;
    }
  | { readonly kind: "invalid-shape" };

export function parseDraftRowsForApply(
  draftText: string,
  targetFile: WeeklyLogRelativePath,
): DraftTextParseOutcome {
  if (draftText.length === 0) return { kind: "empty" };
  const hasTrailingNewline = draftText.endsWith("\n");
  const trimmedEnd = hasTrailingNewline ? draftText.slice(0, -1) : draftText;
  if (trimmedEnd.length === 0) return { kind: "empty" };
  if (draftText.startsWith("\uFEFF")) return { kind: "invalid-shape" };
  const lines = trimmedEnd.split("\n");
  const rows: ParsedDraftLogRow[] = [];
  let allUnsealed = true;
  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index];
    if (rawLine === undefined) continue;
    const parsed = parseRawRowLine({
      rawLine,
      path: targetFile,
      line: index + 1,
    });
    if (!parsed.ok) return { kind: "invalid-shape" };
    const seal = parseLogRowSeal(parsed.raw.seal);
    if (seal.kind !== "unsealed") {
      allUnsealed = false;
    }
    rows.push({
      line: index + 1,
      id: parseLogRowId(parsed.raw.id),
      record: parsed.raw.record,
      sealedRowText: parsed.sealedRowText,
      seal,
    });
  }
  const [first, ...rest] = rows;
  if (first === undefined) return { kind: "empty" };
  return {
    kind: "rows",
    rows: [first, ...rest],
    canCheckUnchanged: hasTrailingNewline && allUnsealed,
  };
}

export function hasSealedLogTail(input: {
  readonly draftRows: NonEmptyDraftLogRows;
  readonly lastFileChainRows: readonly ChainLogRow[];
}): boolean {
  const { draftRows, lastFileChainRows } = input;
  if (lastFileChainRows.length < draftRows.length) return false;
  const start = lastFileChainRows.length - draftRows.length;
  for (let index = 0; index < draftRows.length; index += 1) {
    const draftRow = draftRows[index];
    const tailRow = lastFileChainRows[start + index];
    if (draftRow === undefined || tailRow === undefined) return false;
    if (draftRow.seal.kind !== "unsealed") return false;
    if (tailRow.seal.kind !== "sealed") return false;
    if (tailRow.sealedRowText !== draftRow.sealedRowText) return false;
  }
  return true;
}

export function buildWeeklyLogFileBytes(input: {
  readonly existingBytes: Uint8Array | null;
  readonly sealedLineTexts: readonly string[];
}): Uint8Array {
  const appendedText = `${input.sealedLineTexts.join("\n")}\n`;
  if (input.existingBytes === null) {
    return utf8Encoder.encode(`${weeklyLogHeader}\n${appendedText}`);
  }
  const appendedBytes = utf8Encoder.encode(appendedText);
  const combined = new Uint8Array(
    input.existingBytes.byteLength + appendedBytes.byteLength,
  );
  combined.set(input.existingBytes, 0);
  combined.set(appendedBytes, input.existingBytes.byteLength);
  return combined;
}

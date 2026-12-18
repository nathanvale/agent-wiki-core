import type { RecordId } from "../../note-surface/rules.ts";
import {
  hasRepair,
  refusalLine,
  splitRepair,
} from "../../shared/refusal-line.ts";
import { hasWeeklyLogControlCharacter } from "../weekly-log/rules.ts";

export type BriefRefreshMode =
  | { readonly kind: "record"; readonly recordId: RecordId }
  | { readonly kind: "all" };

export type RescueKeptLines = {
  readonly heading: string;
  readonly locator: string;
  readonly keptLines: readonly [string, ...string[]];
};

export type BriefRefreshRecordOutcome =
  | {
      readonly status: "written";
      readonly record: RecordId;
      readonly headingsWritten: readonly [string, ...string[]];
    }
  | { readonly status: "unchanged"; readonly record: RecordId }
  | {
      readonly status: "rescued";
      readonly record: RecordId;
      readonly headingsWritten: readonly [string, ...string[]];
      readonly kept: readonly [RescueKeptLines, ...RescueKeptLines[]];
    }
  | {
      readonly status: "refused";
      readonly record: RecordId;
      readonly finding: string;
    };

type RescueBlockPlan =
  | { readonly kind: "clean" }
  | { readonly kind: "unreadable-plain" }
  | { readonly kind: "only-removed" }
  | { readonly kind: "over-limit"; readonly characters: number }
  | {
      readonly kind: "capture-and-append";
      readonly keptLines: readonly [string, ...string[]];
    };

const findingLineLimit = 120;

function headingLineOf(plain: string): string {
  return (plain.split("\n")[0] ?? "").trimEnd();
}

function bodyLinesOf(plain: string): readonly string[] {
  return plain
    .split("\n")
    .slice(1)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== "");
}

function withoutOnce(
  lines: readonly string[],
  removable: readonly string[],
): readonly string[] {
  const counts = new Map<string, number>();
  for (const line of removable) counts.set(line, (counts.get(line) ?? 0) + 1);
  const left: string[] = [];
  for (const line of lines) {
    const count = counts.get(line) ?? 0;
    if (count > 0) {
      counts.set(line, count - 1);
      continue;
    }
    left.push(line);
  }
  return left;
}

function linesKeptByHand(
  existingPlain: string,
  rebuiltPlain: string,
): readonly string[] {
  const keptBody = withoutOnce(
    bodyLinesOf(existingPlain),
    bodyLinesOf(rebuiltPlain),
  );
  const existingHeading = headingLineOf(existingPlain);
  return existingHeading === headingLineOf(rebuiltPlain)
    ? keptBody
    : [existingHeading, ...keptBody];
}

export function planRescueBlock(input: {
  readonly existingPlain: string | null;
  readonly rebuiltPlain: string;
  readonly maxCharacters: number;
}): RescueBlockPlan {
  if (input.existingPlain === null) return { kind: "unreadable-plain" };
  const [firstKept, ...restKept] = linesKeptByHand(
    input.existingPlain,
    input.rebuiltPlain,
  );
  if (firstKept === undefined) {
    const existing = bodyLinesOf(input.existingPlain);
    const rebuilt = bodyLinesOf(input.rebuiltPlain);
    return withoutOnce(rebuilt, existing).length === 0
      ? { kind: "clean" }
      : { kind: "only-removed" };
  }
  const keptLines: readonly [string, ...string[]] = [firstKept, ...restKept];
  const characters = [...keptLines.join("\n")].length;
  if (characters > input.maxCharacters) {
    return { kind: "over-limit", characters };
  }
  return { kind: "capture-and-append", keptLines };
}

function findingLineOf(detail: string): string {
  const [firstLine = "", ...laterLines] = detail.split(/\r\n|\r|\n/);
  if (hasRepair(firstLine)) return firstLine;
  const repairParts = laterLines
    .map((line) => splitRepair(line.trim()))
    .find((parts) => parts !== null && parts.problem === "");
  return repairParts === undefined || repairParts === null
    ? firstLine
    : refusalLine({ problem: firstLine, repair: repairParts.repair });
}

export function oneLineFinding(detail: string): string {
  const line = findingLineOf(detail);
  const codePoints = [...line];
  if (codePoints.length <= findingLineLimit || hasRepair(line)) {
    return line;
  }
  return `${codePoints.slice(0, findingLineLimit - 3).join("")}...`;
}

const ownerNoteWhatPrefix = "Kept from a hand edit to ";

const logSummaryLimit = 200;

export function ownerNoteWhatOf(heading: string): string {
  const headingLimit = logSummaryLimit - [...ownerNoteWhatPrefix].length - 1;
  const codePoints = [...heading].map((codePoint) =>
    hasWeeklyLogControlCharacter(codePoint) ? " " : codePoint,
  );
  const shown =
    codePoints.length <= headingLimit
      ? codePoints.join("")
      : `${codePoints.slice(0, headingLimit - 3).join("")}...`;
  return `${ownerNoteWhatPrefix}${shown}.`;
}

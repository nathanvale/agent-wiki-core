import { z } from "zod";
import {
  type RawWeeklyLogFields,
  type WeeklyLogFinding,
  type WeeklyLogRelativePath,
  hasWeeklyLogControlCharacter,
} from "../../rules.ts";
import { rowFinding } from "../fields/rules.ts";

const sealedRowTextSchema = z.string().brand<"SealedRowText">();

export type SealedRowText = z.infer<typeof sealedRowTextSchema>;

type RawRowLineResult =
  | {
      readonly ok: true;
      readonly raw: RawWeeklyLogFields;
      readonly sealedRowText: SealedRowText;
    }
  | {
      readonly ok: false;
      readonly finding: WeeklyLogFinding;
      readonly incrementExpectedId: boolean;
    };

function rawFieldsFromCells(
  cells: readonly string[],
): RawWeeklyLogFields | null {
  if (cells.length !== 12) return null;
  const [
    id,
    date,
    week,
    record,
    kind,
    what,
    event,
    evidence,
    refs,
    archetype,
    level,
    seal,
  ] = cells;
  if (
    id === undefined ||
    date === undefined ||
    week === undefined ||
    record === undefined ||
    kind === undefined ||
    what === undefined ||
    event === undefined ||
    evidence === undefined ||
    refs === undefined ||
    archetype === undefined ||
    level === undefined ||
    seal === undefined
  ) {
    return null;
  }
  return {
    id,
    date,
    week,
    record,
    kind,
    what,
    event,
    evidence,
    refs,
    archetype,
    level,
    seal,
  };
}

function rowShapeFailure(input: {
  readonly path: WeeklyLogRelativePath;
  readonly line: number;
  readonly message: string;
  readonly incrementExpectedId: boolean;
}): RawRowLineResult {
  return {
    ok: false,
    incrementExpectedId: input.incrementExpectedId,
    finding: rowFinding({
      path: input.path,
      line: input.line,
      kind: "log-row-shape",
      message: input.message,
    }),
  };
}

export function parseRawRowLine(input: {
  readonly rawLine: string;
  readonly path: WeeklyLogRelativePath;
  readonly line: number;
}): RawRowLineResult {
  const { rawLine, path, line } = input;
  if (rawLine === "") {
    return rowShapeFailure({
      path,
      line,
      message: "Empty row line.",
      incrementExpectedId: false,
    });
  }
  if (rawLine.includes("\r")) {
    return rowShapeFailure({
      path,
      line,
      message:
        "Carriage return characters are not allowed; use LF line endings.",
      incrementExpectedId: true,
    });
  }
  const cells = rawLine.split("\t");
  const raw = rawFieldsFromCells(cells);
  if (raw === null) {
    return rowShapeFailure({
      path,
      line,
      message: `Expected 12 tab-separated cells, found ${String(cells.length)}.`,
      incrementExpectedId: true,
    });
  }
  if (
    cells.some(
      (cell, index) => index !== 5 && hasWeeklyLogControlCharacter(cell),
    )
  ) {
    return rowShapeFailure({
      path,
      line,
      message: "Row contains a disallowed control character.",
      incrementExpectedId: true,
    });
  }
  const sealedRowText = sealedRowTextSchema.parse(
    cells.slice(0, 11).join("\t"),
  );
  return { ok: true, raw, sealedRowText };
}

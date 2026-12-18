import { indexRowsByRecord } from "../../../audit/rules.ts";
import { isOwnerLogRow } from "../../../kind-rules/rules.ts";
import {
  type LogRowId,
  type WeeklyLogRow,
  isOwnerLogKind,
} from "../../../rules.ts";
import { refusalLine } from "../../../../../shared/refusal-line.ts";

export type UnattendedRowFindingKind =
  | "owner-kind-unattended"
  | "next-time-unattended"
  | "pushed-evidence-missing";

type UnattendedRowFinding = {
  readonly check: "draft-audit";
  readonly kind: UnattendedRowFindingKind;
  readonly line: number;
  readonly detail: string;
};

const acceptingRowDetail = refusalLine({
  problem: "This row accepts a suggestion, which makes it an owner-kind row.",
  repair: "append it with the owner present.",
});

const nextTimeDetail = refusalLine({
  problem:
    'Row kind "next-time" is something for the owner to raise or do, not an event or a fact.',
  repair: "write it as a suggestion, or append it with the owner present.",
});

const pushedEvidenceDetail = refusalLine({
  problem:
    "A row appended in unattended mode must cite pushed evidence that is not the owner's own words.",
  repair: "cite the pushed item, or append it with the owner present.",
});

const emptyRowsById: ReadonlyMap<LogRowId, WeeklyLogRow> = new Map();

function ownerKindDetail(row: WeeklyLogRow): string {
  return isOwnerLogKind(row.kind)
    ? refusalLine({
        problem: `Row kind "${row.kind.name}" is an owner kind.`,
        repair:
          "write it as a suggestion, or append it with the owner present.",
      })
    : acceptingRowDetail;
}

function citesPushedEvidence(
  row: WeeklyLogRow,
  heldSourceLocators: ReadonlySet<string>,
  excludedSources: ReadonlySet<string>,
): boolean {
  return row.evidence.some(
    (entry) =>
      entry.kind === "locator" &&
      heldSourceLocators.has(entry.raw) &&
      !excludedSources.has(entry.source),
  );
}

export function unattendedRowFindings(input: {
  readonly rows: readonly WeeklyLogRow[];
  readonly existingRows: readonly WeeklyLogRow[];
  readonly heldSourceLocators: ReadonlySet<string>;
  readonly excludedSources: ReadonlySet<string>;
}): readonly UnattendedRowFinding[] {
  const { rowsByIdByRecord } = indexRowsByRecord([
    ...input.existingRows,
    ...input.rows,
  ]);
  return input.rows.flatMap((row): readonly UnattendedRowFinding[] => {
    const rowsById = rowsByIdByRecord.get(row.record) ?? emptyRowsById;
    const findingOf = (
      kind: UnattendedRowFindingKind,
      detail: string,
    ): UnattendedRowFinding => ({
      check: "draft-audit",
      kind,
      line: row.line,
      detail,
    });
    return [
      ...(isOwnerLogRow({ row, rowsById })
        ? [findingOf("owner-kind-unattended", ownerKindDetail(row))]
        : []),
      ...(row.kind.kind === "core" && row.kind.name === "next-time"
        ? [findingOf("next-time-unattended", nextTimeDetail)]
        : []),
      ...(citesPushedEvidence(
        row,
        input.heldSourceLocators,
        input.excludedSources,
      )
        ? []
        : [findingOf("pushed-evidence-missing", pushedEvidenceDetail)]),
    ];
  });
}

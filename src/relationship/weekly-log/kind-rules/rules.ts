import { withoutContactValues } from "../../../contact-values/rules.ts";
import type { ArchetypeTable } from "../../archetypes/table/rules.ts";
import type { ArchetypeName } from "../../archetypes/table/text/rules.ts";
import {
  type LogRowId,
  type WeeklyLogFinding,
  type WeeklyLogRow,
  isOwnerLogKind,
  logRowNumberOf,
  openableLogKinds,
  parseLogKind,
} from "../rules.ts";
import { refusalLine } from "../../../shared/refusal-line.ts";

const openableLogKindSet: ReadonlySet<string> = new Set(openableLogKinds);

const disallowedSuggestionKinds: ReadonlySet<string> = new Set([
  "suggestion",
  "done",
  "correction",
  "pattern-confirmed",
  "pattern-dismissed",
  "owner-note",
]);

export function parseSuggestionKind(what: string): string | null {
  const separator = what.indexOf(": ");
  if (separator <= 0) return null;
  const proposed = what.slice(0, separator);
  return proposed.trim() === "" ? null : proposed;
}

export function isOwnerLogRow(input: {
  readonly row: WeeklyLogRow;
  readonly rowsById: ReadonlyMap<LogRowId, WeeklyLogRow>;
}): boolean {
  if (isOwnerLogKind(input.row.kind)) return true;
  for (const refId of input.row.refs) {
    const target = input.rowsById.get(refId);
    if (
      target !== undefined &&
      target.record === input.row.record &&
      target.kind.kind === "core" &&
      target.kind.name === "suggestion" &&
      parseSuggestionKind(target.what) === input.row.kind.name
    ) {
      return true;
    }
  }
  return false;
}

function isActiveArchetypeKind(input: {
  readonly proposed: string;
  readonly archetypeTable: ArchetypeTable | null;
  readonly activeArchetypes: ReadonlySet<ArchetypeName>;
}): boolean {
  if (input.archetypeTable === null) return false;
  for (const archetypeName of input.activeArchetypes) {
    const entry = input.archetypeTable.archetypes.get(archetypeName);
    if (entry === undefined) continue;
    if (entry.kinds.some((item) => item.name === input.proposed)) {
      return true;
    }
  }
  return false;
}

function nextTimeFindings(row: WeeklyLogRow): readonly WeeklyLogFinding[] {
  if (row.eventDate.kind === "none") return [];
  return [
    {
      path: row.file,
      line: row.line,
      kind: "next-time-dated",
      detail: refusalLine({
        problem: `${row.file}:${String(row.line)}: Row "${row.id}" is a next-time note and never holds a copied date.`,
        repair: 'set the event cell to "-".',
      }),
    },
  ];
}

function doneRefFindings(
  row: WeeklyLogRow,
  rowsById: ReadonlyMap<LogRowId, WeeklyLogRow>,
): readonly WeeklyLogFinding[] {
  const findings: WeeklyLogFinding[] = [];
  const currentNumber = logRowNumberOf(row.id);
  for (const refId of row.refs) {
    const target = rowsById.get(refId);
    const targetNumber =
      target === undefined ? null : logRowNumberOf(target.id);
    if (
      target === undefined ||
      currentNumber === null ||
      targetNumber === null ||
      targetNumber >= currentNumber
    ) {
      findings.push({
        path: row.file,
        line: row.line,
        kind: "done-refs",
        detail: refusalLine({
          problem: `${row.file}:${String(row.line)}: Done row "${row.id}" references "${refId}", which does not resolve to an earlier row for record "${row.record}".`,
          repair: `cite an earlier open row ID (next-time, commitment, plan, booking, or care) for record "${row.record}".`,
        }),
      });
      continue;
    }
    if (target.record !== row.record) {
      findings.push({
        path: row.file,
        line: row.line,
        kind: "done-refs",
        detail: refusalLine({
          problem: `${row.file}:${String(row.line)}: Done row "${row.id}" references "${refId}", which belongs to record "${target.record}", not "${row.record}".`,
          repair: `cite an earlier open row ID for record "${row.record}".`,
        }),
      });
      continue;
    }
    if (
      target.kind.kind !== "core" ||
      !openableLogKindSet.has(target.kind.name)
    ) {
      findings.push({
        path: row.file,
        line: row.line,
        kind: "done-refs",
        detail: refusalLine({
          problem: `${row.file}:${String(row.line)}: Done row "${row.id}" references "${refId}" of kind "${target.kind.name}", which cannot be closed by done.`,
          repair: `cite an earlier row of kind next-time, commitment, plan, booking, or care for record "${row.record}".`,
        }),
      });
    }
  }
  return findings;
}

function suggestionFindings(input: {
  readonly row: WeeklyLogRow;
  readonly archetypeTable: ArchetypeTable | null;
  readonly activeArchetypes: ReadonlySet<ArchetypeName>;
}): readonly WeeklyLogFinding[] {
  const { row, archetypeTable, activeArchetypes } = input;
  const proposed = parseSuggestionKind(row.what);
  if (proposed === null) {
    return [
      {
        path: row.file,
        line: row.line,
        kind: "suggestion-kind",
        detail: refusalLine({
          problem: `${row.file}:${String(row.line)}: Suggestion row "${row.id}" must open with "<proposed-kind>: ".`,
          repair: `prefix the summary with "<proposed-kind>: " naming a core log kind or an archetype kind active on record "${row.record}".`,
        }),
      },
    ];
  }
  if (disallowedSuggestionKinds.has(proposed)) {
    return [
      {
        path: row.file,
        line: row.line,
        kind: "suggestion-kind",
        detail: refusalLine({
          problem: `${row.file}:${String(row.line)}: Suggestion row "${row.id}" cannot propose "${proposed}".`,
          repair:
            "propose a core log kind or active archetype kind other than suggestion, done, correction, pattern-confirmed, pattern-dismissed, or owner-note.",
        }),
      },
    ];
  }
  const validCore = parseLogKind(proposed) !== null;
  const validArchetype = isActiveArchetypeKind({
    proposed,
    archetypeTable,
    activeArchetypes,
  });
  if (validCore || validArchetype) return [];
  const safeProposed = withoutContactValues(proposed, { mode: "strict" });
  return [
    {
      path: row.file,
      line: row.line,
      kind: "suggestion-kind",
      detail: refusalLine({
        problem: `${row.file}:${String(row.line)}: Suggestion row "${row.id}" proposes "${safeProposed}", which is neither a core log kind nor an active archetype kind for record "${row.record}".`,
        repair: `prefix the summary with a valid core log kind or an archetype kind active on record "${row.record}".`,
      }),
    },
  ];
}

export function kindRuleFindings(input: {
  readonly row: WeeklyLogRow;
  readonly rowsById: ReadonlyMap<LogRowId, WeeklyLogRow>;
  readonly archetypeTable: ArchetypeTable | null;
  readonly activeArchetypes: ReadonlySet<ArchetypeName>;
}): readonly WeeklyLogFinding[] {
  if (input.row.kind.kind !== "core") return [];
  const kindName = input.row.kind.name;
  if (kindName === "next-time") return nextTimeFindings(input.row);
  if (kindName === "done") return doneRefFindings(input.row, input.rowsById);
  if (kindName === "suggestion") return suggestionFindings(input);
  return [];
}

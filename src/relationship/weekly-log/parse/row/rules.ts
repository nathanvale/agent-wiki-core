import type { RecordId } from "../../../../note-surface/rules.ts";
import type {
  LocalDay,
  LogWeek,
  WeeklyLogFileKey,
} from "../../../../shared/local-day/rules.ts";
import {
  type ResolvedLogKind,
  resolveLogKind,
} from "../../../archetypes/log-kinds/rules.ts";
import type { ArchetypeTableState } from "../../../archetypes/table/rules.ts";
import {
  parseArchetypeKindName,
  parseArchetypeName,
} from "../../../archetypes/table/text/rules.ts";
import type {
  LogEventDate,
  LogRowArchetype,
  LogRowId,
  LogRowPrivacyLevel,
  LogRowSeal,
  LogRowSummaryText,
  WeeklyLogEvidenceEntry,
  WeeklyLogFinding,
  WeeklyLogRelativePath,
  WeeklyLogRow,
} from "../../rules.ts";
import { type parseRowEvidenceField, rowFinding } from "../fields/rules.ts";
import { refusalLine } from "../../../../shared/refusal-line.ts";

type OkResolvedLogKind = Extract<ResolvedLogKind, { readonly ok: true }>;

function kindFailureMessage(
  rawKind: string,
  archetype: LogRowArchetype,
  reason: Extract<ResolvedLogKind, { readonly ok: false }>["reason"],
): string {
  switch (reason) {
    case "archetype-kind-requires-archetype":
      return refusalLine({
        problem: `Log kind "${rawKind}" belongs to an archetype and cannot be used with archetype '-'.`,
        repair: `set the archetype column to the archetype that declares "${rawKind}", or use a core log kind.`,
      });
    case "kind-not-defined-by-archetype":
      return archetype.kind === "named"
        ? refusalLine({
            problem: `Archetype "${archetype.name}" does not define log kind "${rawKind}".`,
            repair: `use a log kind declared by "${archetype.name}" in archetypes.json, or set archetype to '-' for a core log kind.`,
          })
        : "Unknown log kind.";
    case "unknown-archetype":
      return archetype.kind === "named"
        ? refusalLine({
            problem: `Archetype "${archetype.name}" is not declared in archetypes.json, so log kind "${rawKind}" cannot be resolved.`,
            repair: `declare "${archetype.name}" in archetypes.json or use a declared archetype.`,
          })
        : refusalLine({
            problem: "Unknown archetype in archetypes.json.",
            repair: "declare the archetype in archetypes.json or use '-'.",
          });
    case "unknown-kind":
      return "Unknown log kind.";
    default: {
      const unhandled: never = reason;
      return unhandled;
    }
  }
}

export function parseRowArchetypeField(input: {
  readonly rawArchetype: string;
  readonly tableState: ArchetypeTableState;
  readonly path: WeeklyLogRelativePath;
  readonly line: number;
}): {
  readonly archetype: LogRowArchetype | null;
  readonly findings: readonly WeeklyLogFinding[];
} {
  const { rawArchetype, tableState, path, line } = input;
  if (rawArchetype === "-") {
    return { archetype: { kind: "core" }, findings: [] };
  }
  if (tableState.kind === "absent") {
    return {
      archetype: null,
      findings: [
        rowFinding({
          path,
          line,
          kind: "log-row-archetype",
          message: "Archetype cell must be '-'.",
        }),
      ],
    };
  }
  const parsedName = parseArchetypeName(rawArchetype);
  if (tableState.kind === "invalid") {
    if (parsedName === null) {
      return {
        archetype: null,
        findings: [
          rowFinding({
            path,
            line,
            kind: "log-row-archetype",
            message:
              "Invalid archetype cell; expected '-' or an archetype name from archetypes.json.",
          }),
        ],
      };
    }
    return { archetype: { kind: "named", name: parsedName }, findings: [] };
  }
  if (parsedName === null || !tableState.table.archetypes.has(parsedName)) {
    return {
      archetype: null,
      findings: [
        rowFinding({
          path,
          line,
          kind: "log-row-archetype",
          message:
            parsedName === null
              ? "Invalid archetype cell; expected '-' or an archetype name from archetypes.json."
              : `Archetype "${parsedName}" is not declared in archetypes.json.`,
        }),
      ],
    };
  }
  return { archetype: { kind: "named", name: parsedName }, findings: [] };
}

export function parseRowKindField(input: {
  readonly rawKind: string;
  readonly archetype: LogRowArchetype | null;
  readonly tableState: ArchetypeTableState;
  readonly path: WeeklyLogRelativePath;
  readonly line: number;
}): {
  readonly resolved: OkResolvedLogKind | null;
  readonly findings: readonly WeeklyLogFinding[];
} {
  if (input.archetype === null) {
    return { resolved: null, findings: [] };
  }
  if (input.tableState.kind === "invalid" && input.archetype.kind === "named") {
    const parsedKind = parseArchetypeKindName(input.rawKind);
    if (parsedKind !== null) {
      return {
        resolved: {
          ok: true,
          kind: { kind: "archetype", name: parsedKind },
          requiresRefs: false,
          ownerKind: false,
        },
        findings: [],
      };
    }
    return {
      resolved: null,
      findings: [
        rowFinding({
          path: input.path,
          line: input.line,
          kind: "log-row-kind",
          message: "Unknown log kind.",
        }),
      ],
    };
  }
  const resolved = resolveLogKind({
    rawKind: input.rawKind,
    archetype: input.archetype,
    table: input.tableState.kind === "valid" ? input.tableState.table : null,
  });
  if (resolved.ok) return { resolved, findings: [] };
  return {
    resolved: null,
    findings: [
      rowFinding({
        path: input.path,
        line: input.line,
        kind: "log-row-kind",
        message: kindFailureMessage(
          input.rawKind,
          input.archetype,
          resolved.reason,
        ),
      }),
    ],
  };
}

function buildWeeklyLogRow(input: {
  readonly id: LogRowId;
  readonly date: LocalDay;
  readonly week: LogWeek;
  readonly record: RecordId;
  readonly resolvedKind: OkResolvedLogKind;
  readonly what: LogRowSummaryText;
  readonly eventDate: LogEventDate;
  readonly evidence: readonly [
    WeeklyLogEvidenceEntry,
    ...WeeklyLogEvidenceEntry[],
  ];
  readonly refs: readonly LogRowId[];
  readonly archetype: LogRowArchetype;
  readonly level: LogRowPrivacyLevel;
  readonly seal: LogRowSeal;
  readonly file: WeeklyLogRelativePath;
  readonly fileKey: WeeklyLogFileKey;
  readonly line: number;
}): WeeklyLogRow | null {
  const base = {
    id: input.id,
    date: input.date,
    week: input.week,
    record: input.record,
    what: input.what,
    eventDate: input.eventDate,
    evidence: input.evidence,
    archetype: input.archetype,
    level: input.level,
    seal: input.seal,
    file: input.file,
    fileKey: input.fileKey,
    line: input.line,
  };
  if (input.resolvedKind.requiresRefs) {
    const [firstRef, ...restRefs] = input.refs;
    if (firstRef === undefined) return null;
    return {
      ...base,
      kind: input.resolvedKind.kind,
      refs: [firstRef, ...restRefs],
    };
  }
  return {
    ...base,
    kind: input.resolvedKind.kind,
    refs: input.refs,
  };
}

export function buildWeeklyLogRowFromParsed(input: {
  readonly id: LogRowId | null;
  readonly date: LocalDay | null;
  readonly week: LogWeek | null;
  readonly record: RecordId | null;
  readonly resolvedKind: OkResolvedLogKind | null;
  readonly what: LogRowSummaryText | null;
  readonly eventDate: LogEventDate | null;
  readonly evidence: ReturnType<typeof parseRowEvidenceField>;
  readonly refs: readonly LogRowId[];
  readonly archetype: LogRowArchetype | null;
  readonly level: LogRowPrivacyLevel | null;
  readonly seal: LogRowSeal;
  readonly file: WeeklyLogRelativePath;
  readonly fileKey: WeeklyLogFileKey;
  readonly line: number;
}): WeeklyLogRow | null {
  if (
    input.id === null ||
    input.date === null ||
    input.week === null ||
    input.record === null ||
    input.resolvedKind === null ||
    input.what === null ||
    input.eventDate === null ||
    input.archetype === null ||
    input.level === null ||
    !input.evidence.ok
  ) {
    return null;
  }
  return buildWeeklyLogRow({
    id: input.id,
    date: input.date,
    week: input.week,
    record: input.record,
    resolvedKind: input.resolvedKind,
    what: input.what,
    eventDate: input.eventDate,
    evidence: input.evidence.entries,
    refs: input.refs,
    archetype: input.archetype,
    level: input.level,
    seal: input.seal,
    file: input.file,
    fileKey: input.fileKey,
    line: input.line,
  });
}

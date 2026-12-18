import {
  formatBoundedFindingsRefusal,
  singleLine,
} from "../../../shared/text/rules.ts";
import { chapterRepairPlainLines } from "../repair/rules.ts";
import {
  hasRepair,
  refusalLine,
  repairLine,
} from "../../../shared/refusal-line.ts";

const maxRefusalMessageCharacters = 1800;

function readStringField(
  record: ReadonlyMap<string, unknown>,
  key: string,
): string | null {
  const field = record.get(key);
  return typeof field === "string" ? field : null;
}

function writtenPlainLines(
  record: ReadonlyMap<string, unknown>,
): readonly string[] {
  const rawHeadings = record.get("headingsWritten");
  const lines = Array.isArray(rawHeadings)
    ? rawHeadings.flatMap((h) =>
        typeof h === "string" ? [`  written: ${h}`] : [],
      )
    : [];
  const chapterKey = readStringField(record, "chapterKey");
  const location = readStringField(record, "location") ?? "note";
  if (chapterKey === null) {
    return [...lines, "Chapter: none", `Location: ${location}`];
  }
  return [...lines, `Chapter: ${chapterKey} (${location})`];
}

function hasExplicitRepairAction(detail: string): boolean {
  return (
    hasRepair(detail) ||
    /(?:^|[\s.])Run: /.test(detail) ||
    detail.includes("Put back what the command wrote.") ||
    detail.includes("Remove it and run:")
  );
}

function findingDetailWithRepair(detail: string, kind: string): string {
  if (hasExplicitRepairAction(detail)) return detail;
  const trimmed = detail.trimEnd();
  const punctuated = /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
  return refusalLine({
    problem: `${punctuated}`,
    repair: `fix the ${kind} finding in the draft and run chapter apply again.`,
  });
}

function findingPlainLines(findings: readonly unknown[]): readonly string[] {
  return findings.flatMap((entry) => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      return [];
    }
    const finding = new Map<string, unknown>(Object.entries(entry));
    const kind = readStringField(finding, "kind");
    const detail = readStringField(finding, "detail");
    const line = finding.get("line");
    if (kind === null || detail === null) return [];
    const text = singleLine(findingDetailWithRepair(detail, kind));
    const prefix = typeof line === "number" ? `- line ${String(line)}` : "-";
    return [`${prefix} (${kind}): ${text}`];
  });
}

export function findingsRefusalText(
  prefix: string,
  findings: readonly unknown[],
  fallback: string,
): string {
  const parts = findingPlainLines(findings).map(singleLine);
  if (parts.length === 0) return singleLine(fallback);
  return formatBoundedFindingsRefusal({
    prefix: `${singleLine(prefix)}: `,
    parts,
    maxCharacters: maxRefusalMessageCharacters,
    fullSuffix: "",
    truncatedSuffix: ".",
    emptyOmittedRepair: repairLine("run with --json to inspect every finding."),
  });
}

function faultPlainLines(value: unknown): readonly string[] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return [];
  }
  const fault = new Map<string, unknown>(Object.entries(value));
  const kind = readStringField(fault, "kind");
  const repair = readStringField(fault, "repair");
  if (kind === null || repair === null) return [];
  const repairText = hasRepair(repair) ? repair : repairLine(repair);
  return [`- (${kind}): ${repairText}`];
}

function supersededPlainLines(
  superseded: readonly string[] | undefined,
): readonly string[] {
  if (!Array.isArray(superseded)) return [];
  const ids = superseded.flatMap((id) =>
    typeof id === "string" && id !== "" ? [id] : [],
  );
  if (ids.length === 0) return [];
  return [
    `Closed earlier unfinished run${ids.length === 1 ? "" : "s"}: ${ids.join(", ")}.`,
  ];
}

export function chapterApplyPlainLines(envelope: {
  readonly result: {
    readonly data: unknown;
    readonly superseded?: readonly string[];
  };
}): readonly string[] {
  const prefixLines = supersededPlainLines(envelope.result.superseded);
  const data = envelope.result.data;
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return prefixLines;
  }
  const record = new Map<string, unknown>(Object.entries(data));
  const status = record.get("status");
  const findings = record.get("findings");
  const carriedFindings = Array.isArray(findings)
    ? findingPlainLines(findings)
    : [];
  if (status === "unchanged") {
    return [
      ...prefixLines,
      `No changes written (${readStringField(record, "location") ?? "note"}).`,
      ...carriedFindings,
    ];
  }
  if (status === "written") {
    return [...prefixLines, ...writtenPlainLines(record), ...carriedFindings];
  }
  if (status === "repaired") {
    return [...prefixLines, ...chapterRepairPlainLines(record)];
  }
  if (Array.isArray(findings)) {
    return [...prefixLines, ...carriedFindings];
  }
  return [...prefixLines, ...faultPlainLines(record.get("fault"))];
}

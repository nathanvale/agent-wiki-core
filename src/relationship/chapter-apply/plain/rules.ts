import { chapterRepairPlainLines } from "../repair/rules.ts";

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

function findingDetailWithRepair(detail: string, kind: string): string {
  if (detail.includes("Repair:")) return detail;
  const trimmed = detail.trimEnd();
  const punctuated = /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
  return `${punctuated} Repair: fix the ${kind} finding in the draft and run chapter apply again.`;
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
    const text = findingDetailWithRepair(detail, kind);
    const prefix = typeof line === "number" ? `- line ${String(line)}` : "-";
    return [`${prefix} (${kind}): ${text}`];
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
  const repairText = repair.includes("Repair:") ? repair : `Repair: ${repair}`;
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
  if (status === "unchanged") {
    return [
      ...prefixLines,
      `No changes written (${readStringField(record, "location") ?? "note"}).`,
    ];
  }
  if (status === "written") {
    return [...prefixLines, ...writtenPlainLines(record)];
  }
  if (status === "repaired") {
    return [...prefixLines, ...chapterRepairPlainLines(record)];
  }
  const findings = record.get("findings");
  if (Array.isArray(findings)) {
    return [...prefixLines, ...findingPlainLines(findings)];
  }
  return [...prefixLines, ...faultPlainLines(record.get("fault"))];
}

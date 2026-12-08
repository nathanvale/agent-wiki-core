import { singleLine } from "../../../../shared/text/rules.ts";
import {
  readPlainRecord,
  readPlainStringField,
} from "../../../chapter-plan/plain/rules.ts";

function readIntegerField(
  record: Record<string, unknown>,
  key: string,
): number | null {
  const value = record[key];
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

function readStringArray(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) =>
    typeof entry === "string" && entry !== "" ? [entry] : [],
  );
}

function supersededPlainLines(
  superseded: readonly string[] | undefined,
): readonly string[] {
  const ids = readStringArray(superseded);
  if (ids.length === 0) return [];
  return [
    `Closed earlier unfinished run${ids.length === 1 ? "" : "s"}: ${ids.join(", ")}.`,
  ];
}

function formatApplyFindingLine(raw: unknown): string | null {
  const entry = readPlainRecord(raw);
  if (entry === null) return null;
  const check = readPlainStringField(entry, "check");
  const kind = readPlainStringField(entry, "kind");
  const detail = readPlainStringField(entry, "detail");
  if (check === null || kind === null || detail === null) return null;
  const path = readPlainStringField(entry, "path");
  const line = readIntegerField(entry, "line");
  const text = singleLine(detail);
  if (path !== null && line !== null) {
    return `- ${path}:${String(line)} [${check}/${kind}]: ${text}`;
  }
  if (path !== null) {
    return `- ${path} [${check}/${kind}]: ${text}`;
  }
  if (line !== null) {
    return `- line ${String(line)} [${check}/${kind}]: ${text}`;
  }
  return `- [${check}/${kind}]: ${text}`;
}

export function weeklyLogApplyPlainLines(envelope: {
  readonly result: {
    readonly data: unknown;
    readonly superseded?: readonly string[];
  };
}): readonly string[] {
  const prefixLines = supersededPlainLines(envelope.result.superseded);
  const data = readPlainRecord(envelope.result.data);
  if (data === null) return prefixLines;
  const status = readPlainStringField(data, "status");
  const file = readPlainStringField(data, "file");
  if (status === "unchanged") {
    return [
      ...prefixLines,
      `No changes written${file === null ? "" : ` (${file})`}.`,
    ];
  }
  if (status === "written") {
    const rowIds = readStringArray(data["rowIds"]);
    return [
      ...prefixLines,
      ...(file === null ? [] : [`File: ${file}`]),
      ...(rowIds.length === 0 ? [] : [`Appended rows: ${rowIds.join(", ")}`]),
    ];
  }
  const rawFindings = data["findings"];
  if (Array.isArray(rawFindings)) {
    const lines = rawFindings.flatMap((entry) => {
      const formatted = formatApplyFindingLine(entry);
      return formatted === null ? [] : [formatted];
    });
    return [...prefixLines, ...lines];
  }
  return prefixLines;
}

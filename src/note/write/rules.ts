import type { Family, FamilyTable } from "../../family-table/rules.ts";
import {
  checkPersonSummaryFirstWord,
  firstWordOfPath,
} from "../../note-contract/header/rules.ts";

export function initialSummaryFor(
  title: string,
  path: string,
  family: Family,
  table: FamilyTable,
): string {
  let summary = title.trim();
  if (
    checkPersonSummaryFirstWord({ path, headerFields: { summary } }, family)
      .length > 0
  ) {
    const expected = firstWordOfPath(path);
    if (expected !== "") {
      const lower = summary.toLowerCase();
      if (
        lower.startsWith(expected) &&
        /^[-_]/.test(summary.slice(expected.length))
      ) {
        summary =
          `${summary.slice(0, expected.length)} ${summary.slice(expected.length).replace(/^[-_]+/, "")}`.trimEnd();
      } else {
        summary = `${expected}: ${summary}`;
      }
    }
  }
  if (
    table.summaryMaxLength !== null &&
    summary.length > table.summaryMaxLength
  ) {
    return summary.slice(0, table.summaryMaxLength).trimEnd();
  }
  return summary;
}

function ownString(record: object, key: string): string | undefined {
  if (!Object.hasOwn(record, key)) return undefined;
  const value: unknown = Reflect.get(record, key);
  return typeof value === "string" ? value : undefined;
}

export function noteWritePlainLines(
  envelope: { readonly result: { readonly data: unknown } },
  requireSourcePath: boolean,
): readonly string[] {
  const data = envelope.result.data;
  if (typeof data !== "object" || data === null) {
    throw new Error("Fall back to default kernel plain output.");
  }
  const status = ownString(data, "status");
  const family = ownString(data, "family");
  const title = ownString(data, "title");
  const path = ownString(data, "path");
  const sourcePath = ownString(data, "sourcePath");
  if (
    status === undefined ||
    family === undefined ||
    title === undefined ||
    path === undefined ||
    (requireSourcePath && sourcePath === undefined)
  ) {
    throw new Error("Fall back to default kernel plain output.");
  }
  const variant = ownString(data, "variant");
  const recordId = ownString(data, "recordId");
  return [
    `Status: ${status}`,
    `Family: ${family}`,
    ...(variant === undefined ? [] : [`Variant: ${variant}`]),
    `Title: ${title}`,
    ...(sourcePath === undefined ? [] : [`From: ${sourcePath}`]),
    `Path: ${path}`,
    ...(recordId === undefined ? [] : [`Record ID: ${recordId}`]),
  ];
}

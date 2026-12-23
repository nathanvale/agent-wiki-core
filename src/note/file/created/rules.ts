import { localDayOf } from "../../../shared/local-day/rules.ts";
import { refusalLine } from "../../../shared/refusal-line.ts";
import { isRealIsoDay } from "../../../shared/rules.ts";
import { hasHeaderValue } from "../header/rules.ts";

export type CreatedDateSource = "created" | "date" | "file-name" | "today";

type ResolvedUnfiledCreated =
  | {
      readonly ok: true;
      readonly created: string;
      readonly createdFrom: CreatedDateSource;
    }
  | { readonly ok: false; readonly message: string };

const leadingFileNameDatePattern = /^(\d{4}-\d{2}-\d{2})(?:$|[-_ ])/;

function refused(
  problem: string,
  repair: string,
): { readonly ok: false; readonly message: string } {
  return { ok: false, message: refusalLine({ problem, repair }) };
}

function isoDayFromHeaderValue(value: unknown): string | null {
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) return null;
    const day = localDayOf(value, "UTC");
    return isRealIsoDay(day) ? day : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    return isRealIsoDay(trimmed) ? trimmed : null;
  }
  return null;
}

function isoDayFromFileName(sourcePath: string, today: string): string | null {
  const slash = sourcePath.lastIndexOf("/");
  const fileName = slash === -1 ? sourcePath : sourcePath.slice(slash + 1);
  const stem = fileName.replace(/\.md$/i, "");
  const matched = leadingFileNameDatePattern.exec(stem);
  const candidate = matched?.[1];
  if (candidate === undefined) return null;
  return isRealIsoDay(candidate) && candidate <= today ? candidate : null;
}

export function resolveUnfiledCreated(
  note: {
    readonly sourcePath: string;
    readonly created: string | null;
    readonly headerFields: Readonly<Record<string, unknown>>;
  },
  today: string,
): ResolvedUnfiledCreated {
  if (hasHeaderValue(note.headerFields, "created") && note.created === null) {
    return refused(
      `Unfiled note "${note.sourcePath}" has an invalid created header field.`,
      `set created to a real ISO date (YYYY-MM-DD) or remove it in ${note.sourcePath}, then run note file again.`,
    );
  }
  if (note.created !== null) {
    return { ok: true, created: note.created, createdFrom: "created" };
  }
  if (hasHeaderValue(note.headerFields, "date")) {
    const parsedDate = isoDayFromHeaderValue(note.headerFields["date"]);
    if (parsedDate === null) {
      return refused(
        `Unfiled note "${note.sourcePath}" has an invalid date header field.`,
        `set date to a real ISO date (YYYY-MM-DD) or remove it in ${note.sourcePath}, then run note file again.`,
      );
    }
    if (parsedDate > today) {
      return refused(
        `Unfiled note "${note.sourcePath}" has a future date header field "${parsedDate}" (after ${today}).`,
        `set date to ${today} or earlier, or remove it in ${note.sourcePath}, then run note file again.`,
      );
    }
    return { ok: true, created: parsedDate, createdFrom: "date" };
  }
  const fileNameDate = isoDayFromFileName(note.sourcePath, today);
  if (fileNameDate !== null) {
    return { ok: true, created: fileNameDate, createdFrom: "file-name" };
  }
  return { ok: true, created: today, createdFrom: "today" };
}

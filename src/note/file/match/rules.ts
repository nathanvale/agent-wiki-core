import type { FamilyTable } from "../../../family-table/rules.ts";
import { selectFamily } from "../../../family/template/rules.ts";
import { noteNameFromTitle } from "../../../note-name/rules.ts";
import { localDayOf } from "../../../shared/local-day/rules.ts";
import { isRealIsoDay } from "../../../shared/rules.ts";
import { resolveUnfiledCreated } from "../created/rules.ts";
import { hasHeaderValue } from "../header/rules.ts";
import { planNoteFile } from "../rules.ts";
import type { NoteFilePlan, NoteFileRequest } from "../rules.ts";

function createdUsesToday(request: NoteFileRequest): boolean {
  const outcome = resolveUnfiledCreated(request.note, request.date);
  return outcome.ok && outcome.createdFrom === "today";
}

const isoDayPattern = /\d{4}-\d{2}-\d{2}/g;

function addEarlierDay(day: string, runDate: string, days: Set<string>): void {
  if (day < runDate && isRealIsoDay(day)) {
    days.add(day);
  }
}

function collectEarlierDaysFromValue(
  value: unknown,
  runDate: string,
  days: Set<string>,
): void {
  if (typeof value === "string") {
    for (const match of value.matchAll(isoDayPattern)) {
      addEarlierDay(match[0], runDate, days);
    }
    return;
  }
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    addEarlierDay(localDayOf(value, "UTC"), runDate, days);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectEarlierDaysFromValue(item, runDate, days);
    }
    return;
  }
  if (typeof value === "object" && value !== null) {
    for (const item of Object.values(value)) {
      collectEarlierDaysFromValue(item, runDate, days);
    }
  }
}

function existingNoteDates(
  table: FamilyTable,
  request: NoteFileRequest,
  existingCreated: string | null,
  existingHeaderFields: Readonly<Record<string, unknown>>,
): readonly string[] {
  const days = new Set<string>();
  if (
    createdUsesToday(request) &&
    existingCreated !== null &&
    existingCreated < request.date &&
    isRealIsoDay(existingCreated)
  ) {
    days.add(existingCreated);
  }
  const selectedFamily = selectFamily(table, request.family);
  if (selectedFamily.ok) {
    for (const field of selectedFamily.family.familyFields) {
      if (
        hasHeaderValue(request.note.headerFields, field.name) ||
        field.required === false ||
        field.value === undefined ||
        !field.value.includes("{{date}}")
      ) {
        continue;
      }
      collectEarlierDaysFromValue(
        existingHeaderFields[field.name],
        request.date,
        days,
      );
    }
  }
  return [...days];
}

function matchPlanForEarlierDay(input: {
  readonly table: FamilyTable;
  readonly request: NoteFileRequest;
  readonly expectedPath: string;
  readonly earlierDate: string;
  readonly existingText: string;
}): NoteFilePlan | null {
  if (
    input.earlierDate >= input.request.date ||
    !isRealIsoDay(input.earlierDate)
  ) {
    return null;
  }
  const earlierPlanned = planNoteFile(input.table, {
    ...input.request,
    date: input.earlierDate,
  });
  if (
    earlierPlanned.ok &&
    earlierPlanned.plan.path === input.expectedPath &&
    earlierPlanned.plan.content === input.existingText
  ) {
    return earlierPlanned.plan;
  }
  return null;
}

export function matchExistingNoteFilePlan(input: {
  readonly table: FamilyTable;
  readonly request: NoteFileRequest;
  readonly plan: NoteFilePlan;
  readonly existingText: string;
  readonly existingCreated: string | null;
  readonly existingHeaderFields: Readonly<Record<string, unknown>>;
}): NoteFilePlan {
  const candidateDays = existingNoteDates(
    input.table,
    input.request,
    input.existingCreated,
    input.existingHeaderFields,
  );
  for (const earlierDate of candidateDays) {
    const matched = matchPlanForEarlierDay({
      table: input.table,
      request: input.request,
      expectedPath: input.plan.path,
      earlierDate,
      existingText: input.existingText,
    });
    if (matched !== null) return matched;
  }
  return input.plan;
}

export function earlierDayNoteFileFolder(
  table: FamilyTable,
  request: NoteFileRequest,
  plan: NoteFilePlan,
): { readonly folder: string; readonly noteName: string } | null {
  if (!createdUsesToday(request)) return null;
  const selectedFamily = selectFamily(table, request.family);
  if (!selectedFamily.ok) return null;
  const noteNames = selectedFamily.family.noteNames ?? table.noteNames;
  if (noteNames !== "dated-title") return null;
  const noteName = noteNameFromTitle(plan.title);
  if (noteName === "") return null;
  const lastSlash = plan.path.lastIndexOf("/");
  const folder = lastSlash === -1 ? "" : plan.path.slice(0, lastSlash + 1);
  return { folder, noteName };
}

function leadingEarlierDay(noteName: string, runDate: string): string | null {
  const day =
    noteName.length === 10
      ? noteName
      : noteName[10] === "-"
        ? noteName.slice(0, 10)
        : null;
  return day !== null && isRealIsoDay(day) && day < runDate ? day : null;
}

export function earlierNoteFileDay(
  fileName: string,
  noteName: string,
  runDate: string,
): string | null {
  if (fileName === `${noteName}.md`) {
    return leadingEarlierDay(noteName, runDate);
  }
  const suffix = `-${noteName}.md`;
  if (!fileName.endsWith(suffix)) return null;
  const day = fileName.slice(0, fileName.length - suffix.length);
  return isRealIsoDay(day) && day < runDate ? day : null;
}

export function matchEarlierDayNoteFilePlan(input: {
  readonly table: FamilyTable;
  readonly request: NoteFileRequest;
  readonly candidatePath: string;
  readonly candidateDay: string;
  readonly existingText: string;
}): NoteFilePlan | null {
  if (!createdUsesToday(input.request)) return null;
  return matchPlanForEarlierDay({
    table: input.table,
    request: input.request,
    expectedPath: input.candidatePath,
    earlierDate: input.candidateDay,
    existingText: input.existingText,
  });
}

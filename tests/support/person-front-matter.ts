import type { FamilyField } from "../../src/family-table/rules.ts";
import { composedArchetypeFor } from "../../src/relationship/archetypes/composed/rules.ts";
import { archetypeFieldToFamilyField } from "../../src/relationship/archetypes/table/rules.ts";
import { isRealIsoDay } from "../../src/shared/rules.ts";
import {
  extractH2Section,
  frontMatterKeyOrder,
  loadPersonFixtureFamily,
  noteBody,
  parseCalloutBlocks,
  parseFrontMatterRecord,
  shortMonthNames,
} from "./person-note.ts";
import type { PersonFixtureArchetypeTable } from "./person-note.ts";

const acceptedBaseAndFamilyOrder: readonly string[] = [
  "family",
  "summary",
  "created",
  "tags",
  "record_id",
  "aliases",
  "contact_sources",
  "updated",
  "status",
  "relationship_types",
  "archetypes",
  "chapter_length",
  "next_time",
  "open_loops",
  "last_chapter",
  "chapter_closes",
  "last_on_record",
  "quiet_on_record",
];

export const requiredPersonKeys: readonly string[] = [
  "family",
  "summary",
  "created",
  "tags",
  "record_id",
  "status",
];

const forbiddenKeys = new Set<string>([
  "type",
  "title",
  "birthday",
  "anniversary",
  "phone",
  "email",
  "address",
]);

const doubleQuotedScalarKeys = new Set<string>([
  "summary",
  "created",
  "updated",
  "next_time",
  "last_chapter",
  "chapter_closes",
  "last_on_record",
  "quiet_on_record",
]);

const bareScalarKeys = new Set<string>([
  "family",
  "record_id",
  "status",
  "chapter_length",
]);

const dateKeys = new Set<string>([
  "created",
  "updated",
  "chapter_closes",
  "last_on_record",
]);

const emailPattern = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;
const phonePattern =
  /\b(?:\+\d{1,3}[\s-]?)?(?:\(\d{2,4}\)|\d{2,4})[\s-]\d{3,4}[\s-]\d{3,4}\b/;
const firstPersonSummaryPattern = /^(?:I|My|We|Our)\b/i;
const recordIdPattern = /^person_[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;
const contactSourcePattern = /^google:[^\s]+$/;
const relationshipTypePattern = /^[a-z][a-z_-]*$/;
const archetypeNamePattern = /^[a-z][a-z0-9-]*$/;
const nextTimePattern = /^\d{4}-\d{2}-\d{2}( · ((?! · ).)+)?$/;
const lastChapterPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
const quietOnRecordPattern = /^nothing recorded for (\d+) days, usually (\d+)$/;

const weekdayNames = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

const fullMonthNames = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

function dayDifference(fromIso: string, toIso: string): number {
  const fromMs = Date.parse(`${fromIso}T00:00:00Z`);
  const toMs = Date.parse(`${toIso}T00:00:00Z`);
  return Math.round((toMs - fromMs) / 86_400_000);
}

export function renderNextTimeLine(nextTime: string): string {
  const [isoDay, plan] = nextTime.split(" · ");
  const date = new Date(`${isoDay ?? ""}T00:00:00Z`);
  const weekday = weekdayNames[date.getUTCDay()] ?? "";
  const day = String(date.getUTCDate());
  const month = fullMonthNames[date.getUTCMonth()] ?? "";
  return `${plan ?? ""} on ${weekday} ${day} ${month}`;
}

function rawHeaderLines(text: string): ReadonlyMap<string, string> {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  const lines = new Map<string, string>();
  if (match?.[1] === undefined) return lines;
  for (const line of match[1].split("\n")) {
    const parsed = /^([a-z][a-z0-9_]*):[ \t]*(.*)$/.exec(line);
    if (parsed?.[1] !== undefined) {
      lines.set(parsed[1], parsed[2] ?? "");
    }
  }
  return lines;
}

function firstWordOfNotePath(relativePath: string): string {
  const slash = relativePath.lastIndexOf("/");
  const fileName = slash === -1 ? relativePath : relativePath.slice(slash + 1);
  const stem = fileName.replace(/\.md$/, "");
  return (stem.split(/[-_\s]+/)[0] ?? "").toLowerCase();
}

function newestApprovedDay(noteText: string): string | null {
  const blocks = parseCalloutBlocks(extractH2Section(noteText, "Relationship"));
  const firstApproved = blocks.find(
    (block) => block.kind === "success" && block.foldable,
  );
  if (firstApproved === undefined) return null;
  const line = firstApproved.bodyLines[0] ?? "";
  const match = /approved by owner on (\d{1,2}) ([A-Z][a-z]{2}) (\d{4})\./.exec(
    line,
  );
  if (match === null) return null;
  const day = (match[1] ?? "").padStart(2, "0");
  const monthIndex = shortMonthNames.findIndex((name) => name === match[2]);
  if (monthIndex === -1) return null;
  const month = String(monthIndex + 1).padStart(2, "0");
  return `${match[3] ?? ""}-${month}-${day}`;
}

function checkListValue(
  key: string,
  value: unknown,
  pattern: RegExp | null,
  maxLength: number | null,
): string[] {
  if (!Array.isArray(value)) return [`${key}: must be a list`];
  if (value.length === 0) return [`${key}: empty list is not allowed`];
  const issues: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (
      typeof item !== "string" ||
      item.trim() === "" ||
      item.includes("\n") ||
      item.includes("\r")
    ) {
      issues.push(`${key}: list items must be non-empty single-line strings`);
      continue;
    }
    if (seen.has(item)) issues.push(`${key}: duplicate item "${item}"`);
    seen.add(item);
    if (pattern !== null && !pattern.test(item)) {
      issues.push(`${key}: item "${item}" fails pattern`);
    }
    if (maxLength !== null && item.length > maxLength) {
      issues.push(`${key}: item exceeds maxLength ${String(maxLength)}`);
    }
  }
  return issues;
}

function checkKeyOrderAndAllowedNames(
  keys: readonly string[],
  allowedExtras: ReadonlyMap<string, unknown>,
): string[] {
  const issues: string[] = [];
  const declaredOrder = new Map<string, number>(
    acceptedBaseAndFamilyOrder.map((key, index) => [key, index]),
  );
  let lastFixedIndex = -1;
  let lastExtraKey: string | null = null;

  for (const key of keys) {
    if (forbiddenKeys.has(key)) {
      issues.push(`${key}: forbidden key`);
      continue;
    }
    const fixedIndex = declaredOrder.get(key);
    if (fixedIndex !== undefined) {
      if (lastExtraKey !== null || fixedIndex < lastFixedIndex) {
        issues.push(`${key}: out of order`);
      }
      lastFixedIndex = Math.max(lastFixedIndex, fixedIndex);
      continue;
    }
    if (!allowedExtras.has(key)) {
      issues.push(`${key}: undeclared key`);
      continue;
    }
    if (lastExtraKey !== null && key < lastExtraKey) {
      issues.push(`${key}: extra out of code-point order`);
    }
    lastExtraKey = key;
  }
  return issues;
}

function checkScalarQuoting(key: string, raw: string): string | null {
  if (doubleQuotedScalarKeys.has(key)) {
    return raw.startsWith('"') && raw.endsWith('"')
      ? null
      : `${key}: must be double-quoted`;
  }
  if (bareScalarKeys.has(key)) {
    return raw.startsWith('"') || raw.startsWith("'")
      ? `${key}: must stay bare`
      : null;
  }
  return null;
}

function checkQuotingAndEmptyValues(
  keys: readonly string[],
  frontMatter: Record<string, unknown>,
  rawLines: ReadonlyMap<string, string>,
): string[] {
  const issues: string[] = [];
  for (const key of keys) {
    const value = Object.hasOwn(frontMatter, key)
      ? frontMatter[key]
      : undefined;
    if (value === null || value === undefined || value === "") {
      issues.push(`${key}: empty value is not allowed`);
      continue;
    }
    const quotingIssue = checkScalarQuoting(key, rawLines.get(key) ?? "");
    if (quotingIssue !== null) issues.push(quotingIssue);
  }
  return issues;
}

function checkSummaryValue(relativePath: string, summary: unknown): string[] {
  if (typeof summary !== "string" || summary.length > 200) {
    return ["summary: must be text of at most 200 characters"];
  }
  const issues: string[] = [];
  if (firstPersonSummaryPattern.test(summary)) {
    issues.push("summary: must be third person");
  }
  const firstWord = (
    /^[^\s.,;:!?'"()]+/.exec(summary)?.[0] ?? ""
  ).toLowerCase();
  if (firstWord !== firstWordOfNotePath(relativePath)) {
    issues.push("summary: must start with the first word of the note name");
  }
  return issues;
}

function checkUpdatedAndLastChapter(
  frontMatter: Record<string, unknown>,
  noteText: string,
): string[] {
  const issues: string[] = [];
  const hasUpdated = Object.hasOwn(frontMatter, "updated");
  const hasLastChapter = Object.hasOwn(frontMatter, "last_chapter");
  if (hasUpdated !== hasLastChapter) {
    issues.push("updated: must be present exactly when last_chapter is");
  }
  if (hasLastChapter) {
    const lastChapter = frontMatter["last_chapter"];
    if (
      typeof lastChapter !== "string" ||
      !lastChapterPattern.test(lastChapter)
    ) {
      issues.push("last_chapter: must match YYYY-MM");
    }
  }
  if (hasUpdated) {
    const approvedDay = newestApprovedDay(noteText);
    if (approvedDay !== null && frontMatter["updated"] !== approvedDay) {
      issues.push(
        `updated: expected ${approvedDay}, got ${String(frontMatter["updated"])}`,
      );
    }
  }
  return issues;
}

function checkQuietOnRecord(
  frontMatter: Record<string, unknown>,
  rebuildDay: string,
): string[] {
  if (!Object.hasOwn(frontMatter, "quiet_on_record")) return [];
  const quiet = frontMatter["quiet_on_record"];
  const match =
    typeof quiet === "string" ? quietOnRecordPattern.exec(quiet) : null;
  if (match === null) return ["quiet_on_record: invalid wording"];
  const issues: string[] = [];
  const days = Number(match[1]);
  const usual = Number(match[2]);
  if (days <= usual) issues.push("quiet_on_record: N must exceed M");
  const lastOnRecord = frontMatter["last_on_record"];
  if (
    typeof lastOnRecord === "string" &&
    isRealIsoDay(lastOnRecord) &&
    dayDifference(lastOnRecord, rebuildDay) !== days
  ) {
    issues.push("quiet_on_record: day count disagrees with last_on_record");
  }
  return issues;
}

function checkDateFields(frontMatter: Record<string, unknown>): string[] {
  const issues: string[] = [];
  for (const key of dateKeys) {
    if (!Object.hasOwn(frontMatter, key)) continue;
    const value = frontMatter[key];
    if (typeof value !== "string" || !isRealIsoDay(value)) {
      issues.push(`${key}: must be a real ISO day`);
    }
  }
  return issues;
}

function checkNextTimeField(frontMatter: Record<string, unknown>): string[] {
  if (!Object.hasOwn(frontMatter, "next_time")) return [];
  const nextTime = frontMatter["next_time"];
  if (
    typeof nextTime !== "string" ||
    !nextTimePattern.test(nextTime) ||
    !isRealIsoDay(nextTime.slice(0, 10))
  ) {
    return ["next_time: invalid format or calendar day"];
  }
  return [];
}

function checkScalarFields(frontMatter: Record<string, unknown>): string[] {
  const issues: string[] = [
    ...checkDateFields(frontMatter),
    ...checkNextTimeField(frontMatter),
  ];
  const recordId = frontMatter["record_id"];
  if (typeof recordId !== "string" || !recordIdPattern.test(recordId)) {
    issues.push("record_id: invalid person record_id");
  }
  const status = frontMatter["status"];
  if (status !== "active" && status !== "archived") {
    issues.push("status: must be active or archived");
  }
  if (Object.hasOwn(frontMatter, "chapter_length")) {
    const length = frontMatter["chapter_length"];
    if (length !== "monthly" && length !== "quarterly") {
      issues.push("chapter_length: must be monthly or quarterly");
    }
  }
  return issues;
}

function checkAllListFields(frontMatter: Record<string, unknown>): string[] {
  const listRules: readonly (readonly [
    string,
    RegExp | null,
    number | null,
  ])[] = [
    ["tags", null, null],
    ["aliases", null, null],
    ["contact_sources", contactSourcePattern, null],
    ["relationship_types", relationshipTypePattern, null],
    ["archetypes", archetypeNamePattern, null],
    ["open_loops", null, 120],
    ["ask_about", null, 120],
  ];
  const issues: string[] = [];
  for (const [key, pattern, maxLength] of listRules) {
    if (!Object.hasOwn(frontMatter, key)) continue;
    issues.push(...checkListValue(key, frontMatter[key], pattern, maxLength));
  }
  return issues;
}

export function validatePersonNoteFrontMatter(
  relativePath: string,
  noteText: string,
  archetypeTable: PersonFixtureArchetypeTable,
  rebuildDay = "2026-11-30",
): string[] {
  const keys = frontMatterKeyOrder(noteText);
  const frontMatter = parseFrontMatterRecord(noteText);
  const rawLines = rawHeaderLines(noteText);
  const issues: string[] = [];

  for (const required of requiredPersonKeys) {
    if (!Object.hasOwn(frontMatter, required)) {
      issues.push(`${required}: missing required key`);
    }
  }

  const composed = composedArchetypeFor({
    headerFields: frontMatter,
    table: archetypeTable.parsed,
    family: loadPersonFixtureFamily(),
    path: relativePath,
  });
  const allowedFields = new Map<string, FamilyField>();
  if (composed.kind === "composed") {
    for (const field of composed.composed.fields) {
      allowedFields.set(field.name, archetypeFieldToFamilyField(field));
    }
  }
  issues.push(
    ...checkKeyOrderAndAllowedNames(keys, allowedFields),
    ...checkQuotingAndEmptyValues(keys, frontMatter, rawLines),
    ...checkSummaryValue(relativePath, frontMatter["summary"]),
    ...checkScalarFields(frontMatter),
    ...checkUpdatedAndLastChapter(frontMatter, noteText),
    ...checkQuietOnRecord(frontMatter, rebuildDay),
    ...checkAllListFields(frontMatter),
  );

  if (/^# /m.test(noteBody(noteText))) {
    issues.push("body: must not contain an H1");
  }
  if (emailPattern.test(noteText)) {
    issues.push("note: must not contain an email");
  }
  if (phonePattern.test(noteText)) {
    issues.push("note: must not contain a phone number");
  }

  return issues;
}

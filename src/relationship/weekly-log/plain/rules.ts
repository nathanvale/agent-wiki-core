import { textOrder } from "../../../shared/text/rules.ts";
import {
  readPlainRecord,
  readPlainStringField,
} from "../../chapter-plan/plain/rules.ts";
import { weeklyCheckInPlainLines } from "../check-in/plain/rules.ts";

function readIntegerField(
  record: Record<string, unknown>,
  key: string,
): number | null {
  const value = record[key];
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

function draftLevelLine(value: unknown): readonly string[] {
  return typeof value === "string" && value !== ""
    ? [`Draft level: ${value}`]
    : [];
}

function formatDatedEntryLines(
  heading: string,
  value: unknown,
  formatEntry: (
    entry: Record<string, unknown>,
    id: string,
    date: string,
  ) => string | null,
): readonly string[] {
  if (!Array.isArray(value) || value.length === 0) return [];
  const lines: string[] = [];
  for (const raw of value) {
    const entry = readPlainRecord(raw);
    if (entry === null) continue;
    const id = readPlainStringField(entry, "id");
    const date = readPlainStringField(entry, "date");
    if (id === null || date === null) continue;
    const line = formatEntry(entry, id, date);
    if (line !== null) lines.push(line);
  }
  return lines.length === 0 ? [] : [heading, ...lines];
}

function withheldRowsPlainLines(value: unknown): readonly string[] {
  return formatDatedEntryLines("Withheld rows:", value, (entry, id, date) => {
    const kind = readPlainStringField(entry, "kind");
    return kind === null ? null : `- ${id} (${date}, ${kind})`;
  });
}

function loggedThroughLine(value: unknown): readonly string[] {
  const latest = readPlainRecord(value);
  if (latest === null) return [];
  const kind = readPlainStringField(latest, "kind");
  if (kind === "none") return ["Logged through: none"];
  if (kind === "row") {
    const id = readPlainStringField(latest, "id");
    const date = readPlainStringField(latest, "date");
    const week = readPlainStringField(latest, "week");
    if (id !== null && date !== null && week !== null) {
      return [`Logged through: ${id} (${date}, ${week})`];
    }
  }
  return [];
}

function uncitedPlainLines(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  if (value.length === 0) return ["Uncited items: none"];
  const bySource = new Map<string, number>();
  for (const raw of value) {
    const item = readPlainRecord(raw);
    const source = item === null ? null : readPlainStringField(item, "source");
    if (source === null) continue;
    bySource.set(source, (bySource.get(source) ?? 0) + 1);
  }
  const entries = [...bySource.entries()]
    .toSorted(([left], [right]) => textOrder(left, right))
    .map(([source, count]) => `- ${source}: ${String(count)}`);
  return entries.length === 0
    ? ["Uncited items: none"]
    : ["Uncited items by source:", ...entries];
}

function formatByKindSummary(rawByKind: unknown): string {
  if (!Array.isArray(rawByKind)) return "";
  const parts: string[] = [];
  for (const raw of rawByKind) {
    const entry = readPlainRecord(raw);
    if (entry === null) continue;
    const kind = readPlainStringField(entry, "kind");
    const count = readIntegerField(entry, "count");
    if (kind !== null && count !== null) {
      parts.push(`${kind} ${String(count)}`);
    }
  }
  return parts.length === 0 ? "" : ` (${parts.join(", ")})`;
}

function formatCountsLine(label: string, value: unknown): readonly string[] {
  const bucket = readPlainRecord(value);
  if (bucket === null) return [];
  const window = readPlainRecord(bucket["window"]);
  const first =
    window === null ? null : readPlainStringField(window, "firstLocalDate");
  const last =
    window === null ? null : readPlainStringField(window, "lastLocalDate");
  const total = readIntegerField(bucket, "total");
  if (first === null || last === null || total === null) return [];
  const suffix = formatByKindSummary(bucket["byKind"]);
  return [`${label} (${first} to ${last}): ${String(total)}${suffix}`];
}

function countsPlainLines(value: unknown): readonly string[] {
  const counts = readPlainRecord(value);
  if (counts === null) return [];
  return [
    ...formatCountsLine("Chapter window", counts["chapterWindow"]),
    ...formatCountsLine("Year to date", counts["yearToDate"]),
  ];
}

function comingUpPlainLines(value: unknown): readonly string[] {
  if (!Array.isArray(value) || value.length === 0) return [];
  const lines: string[] = [];
  for (const raw of value.slice(0, 3)) {
    const entry = readPlainRecord(raw);
    if (entry === null) continue;
    const id = readPlainStringField(entry, "id");
    const kind = readPlainStringField(entry, "kind");
    const eventDate = readPlainStringField(entry, "eventDate");
    const what = readPlainStringField(entry, "what");
    if (id !== null && kind !== null && eventDate !== null && what !== null) {
      lines.push(`- ${eventDate} [${kind}] ${id}: ${what}`);
    }
  }
  return lines.length === 0 ? [] : ["Coming up:", ...lines];
}

function danglingRowsPlainLines(value: unknown): readonly string[] {
  const dangling = readPlainRecord(value);
  if (dangling === null) return [];
  const count = readIntegerField(dangling, "count");
  const rawIds = dangling["ids"];
  if (count === null || count === 0 || !Array.isArray(rawIds)) return [];
  const ids: string[] = [];
  for (const entry of rawIds) {
    if (typeof entry === "string") ids.push(entry);
  }
  if (ids.length === 0) return [];
  return [`Dangling rows (${String(count)}): ${ids.join(", ")}`];
}

function formatDraftFindingLine(raw: unknown): string | null {
  const entry = readPlainRecord(raw);
  if (entry === null) return null;
  const check = readPlainStringField(entry, "check");
  const kind = readPlainStringField(entry, "kind");
  const line = readIntegerField(entry, "line");
  const detail = readPlainStringField(entry, "detail");
  if (check === null || kind === null || line === null || detail === null) {
    return null;
  }
  return `- line ${String(line)} [${check}/${kind}]: ${detail}`;
}

function draftFindingsPlainLines(rawFindings: unknown): readonly string[] {
  const lines: string[] = [];
  if (Array.isArray(rawFindings)) {
    for (const raw of rawFindings) {
      const formatted = formatDraftFindingLine(raw);
      if (formatted !== null) lines.push(formatted);
    }
  }
  const count = lines.length;
  const noun = count === 1 ? "finding" : "findings";
  return [
    ...(count === 0 ? [] : ["Draft findings:", ...lines]),
    `Draft has ${String(count)} ${noun} remaining.`,
  ];
}

function draftPlainLines(value: unknown): readonly string[] {
  const draft = readPlainRecord(value);
  if (draft === null) return [];
  const status = readPlainStringField(draft, "status");
  if (status === "awaiting-approval") {
    const targetFile = readPlainStringField(draft, "targetFile");
    const rowCount = readIntegerField(draft, "rowCount");
    if (targetFile === null || rowCount === null) return [];
    const noun = rowCount === 1 ? "row" : "rows";
    return [
      `Draft (${String(rowCount)} ${noun} for ${targetFile}): rows await the owner's approval.`,
    ];
  }
  if (status === "findings") {
    return draftFindingsPlainLines(draft["findings"]);
  }
  return [];
}

function dueNotesPlainLines(value: unknown): readonly string[] {
  return formatDatedEntryLines(
    "Due next-time notes:",
    value,
    (entry, id, date) => {
      const dueDate = readPlainStringField(entry, "dueDate");
      const what = readPlainStringField(entry, "what");
      return dueDate === null || what === null
        ? null
        : `- ${id} (${date}, due ${dueDate}): ${what}`;
    },
  );
}

function pendingSuggestionsPlainLines(value: unknown): readonly string[] {
  return formatDatedEntryLines(
    "Pending suggestions:",
    value,
    (entry, id, date) => {
      const what = readPlainStringField(entry, "what");
      return what === null ? null : `- ${id} (${date}): ${what}`;
    },
  );
}

export function weeklyLogPlanPlainLines(envelope: {
  readonly result: { readonly data: unknown };
}): readonly string[] {
  const data = readPlainRecord(envelope.result.data);
  if (data === null) return [];
  if (typeof data["week"] === "string" && Array.isArray(data["seen"])) {
    return weeklyCheckInPlainLines(data);
  }
  return [
    ...draftLevelLine(data["draftLevel"]),
    ...loggedThroughLine(data["loggedThrough"]),
    ...uncitedPlainLines(data["uncited"]),
    ...countsPlainLines(data["counts"]),
    ...comingUpPlainLines(data["comingUp"]),
    ...dueNotesPlainLines(data["dueNotes"]),
    ...pendingSuggestionsPlainLines(data["pendingSuggestions"]),
    ...withheldRowsPlainLines(data["withheldRows"]),
    ...danglingRowsPlainLines(data["danglingRows"]),
    ...draftPlainLines(data["draft"]),
  ];
}

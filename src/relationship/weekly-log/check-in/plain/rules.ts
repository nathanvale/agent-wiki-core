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

function formatCapturedPart(rawCaptured: unknown): string {
  if (!Array.isArray(rawCaptured) || rawCaptured.length === 0) return "";
  const items: string[] = [];
  for (const raw of rawCaptured) {
    const entry = readPlainRecord(raw);
    if (entry === null) continue;
    const localDay = readPlainStringField(entry, "localDay");
    const withheld = entry["withheld"] === true;
    const text = readPlainStringField(entry, "text");
    if (localDay === null) continue;
    if (withheld) {
      items.push(`${localDay} [withheld]`);
    } else if (text !== null) {
      items.push(`${localDay}: ${text}`);
    } else {
      items.push(localDay);
    }
  }
  return items.length === 0 ? "" : `Captured: ${items.join("; ")}.`;
}

function formatQuestionsPart(rawQuestions: unknown): string {
  if (!Array.isArray(rawQuestions) || rawQuestions.length === 0) return "";
  const questions: string[] = [];
  for (const entry of rawQuestions) {
    if (typeof entry === "string" && entry !== "") {
      questions.push(entry);
    }
  }
  return questions.length === 0 ? "" : `Questions: ${questions.join(" ")}`;
}

function formatRowsPart(rawRows: unknown): string {
  if (!Array.isArray(rawRows) || rawRows.length === 0) return "";
  const items: string[] = [];
  for (const raw of rawRows) {
    const entry = readPlainRecord(raw);
    if (entry === null) continue;
    const id = readPlainStringField(entry, "id");
    const kind = readPlainStringField(entry, "kind");
    const what = readPlainStringField(entry, "what");
    if (id !== null && kind !== null && what !== null) {
      items.push(`${id} [${kind}] ${what}`);
    }
  }
  return items.length === 0 ? "" : `Rows: ${items.join("; ")}.`;
}

function formatSuggestionsPart(rawSuggestions: unknown): string {
  if (!Array.isArray(rawSuggestions) || rawSuggestions.length === 0) return "";
  const items: string[] = [];
  for (const raw of rawSuggestions) {
    const entry = readPlainRecord(raw);
    if (entry === null) continue;
    const id = readPlainStringField(entry, "id");
    const what = readPlainStringField(entry, "what");
    if (id !== null && what !== null) {
      items.push(`${id} ${what}`);
    }
  }
  return items.length === 0 ? "" : `Pending suggestions: ${items.join("; ")}.`;
}

function formatDueNotesPart(rawDueNotes: unknown): string {
  if (!Array.isArray(rawDueNotes) || rawDueNotes.length === 0) return "";
  const items: string[] = [];
  for (const raw of rawDueNotes) {
    const entry = readPlainRecord(raw);
    if (entry === null) continue;
    const id = readPlainStringField(entry, "id");
    const dueDate = readPlainStringField(entry, "dueDate");
    const what = readPlainStringField(entry, "what");
    if (id !== null && dueDate !== null && what !== null) {
      items.push(`${id} (due ${dueDate}) ${what}`);
    }
  }
  return items.length === 0 ? "" : `Due next-time notes: ${items.join("; ")}.`;
}

function formatRecordParagraph(raw: unknown): string | null {
  const entry = readPlainRecord(raw);
  if (entry === null) return null;
  const record = readPlainStringField(entry, "record");
  const title = readPlainStringField(entry, "title");
  const contactCount = readIntegerField(entry, "contactCount");
  const asked = entry["asked"];
  if (
    record === null ||
    title === null ||
    contactCount === null ||
    typeof asked !== "boolean"
  ) {
    return null;
  }
  const contactWord = contactCount === 1 ? "contact item" : "contact items";
  const parts = [
    `${title} (${record}, ${String(contactCount)} ${contactWord}).`,
    asked
      ? formatQuestionsPart(entry["questions"])
      : formatCapturedPart(entry["captured"]),
    formatRowsPart(entry["rows"]),
    formatSuggestionsPart(entry["pendingSuggestions"]),
    formatDueNotesPart(entry["dueNotes"]),
  ].filter((part) => part !== "");
  return parts.join(" ");
}

export function weeklyCheckInPlainLines(
  data: Record<string, unknown>,
): readonly string[] {
  const week = readPlainStringField(data, "week");
  const weekStart = readPlainStringField(data, "weekStart");
  const weekEnd = readPlainStringField(data, "weekEnd");
  const rawSeen = data["seen"];
  const checkInDone = data["checkInDone"];
  if (
    week === null ||
    weekStart === null ||
    weekEnd === null ||
    !Array.isArray(rawSeen) ||
    typeof checkInDone !== "boolean"
  ) {
    return [];
  }
  const seenCount = rawSeen.length;
  const noun = seenCount === 1 ? "record" : "records";
  const status = checkInDone ? "done" : "open";
  const lines = [
    `Weekly check-in ${week} (${weekStart} to ${weekEnd}): ${String(seenCount)} ${noun} seen (${status}).`,
  ];
  for (const raw of rawSeen) {
    const paragraph = formatRecordParagraph(raw);
    if (paragraph !== null) {
      lines.push(paragraph);
    }
  }
  return lines;
}

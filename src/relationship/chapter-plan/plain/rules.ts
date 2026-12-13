import {
  archetypeFieldsPlainLines,
  cuesPlainLines,
  lensesPlainLines,
} from "./archetype/rules.ts";
import { chapterPlanRevisionPlainLines } from "./revision/rules.ts";

export function readPlainRecord(
  value: unknown,
): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return Object.fromEntries(Object.entries(value));
}

export function readPlainStringField(
  record: Record<string, unknown>,
  key: string,
): string | null {
  const value = record[key];
  return typeof value === "string" ? value : null;
}

function readPlainStringArrayField(
  record: Record<string, unknown>,
  key: string,
): readonly string[] | null {
  const value = record[key];
  if (!Array.isArray(value)) return null;
  const items: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") return null;
    items.push(entry);
  }
  return items;
}

const readRecord = readPlainRecord;
const readStringField = readPlainStringField;

function skippedSpanPlainLines(value: unknown): readonly string[] {
  const skipped = readRecord(value);
  if (skipped === null) return [];
  const skippedFirst = readStringField(skipped, "firstLocalDate");
  const skippedLast = readStringField(skipped, "lastLocalDate");
  if (skippedFirst === null || skippedLast === null) return [];
  return [`Skipped span: ${skippedFirst} to ${skippedLast}`];
}

function plainRecordSection(
  heading: string,
  value: unknown,
  formatEntry: (entry: Record<string, unknown>) => string | null,
): readonly string[] {
  if (!Array.isArray(value) || value.length === 0) return [];
  const formatted: string[] = [];
  for (const raw of value) {
    const entry = readRecord(raw);
    if (entry === null) continue;
    const line = formatEntry(entry);
    if (line !== null) {
      formatted.push(line);
    }
  }
  return formatted.length === 0 ? [] : [heading, ...formatted];
}

function coverageGapPlainLines(value: unknown): readonly string[] {
  return plainRecordSection("Coverage gaps:", value, (entry) => {
    const source = readStringField(entry, "source");
    const firstLocalDate = readStringField(entry, "firstLocalDate");
    const lastLocalDate = readStringField(entry, "lastLocalDate");
    if (source === null || firstLocalDate === null || lastLocalDate === null) {
      return null;
    }
    const span =
      firstLocalDate === lastLocalDate
        ? firstLocalDate
        : `${firstLocalDate} to ${lastLocalDate}`;
    return `- ${source}: ${span}`;
  });
}

function earlierChapterPlainLines(value: unknown): readonly string[] {
  return plainRecordSection(
    "Reflections for earlier chapters:",
    value,
    (entry) => {
      const entryKey = readStringField(entry, "chapterKey");
      const entryDay = readStringField(entry, "localDay");
      const entryLocator = readStringField(entry, "locator");
      if (entryKey === null || entryDay === null || entryLocator === null) {
        return null;
      }
      return `- ${entryKey} (${entryDay}): ${entryLocator}`;
    },
  );
}

function danglingLocatorPlainLines(value: unknown): readonly string[] {
  return plainRecordSection("Dangling locators:", value, (entry) => {
    const chapterKey = readStringField(entry, "chapterKey");
    const count =
      typeof entry["count"] === "number" && Number.isInteger(entry["count"])
        ? entry["count"]
        : null;
    if (chapterKey === null || count === null) return null;
    return `- ${chapterKey}: ${String(count)} dangling locator${count === 1 ? "" : "s"}`;
  });
}

function staleFactsPlainLines(value: unknown): readonly string[] {
  return plainRecordSection("Stale facts:", value, (entry) => {
    const fact = readStringField(entry, "fact");
    const factGroup = readStringField(entry, "factGroup");
    const asOf = readStringField(entry, "asOf");
    const ageDays =
      typeof entry["ageDays"] === "number" ? entry["ageDays"] : null;
    const limitDays =
      typeof entry["limitDays"] === "number" ? entry["limitDays"] : null;
    if (
      fact === null ||
      factGroup === null ||
      asOf === null ||
      ageDays === null ||
      limitDays === null
    ) {
      return null;
    }
    return `- ${fact} (${factGroup}, as of ${asOf}, ${String(ageDays)}/${String(limitDays)} days)`;
  });
}

function uncitedFactRowsPlainLines(value: unknown): readonly string[] {
  return plainRecordSection("Uncited fact rows:", value, (entry) => {
    const id = readStringField(entry, "id");
    const date = readStringField(entry, "date");
    const kind = readStringField(entry, "kind");
    const what = readStringField(entry, "what");
    if (id === null || date === null || kind === null || what === null) {
      return null;
    }
    return `- ${id} (${date}, ${kind}): ${what}`;
  });
}

function readIdDateKind(entry: Record<string, unknown>): {
  readonly id: string;
  readonly date: string;
  readonly kind: string;
} | null {
  const id = readStringField(entry, "id");
  const date = readStringField(entry, "date");
  const kind = readStringField(entry, "kind");
  if (id === null || date === null || kind === null) return null;
  return { id, date, kind };
}

function withheldRowsPlainLines(value: unknown): readonly string[] {
  return plainRecordSection("Withheld rows:", value, (entry) => {
    const fields = readIdDateKind(entry);
    return fields === null
      ? null
      : `- ${fields.id} (${fields.date}, ${fields.kind})`;
  });
}

function foldDuePlainLines(value: unknown): readonly string[] {
  if (!Array.isArray(value) || value.length === 0) return [];
  const keys = value.filter((item): boolean => typeof item === "string");
  return keys.length === 0 ? [] : [`Fold due: ${keys.join(", ")}`];
}

function volumeStemsPlainLines(value: unknown): readonly string[] {
  return plainRecordSection("Volume stems:", value, (entry) => {
    const titlePrefix = readStringField(entry, "titlePrefix");
    const summaryStem = readStringField(entry, "summaryStem");
    if (titlePrefix === null || summaryStem === null) return null;
    return `- ${titlePrefix} | ${summaryStem}`;
  });
}

function patternCandidateSightingLines(
  rawSightings: unknown,
): readonly string[] {
  if (!Array.isArray(rawSightings)) return [];
  const lines: string[] = [];
  for (const rawSighting of rawSightings) {
    const sighting = readRecord(rawSighting);
    if (sighting === null) continue;
    const id = readStringField(sighting, "id");
    const week = readStringField(sighting, "week");
    const date = readStringField(sighting, "date");
    const spanId = readStringField(sighting, "spanId");
    const what = readStringField(sighting, "what");
    const label = week ?? date;
    if (id === null || label === null || what === null) continue;
    lines.push(
      spanId === null
        ? `  - ${id} (${label}): ${what}`
        : `  - ${id} (${label}, ${spanId}): ${what}`,
    );
  }
  return lines;
}

function plainKindGroupSection(
  heading: string,
  value: unknown,
  formatKind: (
    kind: string,
    entry: Record<string, unknown>,
  ) => readonly string[],
): readonly string[] {
  if (!Array.isArray(value) || value.length === 0) return [];
  const lines: string[] = [];
  for (const raw of value) {
    const entry = readRecord(raw);
    if (entry === null) continue;
    const kind = readStringField(entry, "kind");
    if (kind === null) continue;
    lines.push(...formatKind(kind, entry));
  }
  return lines.length === 0 ? [] : [heading, ...lines];
}

function patternCandidatesPlainLines(value: unknown): readonly string[] {
  return plainKindGroupSection("Pattern candidates:", value, (kind, entry) => {
    const sightingLines = patternCandidateSightingLines(entry["sightings"]);
    return sightingLines.length === 0
      ? []
      : [
          `- ${kind} (${String(sightingLines.length)} sightings)`,
          ...sightingLines,
        ];
  });
}

function confirmedPatternsPlainLines(value: unknown): readonly string[] {
  return plainRecordSection("Confirmed patterns:", value, (entry) => {
    const fields = readIdDateKind(entry);
    if (fields === null) return null;
    const what = readStringField(entry, "what");
    return what === null
      ? `- ${fields.id} (${fields.date}, ${fields.kind})`
      : `- ${fields.id} (${fields.date}, ${fields.kind}): ${what}`;
  });
}

function sharedKindRecordLines(rawRecords: unknown): readonly string[] {
  if (!Array.isArray(rawRecords)) return [];
  const lines: string[] = [];
  for (const rawRecord of rawRecords) {
    const record = readRecord(rawRecord);
    if (record === null) continue;
    const recordId = readStringField(record, "recordId");
    if (recordId === null) continue;
    const sightingLines = patternCandidateSightingLines(record["sightings"]);
    if (sightingLines.length === 0) continue;
    lines.push(
      `  - ${recordId} (${String(sightingLines.length)} sightings)`,
      ...sightingLines.map((line) => `  ${line}`),
    );
  }
  return lines;
}

function positiveIntegerOf(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value > 0
    ? value
    : 0;
}

function sharedKindsPlainLines(value: unknown): readonly string[] {
  return plainKindGroupSection("Shared kinds:", value, (kind, entry) => {
    const recordLines = sharedKindRecordLines(entry["records"]);
    if (recordLines.length === 0) return [];
    const omitted = positiveIntegerOf(entry["omitted"]);
    const suffix = omitted > 0 ? ` (${String(omitted)} omitted)` : "";
    return [`- ${kind}${suffix}`, ...recordLines];
  });
}

function stringListPlainLines(
  heading: string,
  value: unknown,
): readonly string[] {
  if (!Array.isArray(value) || value.length === 0) return [];
  const formatted = value.flatMap((item) =>
    typeof item === "string" ? [`- ${item}`] : [],
  );
  return formatted.length === 0 ? [] : [heading, ...formatted];
}

function chapterQuestionsPlainLines(
  questionsValue: unknown,
  omittedValue: unknown,
): readonly string[] {
  const lines = [...stringListPlainLines("Chapter questions:", questionsValue)];
  const omitted = positiveIntegerOf(omittedValue);
  if (omitted > 0) {
    lines.push(`Chapter questions omitted: ${String(omitted)}`);
  }
  return lines;
}

function readPlainHeader(data: Record<string, unknown>): {
  readonly firstLocalDate: string;
  readonly lastLocalDate: string;
  readonly timeZone: string;
  readonly chapterKey: string;
  readonly windowLabel: string;
  readonly chapterLength: string;
  readonly cutoff: string;
  readonly dueOn: string;
  readonly due: boolean;
} | null {
  const window = readRecord(data["window"]);
  if (window === null) return null;
  const firstLocalDate = readStringField(window, "firstLocalDate");
  const lastLocalDate = readStringField(window, "lastLocalDate");
  const timeZone = readStringField(window, "timeZone");
  const chapterKey = readStringField(data, "chapterKey");
  const windowLabel = readStringField(data, "windowLabel");
  const chapterLength = readStringField(data, "chapterLength");
  const cutoff = readStringField(data, "cutoff");
  const dueOn = readStringField(data, "dueOn");
  const due = typeof data["due"] === "boolean" ? data["due"] : null;
  if (
    firstLocalDate === null ||
    lastLocalDate === null ||
    timeZone === null ||
    chapterKey === null ||
    windowLabel === null ||
    chapterLength === null ||
    cutoff === null ||
    dueOn === null ||
    due === null
  ) {
    return null;
  }
  return {
    firstLocalDate,
    lastLocalDate,
    timeZone,
    chapterKey,
    windowLabel,
    chapterLength,
    cutoff,
    dueOn,
    due,
  };
}

function draftFindingPlainLines(value: unknown): readonly string[] {
  return plainRecordSection("Draft findings:", value, (entry) => {
    const check = readStringField(entry, "check");
    const kind = readStringField(entry, "kind");
    const detail = readStringField(entry, "detail");
    const line = typeof entry["line"] === "number" ? entry["line"] : null;
    if (check === null || kind === null || detail === null || line === null) {
      return null;
    }
    return `- line ${String(line)} [${check}/${kind}]: ${detail}`;
  });
}

function draftChangedLinePlainLines(value: unknown): readonly string[] {
  return plainRecordSection("Changed lines:", value, (entry) => {
    const kind = readStringField(entry, "kind");
    const text = readStringField(entry, "text");
    if (kind === null || text === null) return null;
    if (kind === "removed") {
      return `- removed: ${text}`;
    }
    if (kind === "added") {
      const line = typeof entry["line"] === "number" ? entry["line"] : null;
      return line === null ? null : `- added (line ${String(line)}): ${text}`;
    }
    return null;
  });
}

function draftSummaryPlainLines(value: unknown): readonly string[] {
  const summary = readRecord(value);
  if (summary === null) return [];
  const status = readStringField(summary, "status");
  if (status === "unchanged") {
    return ["Summary: summary unchanged"];
  }
  if (status === "changed") {
    const current = readStringField(summary, "current") ?? "(none)";
    const proposed = readStringField(summary, "proposed");
    if (proposed === null) return [];
    return [`Summary (current): ${current}`, `Summary (proposed): ${proposed}`];
  }
  return [];
}

function draftClosingPlainLine(
  draft: Record<string, unknown>,
): readonly string[] {
  const status = readStringField(draft, "status");
  if (status === "awaiting-approval") {
    return ["Draft awaits the owner's approval."];
  }
  if (status === "findings") {
    const rawFindings = draft["findings"];
    const count = Array.isArray(rawFindings) ? rawFindings.length : 0;
    return [
      `Draft has ${String(count)} finding${count === 1 ? "" : "s"} remaining.`,
    ];
  }
  return [];
}

function draftPlainLines(
  value: unknown,
  header: { readonly due: boolean; readonly dueOn: string },
): readonly string[] {
  const draft = readRecord(value);
  if (draft === null) return [];
  return [
    ...(header.due
      ? []
      : [
          `Chapter is not due; first due day is ${header.dueOn}. Only other blocks may change.`,
        ]),
    ...draftFindingPlainLines(draft["findings"]),
    ...draftChangedLinePlainLines(draft["changedLines"]),
    ...draftSummaryPlainLines(draft["proposedSummary"]),
    ...draftClosingPlainLine(draft),
  ];
}

export function chapterPlanPlainLines(envelope: {
  readonly result: { readonly data: unknown };
}): readonly string[] {
  const data = readRecord(envelope.result.data);
  if (data === null) return [];
  const header = readPlainHeader(data);
  if (header === null) return [];
  const lines = [
    `Window: ${header.firstLocalDate} to ${header.lastLocalDate} (${header.timeZone}) [${header.chapterKey}, ${header.chapterLength}]`,
    `Cutoff: ${header.cutoff}`,
    header.due ? "Status: due" : `Status: not due (due on ${header.dueOn})`,
    `Window label: ${header.windowLabel}`,
  ];
  const archetypes = readPlainStringArrayField(data, "archetypes");
  const archetypesFrom = readStringField(data, "archetypesFrom");
  if (archetypes !== null && archetypesFrom !== null) {
    lines.push(
      `Archetypes: ${archetypes.length === 0 ? "none" : archetypes.join(", ")}`,
      `Archetypes from: ${archetypesFrom}`,
    );
  }
  const noteLevel = readStringField(data, "noteLevel");
  if (noteLevel !== null) {
    lines.push(`Note level: ${noteLevel}`);
  }
  const draftLevel = readStringField(data, "draftLevel");
  if (draftLevel !== null) {
    lines.push(`Draft level: ${draftLevel}`);
  }
  const summaryStem = readStringField(data, "summaryStem");
  if (summaryStem !== null) lines.push(`Summary stem: ${summaryStem}`);
  const provenanceStem = readStringField(data, "provenanceStem");
  if (provenanceStem !== null) lines.push(`Provenance stem: ${provenanceStem}`);
  lines.push(
    ...chapterPlanRevisionPlainLines({ data: envelope.result.data }),
    ...skippedSpanPlainLines(data["skippedSpan"]),
    ...coverageGapPlainLines(data["coverageGaps"]),
    ...danglingLocatorPlainLines(data["danglingLocators"]),
    ...staleFactsPlainLines(data["staleFacts"]),
    ...uncitedFactRowsPlainLines(data["uncitedFactRows"]),
    ...withheldRowsPlainLines(data["withheldRows"]),
    ...foldDuePlainLines(data["foldDue"]),
    ...volumeStemsPlainLines(data["volumeStems"]),
    ...patternCandidatesPlainLines(data["patternCandidates"]),
    ...confirmedPatternsPlainLines(data["confirmedPatterns"]),
    ...sharedKindsPlainLines(data["sharedKinds"]),
    ...earlierChapterPlainLines(data["forEarlierChapters"]),
    ...stringListPlainLines("Questions:", data["questions"]),
    ...chapterQuestionsPlainLines(
      data["chapterQuestions"],
      data["chapterQuestionsOmitted"],
    ),
    ...stringListPlainLines("Interview prompts:", data["interviewPrompts"]),
    ...cuesPlainLines({ value: data["cues"] }),
    ...lensesPlainLines({ value: data["lenses"] }),
    ...archetypeFieldsPlainLines({ value: data["archetypeFields"] }),
    ...draftPlainLines(data["draft"], header),
  );
  return lines;
}

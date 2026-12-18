import { parseTimeZoneName } from "../shared/local-day/rules.ts";
import { normalizePlainBlock, thirdLevelHeadingPattern } from "./rules.ts";
import type {
  BlockAppearance,
  BlockKey,
  ObservedAppearance,
  PlainBlock,
  SurfaceFault,
} from "./rules.ts";
import { refusalLine } from "../shared/refusal-line.ts";

const shortMonths = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const monthAlternation = shortMonths.join("|");
const isoDatePrefixPattern = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/;
const isoDateTimePattern =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/;
const calloutStartPattern =
  /^>[ \t]*\[!([A-Za-z0-9_-]+)\]([-+]?)(?:[ \t]+(.*?))?[ \t]*$/;
const chapterKeyPattern = /^(\d{4}-\d{2})(?:$|\s)/;
const volumeKeyPattern = /^(\d{4})$/;
const commandTitleNotePattern = new RegExp(
  ` · written (\\d{1,2} (?:${monthAlternation}) \\d{4})$`,
);
const generatedTitleNotePattern = new RegExp(
  ` · rebuilt nightly, last (\\d{1,2} (?:${monthAlternation}) \\d{1,2}:\\d{2} (?:am|pm))$`,
);

type CalloutRead = {
  readonly plain: PlainBlock | null;
  readonly appearance: ObservedAppearance;
};

function shortMonthName(monthNumber: number): string | null {
  if (monthNumber < 1 || monthNumber > 12) return null;
  return shortMonths[monthNumber - 1] ?? null;
}

type LocalTimeParts = {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
};

function partsInTimeZone(
  instant: Date,
  timeZone: string,
): LocalTimeParts | null {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const values = new Map<string, number>();
  for (const part of formatter.formatToParts(instant)) {
    if (
      part.type === "year" ||
      part.type === "month" ||
      part.type === "day" ||
      part.type === "hour" ||
      part.type === "minute"
    ) {
      values.set(part.type, Number.parseInt(part.value, 10));
    }
  }
  const year = values.get("year");
  const month = values.get("month");
  const day = values.get("day");
  const hour = values.get("hour");
  const minute = values.get("minute");
  if (
    year === undefined ||
    month === undefined ||
    day === undefined ||
    hour === undefined ||
    minute === undefined
  ) {
    return null;
  }
  return { year, month, day, hour, minute };
}

function localTimeParts(raw: string, timeZone?: string): LocalTimeParts | null {
  const matched = isoDateTimePattern.exec(raw);
  if (matched === null) return null;
  if (matched[6] !== undefined) {
    const instant = new Date(raw.replace(" ", "T"));
    if (Number.isNaN(instant.getTime())) return null;
    if (timeZone !== undefined) {
      return partsInTimeZone(instant, timeZone);
    }
    return {
      year: instant.getUTCFullYear(),
      month: instant.getUTCMonth() + 1,
      day: instant.getUTCDate(),
      hour: instant.getUTCHours(),
      minute: instant.getUTCMinutes(),
    };
  }
  return {
    year: Number.parseInt(matched[1] ?? "", 10),
    month: Number.parseInt(matched[2] ?? "", 10),
    day: Number.parseInt(matched[3] ?? "", 10),
    hour: Number.parseInt(matched[4] ?? "", 10),
    minute: Number.parseInt(matched[5] ?? "", 10),
  };
}

function formatWrittenDate(raw: string, timeZone?: string): string {
  const trimmed = raw.trim();
  const local = localTimeParts(trimmed, timeZone);
  if (local !== null) {
    const month = shortMonthName(local.month);
    if (month !== null) {
      return `${String(local.day)} ${month} ${String(local.year)}`;
    }
  }
  const matched = isoDatePrefixPattern.exec(trimmed);
  if (matched === null) return trimmed;
  const year = matched[1];
  const month = shortMonthName(Number.parseInt(matched[2] ?? "", 10));
  const day = Number.parseInt(matched[3] ?? "", 10);
  if (year === undefined || month === null || Number.isNaN(day)) return trimmed;
  return `${String(day)} ${month} ${year}`;
}

function formatRebuiltTime(raw: string, timeZone?: string): string {
  const trimmed = raw.trim();
  const local = localTimeParts(trimmed, timeZone);
  if (local === null) return trimmed;
  const month = shortMonthName(local.month);
  if (month === null) return trimmed;
  const period = local.hour >= 12 ? "pm" : "am";
  const hour12 = local.hour % 12 === 0 ? 12 : local.hour % 12;
  const minute = String(local.minute).padStart(2, "0");
  return `${String(local.day)} ${month} ${String(hour12)}:${minute} ${period}`;
}

function blockIdForKey(key: BlockKey): string | null {
  const chapterMatch = chapterKeyPattern.exec(key);
  if (chapterMatch !== null && chapterMatch[1] !== undefined) {
    return `^c-${chapterMatch[1]}`;
  }
  const volumeMatch = volumeKeyPattern.exec(key);
  if (volumeMatch !== null && volumeMatch[1] !== undefined) {
    return `^v-${volumeMatch[1]}`;
  }
  return null;
}

export function extractThirdLevelHeading(plain: PlainBlock): string | null {
  const normalized = normalizePlainBlock(plain);
  const firstLine = normalized.split("\n")[0] ?? "";
  const matched = thirdLevelHeadingPattern.exec(firstLine);
  if (matched === null || matched[1] === undefined) return null;
  return matched[1].trim();
}

function calloutTitleLine(
  headingText: string,
  appearance: BlockAppearance,
  timeZone?: string,
): string {
  switch (appearance.kind) {
    case "approved":
      return `> [!success]- ${headingText}`;
    case "draft":
      return `> [!example] ${headingText}`;
    case "command":
      return `> [!info] ${headingText} · written ${formatWrittenDate(appearance.writtenOn, timeZone)}`;
    case "generated":
      return `> [!info] ${headingText} · rebuilt nightly, last ${formatRebuiltTime(appearance.rebuiltAt, timeZone)}`;
  }
}

export function renderCalloutBlock(
  key: BlockKey,
  plain: PlainBlock,
  appearance: BlockAppearance,
  timeZone?: string,
): string {
  const normalized = normalizePlainBlock(plain);
  const lines = normalized.split("\n");
  const headingText = extractThirdLevelHeading(normalized) ?? key;
  const bodyLines = lines.slice(1);
  const rendered: string[] = [
    calloutTitleLine(headingText, appearance, timeZone),
  ];
  if (bodyLines.length > 0) {
    rendered.push(">");
    for (const line of bodyLines) {
      rendered.push(line.trim() === "" ? ">" : `> ${line}`);
    }
  }
  const blockId = blockIdForKey(key);
  if (blockId !== null) {
    rendered.push("", blockId);
  }
  return rendered.join("\n");
}

function unwrapCalloutTitle(
  calloutType: string,
  rawTitle: string,
): { readonly headingText: string; readonly titleNote: string | null } {
  if (calloutType === "info") {
    const commandMatch = commandTitleNotePattern.exec(rawTitle);
    if (commandMatch !== null && commandMatch[1] !== undefined) {
      return {
        headingText: rawTitle.slice(0, commandMatch.index).trim(),
        titleNote: `written ${commandMatch[1]}`,
      };
    }
    const generatedMatch = generatedTitleNotePattern.exec(rawTitle);
    if (generatedMatch !== null && generatedMatch[1] !== undefined) {
      return {
        headingText: rawTitle.slice(0, generatedMatch.index).trim(),
        titleNote: `rebuilt nightly, last ${generatedMatch[1]}`,
      };
    }
  }
  return { headingText: rawTitle.trim(), titleNote: null };
}

function stripQuotePrefix(line: string): string {
  if (line.startsWith("> ")) return line.slice(2);
  if (line.startsWith(">")) {
    const rest = line.slice(1);
    return rest.trim() === "" ? "" : rest;
  }
  return line;
}

function withoutBlockIdLine(
  lines: readonly string[],
  key: BlockKey,
): readonly string[] {
  let end = lines.length;
  while (end > 0 && (lines[end - 1] ?? "").trim() === "") end -= 1;
  const expectedBlockId = blockIdForKey(key);
  if (
    expectedBlockId === null ||
    end === 0 ||
    (lines[end - 1] ?? "").trim() !== expectedBlockId
  ) {
    return lines.slice(0, end);
  }
  end -= 1;
  while (end > 0 && (lines[end - 1] ?? "").trim() === "") end -= 1;
  return lines.slice(0, end);
}

function malformed(detail: string): CalloutRead {
  return { plain: null, appearance: { kind: "malformed", detail } };
}

export function readCallout(
  key: BlockKey,
  interior: readonly string[],
): CalloutRead {
  const lines = withoutBlockIdLine(interior, key);
  const title = calloutStartPattern.exec(lines[0] ?? "");
  if (title === null) {
    return malformed(`Block "${key}" does not open with a callout line.`);
  }
  if (lines.slice(1).some((line) => !line.startsWith(">"))) {
    return malformed(`Block "${key}" holds a line outside its callout.`);
  }
  const calloutType = (title[1] ?? "").toLowerCase();
  const { headingText, titleNote } = unwrapCalloutTitle(
    calloutType,
    (title[3] ?? "").trim(),
  );
  const bodyLines = lines.slice(1).map(stripQuotePrefix);
  const trimmedBody =
    bodyLines.length > 0 && bodyLines[0] === ""
      ? bodyLines.slice(1)
      : bodyLines;
  return {
    plain: normalizePlainBlock(
      [`### ${headingText}`, ...trimmedBody].join("\n"),
    ),
    appearance: {
      kind: "callout",
      callout: calloutType,
      titleNote,
      folded: title[2] === "-",
      hasClosingLine: false,
    },
  };
}

export function mountTimeZoneFault(
  timeZone: string | undefined,
): SurfaceFault | null {
  if (timeZone === undefined || parseTimeZoneName(timeZone) !== null) {
    return null;
  }
  return {
    kind: "invalid-edit",
    repair: refusalLine({
      problem: `Invalid mount time zone "${timeZone}".`,
      repair:
        'mount the Obsidian surface with timeZone "UTC" or an IANA time zone name containing "/" accepted by Intl (such as "Europe/Lisbon"), or omit it.',
    }),
  };
}

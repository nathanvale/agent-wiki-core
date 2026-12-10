import { withoutContactValues } from "../../../contact-values/rules.ts";
import type { LocalDay } from "../../../shared/local-day/rules.ts";
import { emptyNextCueLine } from "../../../shared/generated-blocks/rules.ts";
import {
  type ReadThroughState,
  formatReadThrough,
} from "../../section/provenance/read-through/rules.ts";

const weekdays = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

const fullMonths = [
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

function formatFullLocalDay(day: LocalDay): string {
  const year = Number.parseInt(day.slice(0, 4), 10);
  const month = Number.parseInt(day.slice(5, 7), 10);
  const dayOfMonth = Number.parseInt(day.slice(8, 10), 10);
  const utc = new Date(Date.UTC(year, month - 1, dayOfMonth));
  const weekday = weekdays[utc.getUTCDay()] ?? "Sunday";
  const monthName = fullMonths[month - 1] ?? "January";
  return `${weekday} ${String(dayOfMonth)} ${monthName}`;
}

export function formatBriefText(raw: string): string {
  const sanitized = withoutContactValues(raw, { mode: "note-body" });
  return sanitized.replaceAll("[", "\\[").replaceAll("]", "\\]");
}

export function formatComingUpCell(raw: string): string {
  const sanitized = withoutContactValues(raw, { mode: "note-body" });
  return sanitized.replaceAll("|", "\\|");
}

export function formatNextLine(input: {
  readonly day: LocalDay | null;
  readonly planWhat: string | null;
  readonly chapterKey: string | null;
}): {
  readonly line: string;
  readonly nextTimeField: string | null;
} {
  if (input.day === null) {
    return { line: emptyNextCueLine, nextTimeField: null };
  }
  const dateText = formatFullLocalDay(input.day);
  const linkSuffix =
    input.chapterKey === null
      ? ""
      : ` ([${input.chapterKey}](#^c-${input.chapterKey}))`;
  if (input.planWhat === null) {
    return {
      line: `- **Next:** ${dateText}${linkSuffix}`,
      nextTimeField: input.day,
    };
  }
  const sanitizedPlan = withoutContactValues(input.planWhat, {
    mode: "note-body",
  });
  const escapedPlan = formatBriefText(input.planWhat);
  const commaIndex = escapedPlan.indexOf(", ");
  const phrased =
    commaIndex === -1
      ? `${escapedPlan} on ${dateText}`
      : `${escapedPlan.slice(0, commaIndex)} on ${dateText}, ${escapedPlan.slice(commaIndex + 2)}`;
  return {
    line: `- **Next:** ${phrased}${linkSuffix}`,
    nextTimeField: `${input.day} · ${sanitizedPlan}`,
  };
}

export function formatComingUpTable(input: {
  readonly heading: string;
  readonly rows: readonly {
    readonly date: LocalDay | null;
    readonly what: string;
  }[];
}): string {
  const lines: string[] = [
    `### ${input.heading}`,
    "| Date | What |",
    "| --- | --- |",
    ...input.rows.map((row) => `| ${row.date ?? "no date"} | ${row.what} |`),
  ];
  return lines.join("\n");
}

export function formatGeneratedBlockFields(input: {
  readonly evidenceByPosition: ReadonlyMap<number, readonly string[]>;
  readonly readThrough: ReadThroughState;
}): string {
  const positions = [...input.evidenceByPosition.keys()].toSorted(
    (left, right) => left - right,
  );
  const mapText =
    positions.length === 0
      ? "none"
      : positions
          .map((position) => {
            const entries = input.evidenceByPosition.get(position) ?? [];
            return `${String(position)}: ${entries.join(", ")}`;
          })
          .join(" | ");
  return `claim evidence ${mapText}; read ${formatReadThrough(input.readThrough)}`;
}

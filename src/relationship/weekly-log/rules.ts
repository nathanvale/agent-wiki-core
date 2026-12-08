import { z } from "zod";
import type { RecordId } from "../../note-surface/rules.ts";
import {
  type LocalDay,
  type LogWeek,
  type WeeklyLogFileKey,
  parseLocalDay,
} from "../../shared/local-day/rules.ts";
import { hasControlCharacter } from "../../shared/text/rules.ts";

const logRowIdSchema = z
  .string()
  .regex(/^L[1-9]\d*$/)
  .brand<"LogRowId">();

const logRowSummaryTextSchema = z
  .string()
  .refine(
    (value) =>
      value.length >= 1 &&
      value.length <= 200 &&
      value !== "-" &&
      value.trim().length > 0 &&
      !hasControlCharacter(value),
  )
  .brand<"LogRowSummaryText">();

const weeklyLogRelativePathSchema = z
  .string()
  .regex(/^weekly-log\/\d{4}\.tsv$/)
  .brand<"WeeklyLogRelativePath">();

const bytesSchema = z.int().min(0).brand<"Bytes">();
const logRowCountSchema = z.int().min(0).brand<"LogRowCount">();
const countedRowTotalSchema = z.int().min(0).brand<"CountedRowTotal">();

export type LogRowId = z.infer<typeof logRowIdSchema>;
export type LogRowSummaryText = z.infer<typeof logRowSummaryTextSchema>;
export type WeeklyLogRelativePath = z.infer<typeof weeklyLogRelativePathSchema>;
export type Bytes = z.infer<typeof bytesSchema>;
export type LogRowCount = z.infer<typeof logRowCountSchema>;
export type CountedRowTotal = z.infer<typeof countedRowTotalSchema>;

export const weeklyLogFileLimitBytes: Bytes = bytesSchema.parse(
  4 * 1024 * 1024,
);
export const maxWeeklyLogFiles = 256;
export const weeklyLogHeader =
  "id\tdate\tweek\trecord\tkind\twhat\tevent\tevidence\trefs\tarchetype\tlevel\tseal";

export function parseLogRowId(value: unknown): LogRowId | null {
  const parsed = logRowIdSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function logRowNumberOf(id: LogRowId): number {
  return Number.parseInt(id.slice(1), 10);
}

export function parseLogRowSummaryText(
  value: unknown,
): LogRowSummaryText | null {
  const parsed = logRowSummaryTextSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function parseWeeklyLogRelativePath(
  value: unknown,
): WeeklyLogRelativePath | null {
  const parsed = weeklyLogRelativePathSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function parseBytes(value: unknown): Bytes | null {
  const parsed = bytesSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function parseLogRowCount(value: unknown): LogRowCount | null {
  const parsed = logRowCountSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function parseCountedRowTotal(value: unknown): CountedRowTotal | null {
  const parsed = countedRowTotalSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

type LogKindRule = {
  readonly labelRule: "checked" | "exempt";
};

const referenceRequiredLogKinds = {
  correction: { labelRule: "checked" },
  "fact-change": { labelRule: "exempt" },
} as const satisfies Record<string, LogKindRule>;

const referenceOptionalLogKinds = {
  "fact-new": { labelRule: "exempt" },
  plan: { labelRule: "checked" },
  commitment: { labelRule: "checked" },
  booking: { labelRule: "checked" },
  trip: { labelRule: "checked" },
  health: { labelRule: "exempt" },
  "life-event": { labelRule: "checked" },
  milestone: { labelRule: "checked" },
  interaction: { labelRule: "checked" },
  preference: { labelRule: "checked" },
  gift: { labelRule: "checked" },
  conflict: { labelRule: "checked" },
  repair: { labelRule: "checked" },
} as const satisfies Record<string, LogKindRule>;

export type ReferenceRequiredLogKind = keyof typeof referenceRequiredLogKinds;
export type ReferenceOptionalLogKind = keyof typeof referenceOptionalLogKinds;
export type CoreLogKind = ReferenceRequiredLogKind | ReferenceOptionalLogKind;
type LogKindLabelRule = LogKindRule["labelRule"];

const requiredKindEntries: readonly (readonly [
  ReferenceRequiredLogKind,
  LogKindRule,
])[] = [
  ["correction", referenceRequiredLogKinds.correction],
  ["fact-change", referenceRequiredLogKinds["fact-change"]],
];

const optionalKindEntries: readonly (readonly [
  ReferenceOptionalLogKind,
  LogKindRule,
])[] = [
  ["fact-new", referenceOptionalLogKinds["fact-new"]],
  ["plan", referenceOptionalLogKinds.plan],
  ["commitment", referenceOptionalLogKinds.commitment],
  ["booking", referenceOptionalLogKinds.booking],
  ["trip", referenceOptionalLogKinds.trip],
  ["health", referenceOptionalLogKinds.health],
  ["life-event", referenceOptionalLogKinds["life-event"]],
  ["milestone", referenceOptionalLogKinds.milestone],
  ["interaction", referenceOptionalLogKinds.interaction],
  ["preference", referenceOptionalLogKinds.preference],
  ["gift", referenceOptionalLogKinds.gift],
  ["conflict", referenceOptionalLogKinds.conflict],
  ["repair", referenceOptionalLogKinds.repair],
];

const allKindEntries: readonly (readonly [CoreLogKind, LogKindRule])[] = [
  ...requiredKindEntries,
  ...optionalKindEntries,
];

const logKindByRaw: ReadonlyMap<string, CoreLogKind> = new Map(
  allKindEntries.map(([kind]) => [kind, kind]),
);

type LogKindEntry =
  | { readonly requiresRefs: true; readonly kind: ReferenceRequiredLogKind }
  | { readonly requiresRefs: false; readonly kind: ReferenceOptionalLogKind };

const logKindEntryByKind: ReadonlyMap<CoreLogKind, LogKindEntry> = new Map([
  ...requiredKindEntries.map(([kind]): readonly [CoreLogKind, LogKindEntry] => [
    kind,
    { requiresRefs: true, kind },
  ]),
  ...optionalKindEntries.map(([kind]): readonly [CoreLogKind, LogKindEntry] => [
    kind,
    { requiresRefs: false, kind },
  ]),
]);

const labelRuleByKind: ReadonlyMap<CoreLogKind, LogKindLabelRule> = new Map(
  allKindEntries.map(([kind, rule]) => [kind, rule.labelRule]),
);

export const coreLogKindNames: readonly CoreLogKind[] = allKindEntries.map(
  ([kind]) => kind,
);

export function parseLogKind(raw: unknown): CoreLogKind | null {
  if (typeof raw !== "string") return null;
  return logKindByRaw.get(raw) ?? null;
}

export function logKindEntry(kind: CoreLogKind): LogKindEntry {
  const entry = logKindEntryByKind.get(kind);
  if (entry === undefined) {
    throw new Error(`Unknown log kind "${kind}".`);
  }
  return entry;
}

export function isReferenceRequiredLogKind(kind: CoreLogKind): boolean {
  return logKindEntry(kind).requiresRefs;
}

export function logKindLabelRule(kind: CoreLogKind): LogKindLabelRule {
  return labelRuleByKind.get(kind) ?? "checked";
}

export type EventDatePoint =
  | {
      readonly kind: "day";
      readonly raw: string;
      readonly earliest: LocalDay;
      readonly latest: LocalDay;
    }
  | {
      readonly kind: "month";
      readonly raw: string;
      readonly earliest: LocalDay;
      readonly latest: LocalDay;
    }
  | {
      readonly kind: "year";
      readonly raw: string;
      readonly earliest: LocalDay;
      readonly latest: LocalDay;
    };

export type LogEventDate =
  | { readonly kind: "none" }
  | { readonly kind: "single"; readonly point: EventDatePoint }
  | {
      readonly kind: "span";
      readonly from: EventDatePoint;
      readonly through: EventDatePoint;
    };

const monthPointPattern = /^(\d{4})-(0[1-9]|1[0-2])$/;
const yearPointPattern = /^(\d{4})$/;
const monthEndDays: readonly string[] = ["31", "30", "29", "28"];

function lastDayOfMonth(prefix: string): LocalDay | null {
  for (const dayText of monthEndDays) {
    const parsed = parseLocalDay(`${prefix}-${dayText}`);
    if (parsed !== null) return parsed;
  }
  return null;
}

function parseEventDatePoint(raw: string): EventDatePoint | null {
  const fullDay = parseLocalDay(raw);
  if (fullDay !== null) {
    return { kind: "day", raw, earliest: fullDay, latest: fullDay };
  }
  if (monthPointPattern.test(raw)) {
    const earliest = parseLocalDay(`${raw}-01`);
    const latest = lastDayOfMonth(raw);
    if (earliest === null || latest === null) return null;
    return { kind: "month", raw, earliest, latest };
  }
  if (yearPointPattern.test(raw)) {
    const earliest = parseLocalDay(`${raw}-01-01`);
    const latest = parseLocalDay(`${raw}-12-31`);
    if (earliest === null || latest === null) return null;
    return { kind: "year", raw, earliest, latest };
  }
  return null;
}

export function parseEventDate(raw: string): LogEventDate | null {
  if (raw === "-") return { kind: "none" };
  if (raw.includes("..")) {
    const parts = raw.split("..");
    if (parts.length !== 2) return null;
    const fromRaw = parts[0];
    const throughRaw = parts[1];
    if (fromRaw === undefined || throughRaw === undefined) return null;
    const from = parseEventDatePoint(fromRaw);
    const through = parseEventDatePoint(throughRaw);
    if (from === null || through === null) return null;
    if (
      from.earliest > through.earliest ||
      from.latest > through.latest ||
      from.raw === through.raw
    ) {
      return null;
    }
    return { kind: "span", from, through };
  }
  const point = parseEventDatePoint(raw);
  return point === null ? null : { kind: "single", point };
}

export type WeeklyLogEvidenceEntry =
  | {
      readonly kind: "locator";
      readonly source: string;
      readonly reference: string;
      readonly raw: string;
    }
  | {
      readonly kind: "chapter";
      readonly key: string;
      readonly raw: string;
    };

export type LogRowArchetype = { readonly kind: "core" };
export type LogRowSeal = { readonly kind: "unsealed" };
export type LogRowPrivacyLevel = "normal" | "high";

type WeeklyLogRowBase = {
  readonly id: LogRowId;
  readonly date: LocalDay;
  readonly week: LogWeek;
  readonly record: RecordId;
  readonly what: LogRowSummaryText;
  readonly eventDate: LogEventDate;
  readonly evidence: readonly [
    WeeklyLogEvidenceEntry,
    ...WeeklyLogEvidenceEntry[],
  ];
  readonly archetype: LogRowArchetype;
  readonly level: LogRowPrivacyLevel;
  readonly seal: LogRowSeal;
  readonly file: WeeklyLogRelativePath;
  readonly fileKey: WeeklyLogFileKey;
  readonly line: number;
};

export type WeeklyLogRow =
  | (WeeklyLogRowBase & {
      readonly kind: ReferenceRequiredLogKind;
      readonly refs: readonly [LogRowId, ...LogRowId[]];
    })
  | (WeeklyLogRowBase & {
      readonly kind: ReferenceOptionalLogKind;
      readonly refs: readonly LogRowId[];
    });

export type RawWeeklyLogFields = {
  readonly id: string;
  readonly date: string;
  readonly week: string;
  readonly record: string;
  readonly kind: string;
  readonly what: string;
  readonly event: string;
  readonly evidence: string;
  readonly refs: string;
  readonly archetype: string;
  readonly level: string;
  readonly seal: string;
};

export type WeeklyLogFindingKind =
  | "log-unreadable"
  | "log-file-shape"
  | "log-header-invalid"
  | "log-row-shape"
  | "log-row-id"
  | "log-row-week"
  | "log-row-date"
  | "log-row-record"
  | "log-row-kind"
  | "log-row-refs"
  | "log-row-what"
  | "log-row-event-date"
  | "log-row-evidence"
  | "log-row-archetype"
  | "log-row-level"
  | "log-row-seal"
  | "log-record-missing"
  | "log-evidence-undeclared-source"
  | "log-evidence-chapter-missing"
  | "log-quote-run"
  | "log-label-word"
  | "log-contact-value";

export type WeeklyLogFinding = {
  readonly path: string;
  readonly line: number;
  readonly kind: WeeklyLogFindingKind;
  readonly detail: string;
};

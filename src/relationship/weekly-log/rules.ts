import { z } from "zod";
import type { RecordId } from "../../note-surface/rules.ts";
import {
  type LocalDay,
  type LogWeek,
  type WeeklyLogFileKey,
  parseLocalDay,
} from "../../shared/local-day/rules.ts";
import type {
  ArchetypeKindName,
  ArchetypeName,
} from "../archetypes/table/text/rules.ts";
import type { LinkReference } from "../link-guard/rules.ts";

export function hasWeeklyLogControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return true;
  }
  return false;
}

const logRowIdSchema = z
  .string()
  .regex(/^L[1-9]\d*$/)
  .brand<"LogRowId">();

const logRowSummaryTextSchema = z
  .string()
  .refine((value) => {
    const codePointCount = [...value].length;
    return (
      codePointCount >= 1 &&
      codePointCount <= 200 &&
      value !== "-" &&
      value.trim().length > 0 &&
      !hasWeeklyLogControlCharacter(value)
    );
  })
  .brand<"LogRowSummaryText">();

const weeklyLogRelativePathSchema = z
  .string()
  .regex(/^weekly-log\/\d{4}\.tsv$/)
  .brand<"WeeklyLogRelativePath">();

const bytesSchema = z.int().min(0).brand<"Bytes">();
const logRowCountSchema = z.int().min(0).brand<"LogRowCount">();
const countedRowTotalSchema = z.int().min(0).brand<"CountedRowTotal">();
const rowSealValueSchema = z
  .string()
  .regex(/^[0-9a-f]{64}$/)
  .brand<"RowSealValue">();
const rowSealPrefix = "v1:sha256:";

export type LogRowId = z.infer<typeof logRowIdSchema>;
export type WeeklyLogRowRecords =
  | {
      readonly kind: "available";
      readonly records: ReadonlyMap<LogRowId, RecordId>;
    }
  | { readonly kind: "unavailable" };
export type LogRowSummaryText = z.infer<typeof logRowSummaryTextSchema>;
export type WeeklyLogRelativePath = z.infer<typeof weeklyLogRelativePathSchema>;
export type Bytes = z.infer<typeof bytesSchema>;
export type LogRowCount = z.infer<typeof logRowCountSchema>;
export type CountedRowTotal = z.infer<typeof countedRowTotalSchema>;
export type RowSealValue = z.infer<typeof rowSealValueSchema>;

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

export function parseRowSealValue(value: unknown): RowSealValue | null {
  const parsed = rowSealValueSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function formatRowSeal(value: RowSealValue): string {
  return `${rowSealPrefix}${value}`;
}

export function parseLogRowSeal(raw: string): LogRowSeal {
  if (raw === "-") return { kind: "unsealed" };
  if (!raw.startsWith(rowSealPrefix)) return { kind: "malformed" };
  const value = parseRowSealValue(raw.slice(rowSealPrefix.length));
  return value === null ? { kind: "malformed" } : { kind: "sealed", value };
}

type ReferenceRequiredLogKindRule = {
  readonly kind: string;
  readonly requiresRefs: true;
  readonly labelRule: "checked" | "exempt";
};

type ReferenceOptionalLogKindRule = {
  readonly kind: string;
  readonly requiresRefs: false;
  readonly labelRule: "checked" | "exempt";
};

const referenceRequiredLogKinds = {
  correction: {
    kind: "correction",
    requiresRefs: true,
    labelRule: "checked",
  },
  "fact-change": {
    kind: "fact-change",
    requiresRefs: true,
    labelRule: "exempt",
  },
  "pattern-confirmed": {
    kind: "pattern-confirmed",
    requiresRefs: true,
    labelRule: "checked",
  },
  "pattern-dismissed": {
    kind: "pattern-dismissed",
    requiresRefs: true,
    labelRule: "checked",
  },
} as const satisfies Record<string, ReferenceRequiredLogKindRule>;

const referenceOptionalLogKinds = {
  "fact-new": { kind: "fact-new", requiresRefs: false, labelRule: "exempt" },
  plan: { kind: "plan", requiresRefs: false, labelRule: "checked" },
  commitment: { kind: "commitment", requiresRefs: false, labelRule: "checked" },
  booking: { kind: "booking", requiresRefs: false, labelRule: "checked" },
  trip: { kind: "trip", requiresRefs: false, labelRule: "checked" },
  health: { kind: "health", requiresRefs: false, labelRule: "exempt" },
  "life-event": {
    kind: "life-event",
    requiresRefs: false,
    labelRule: "checked",
  },
  milestone: { kind: "milestone", requiresRefs: false, labelRule: "checked" },
  interaction: {
    kind: "interaction",
    requiresRefs: false,
    labelRule: "checked",
  },
  preference: { kind: "preference", requiresRefs: false, labelRule: "checked" },
  gift: { kind: "gift", requiresRefs: false, labelRule: "checked" },
  conflict: { kind: "conflict", requiresRefs: false, labelRule: "checked" },
  repair: { kind: "repair", requiresRefs: false, labelRule: "checked" },
} as const satisfies Record<string, ReferenceOptionalLogKindRule>;

export type ReferenceRequiredLogKind = keyof typeof referenceRequiredLogKinds;
export type ReferenceOptionalLogKind = keyof typeof referenceOptionalLogKinds;
export type CoreLogKind = ReferenceRequiredLogKind | ReferenceOptionalLogKind;
type LogKindLabelRule = (
  | ReferenceRequiredLogKindRule
  | ReferenceOptionalLogKindRule
)["labelRule"];
export type LogKind =
  | { readonly kind: "core"; readonly name: CoreLogKind }
  | { readonly kind: "archetype"; readonly name: ArchetypeKindName };

const logKindRules = {
  ...referenceRequiredLogKinds,
  ...referenceOptionalLogKinds,
} as const satisfies {
  readonly [K in CoreLogKind]: (
    | ReferenceRequiredLogKindRule
    | ReferenceOptionalLogKindRule
  ) & { readonly kind: K };
};

export const coreLogKindNames: readonly CoreLogKind[] = Object.values(
  logKindRules,
).map((entry) => entry.kind);

const logKindByRaw: ReadonlyMap<string, CoreLogKind> = new Map(
  coreLogKindNames.map((kind) => [kind, kind]),
);

type LogKindEntry =
  | { readonly requiresRefs: true; readonly kind: ReferenceRequiredLogKind }
  | { readonly requiresRefs: false; readonly kind: ReferenceOptionalLogKind };

export function parseLogKind(raw: unknown): CoreLogKind | null {
  if (typeof raw !== "string") return null;
  return logKindByRaw.get(raw) ?? null;
}

export function logKindEntry(kind: CoreLogKind): LogKindEntry {
  return logKindRules[kind];
}

export function isReferenceRequiredLogKind(kind: CoreLogKind): boolean {
  return logKindEntry(kind).requiresRefs;
}

export function logKindLabelRule(kind: CoreLogKind): LogKindLabelRule {
  return logKindRules[kind].labelRule;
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
    }
  | {
      readonly kind: "link";
      readonly reference: LinkReference;
      readonly raw: string;
    };

export type LogRowArchetype =
  | { readonly kind: "core" }
  | { readonly kind: "named"; readonly name: ArchetypeName };
export type LogRowSeal =
  | { readonly kind: "unsealed" }
  | { readonly kind: "sealed"; readonly value: RowSealValue }
  | { readonly kind: "malformed" };
export type LogRowPrivacyLevel = "normal" | "high" | "strictest";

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
      readonly kind: {
        readonly kind: "core";
        readonly name: ReferenceRequiredLogKind;
      };
      readonly refs: readonly [LogRowId, ...LogRowId[]];
    })
  | (WeeklyLogRowBase & {
      readonly kind:
        | {
            readonly kind: "core";
            readonly name: ReferenceOptionalLogKind;
          }
        | {
            readonly kind: "archetype";
            readonly name: ArchetypeKindName;
          };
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
  | "evidence-link-malformed"
  | "shape-link-wrapped"
  | "log-row-archetype"
  | "log-row-level"
  | "log-row-seal"
  | "log-record-missing"
  | "log-evidence-undeclared-source"
  | "log-evidence-chapter-missing"
  | "log-quote-run"
  | "log-label-word"
  | "log-contact-value"
  | "pattern-kind-mixed"
  | "pattern-refs-one-window"
  | "row-withheld";

export type WeeklyLogFinding = {
  readonly path: string;
  readonly line: number;
  readonly kind: WeeklyLogFindingKind;
  readonly detail: string;
};

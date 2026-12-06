import { stringOption } from "agent-wiki-core/commands";
import type {
  BlockAppearance,
  HeaderFieldWrite,
  HeaderValue,
  ObservedBlock,
  PrivacyLevel,
  SectionEditEntry,
} from "agent-wiki-core/notes";

export const recordOption = stringOption(
  "--record",
  "Record ID to write to.",
  true,
);
export const sectionOption = stringOption(
  "--section",
  "Section heading to write to.",
  false,
);
export const keyOption = stringOption("--key", "Block key to write.", true);
export const plainOption = stringOption(
  "--plain",
  "Plain form of the block.",
  true,
);
export const writtenOnOption = stringOption(
  "--written-on",
  "Date or timestamp for command or generated appearance; --written-at overrides it for a generated appearance when both are given.",
  false,
);
export const writtenAtOption = stringOption(
  "--written-at",
  "Instant to stamp on the block entry and generated appearance.",
  false,
);
export const fieldsOption = stringOption(
  "--fields",
  "Single-line provenance fields for the block entry.",
  false,
);
export const omitOption = {
  name: "--omit",
  aliases: [],
  summary:
    "Block key to leave out of the section edit; repeat to omit several.",
  required: false,
  repeatable: true,
  value: {
    kind: "string",
    minLength: 1,
    maxLength: 256,
    choices: null,
    pattern: null,
  },
} as const;
export const headerFieldsOption = stringOption(
  "--header-fields",
  "JSON array of header field writes.",
  false,
);

export const appearanceOption = {
  name: "--appearance",
  aliases: [],
  summary: "Block appearance kind.",
  required: false,
  repeatable: false,
  value: {
    kind: "string",
    minLength: 1,
    maxLength: 32,
    choices: ["command", "approved", "draft", "generated"],
    pattern: null,
  },
} as const;

export const privacyOption = {
  name: "--privacy",
  aliases: [],
  summary: "Privacy level of the target note.",
  required: false,
  repeatable: false,
  value: {
    kind: "string",
    minLength: 1,
    maxLength: 32,
    choices: ["normal", "high", "strictest"],
    pattern: null,
  },
} as const;

const defaultWrittenOn = "2027-03-01";
const dateOnlyPattern = /^(\d{4})-(\d{2})-(\d{2})$/;
const dateMinutePattern = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
const offsetInstantPattern =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|([+-])(\d{2}):(\d{2}))$/;
const noOffsetSecondsPattern =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/;

const acceptedTimeFormsRepair =
  "Repair: pass YYYY-MM-DD, YYYY-MM-DDTHH:MM (UTC), or an instant with Z or +HH:MM/-HH:MM offset.";

type WrittenTimeFlag = "--written-on" | "--written-at";

type ParsedWriteTime = {
  readonly raw: string;
  readonly utcInstant: string;
  readonly utcDay: string;
  readonly hasExplicitOffset: boolean;
};

type ParseWriteTimeOutcome =
  | { readonly ok: true; readonly value: ParsedWriteTime }
  | { readonly ok: false; readonly message: string };

type BlockWriteTimes = {
  readonly writtenOn: string;
  readonly writtenAt: string | undefined;
  readonly rebuiltAt: string;
};

type ResolveBlockWriteTimesOutcome =
  | { readonly ok: true; readonly times: BlockWriteTimes }
  | { readonly ok: false; readonly message: string };

function invalidWriteTime(
  flag: WrittenTimeFlag,
  raw: string,
  cause: string,
): { readonly ok: false; readonly message: string } {
  return {
    ok: false,
    message: `Invalid ${flag} "${raw}": ${cause}. ${acceptedTimeFormsRepair}`,
  };
}

function isValidCalendarDate(
  year: number,
  month: number,
  day: number,
): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const candidate = new Date(Date.UTC(year, month - 1, day));
  return (
    candidate.getUTCFullYear() === year &&
    candidate.getUTCMonth() === month - 1 &&
    candidate.getUTCDate() === day
  );
}

function parseOffsetInstant(
  flag: WrittenTimeFlag,
  raw: string,
  match: RegExpExecArray,
): ParseWriteTimeOutcome {
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] === undefined ? 0 : Number(match[6]);
  const fraction = match[7] ?? "";
  const offsetToken = match[8];
  const offsetSign = match[9];
  const offsetHour = match[10] === undefined ? 0 : Number(match[10]);
  const offsetMinute = match[11] === undefined ? 0 : Number(match[11]);

  const validTime =
    isValidCalendarDate(year, month, day) &&
    hour <= 23 &&
    minute <= 59 &&
    second <= 59 &&
    offsetHour <= 23 &&
    offsetMinute <= 59;
  if (!validTime) {
    return invalidWriteTime(flag, raw, "out-of-range date or time component");
  }

  const millisecond =
    fraction === "" ? 0 : Number(fraction.slice(0, 3).padEnd(3, "0"));
  const signedOffsetMinutes =
    offsetToken === "Z"
      ? 0
      : (offsetSign === "+" ? 1 : -1) * (offsetHour * 60 + offsetMinute);
  const epochMs =
    Date.UTC(year, month - 1, day, hour, minute, second, millisecond) -
    signedOffsetMinutes * 60_000;
  const utcInstant = new Date(epochMs).toISOString();
  return {
    ok: true,
    value: {
      raw,
      utcInstant,
      utcDay: utcInstant.slice(0, 10),
      hasExplicitOffset: true,
    },
  };
}

function parseBlockWriteTime(
  flag: WrittenTimeFlag,
  raw: string,
): ParseWriteTimeOutcome {
  const dateMatch = dateOnlyPattern.exec(raw);
  if (dateMatch !== null) {
    const year = Number(dateMatch[1]);
    const month = Number(dateMatch[2]);
    const day = Number(dateMatch[3]);
    if (!isValidCalendarDate(year, month, day)) {
      return invalidWriteTime(flag, raw, "out-of-range date or time component");
    }
    return {
      ok: true,
      value: {
        raw,
        utcInstant: `${raw}T00:00:00.000Z`,
        utcDay: raw,
        hasExplicitOffset: false,
      },
    };
  }

  const minuteMatch = dateMinutePattern.exec(raw);
  if (minuteMatch !== null) {
    const year = Number(minuteMatch[1]);
    const month = Number(minuteMatch[2]);
    const day = Number(minuteMatch[3]);
    const hour = Number(minuteMatch[4]);
    const minute = Number(minuteMatch[5]);
    if (!isValidCalendarDate(year, month, day) || hour > 23 || minute > 59) {
      return invalidWriteTime(flag, raw, "out-of-range date or time component");
    }
    return {
      ok: true,
      value: {
        raw,
        utcInstant: `${raw}:00.000Z`,
        utcDay: raw.slice(0, 10),
        hasExplicitOffset: false,
      },
    };
  }

  const offsetMatch = offsetInstantPattern.exec(raw);
  if (offsetMatch !== null) {
    return parseOffsetInstant(flag, raw, offsetMatch);
  }

  const cause = noOffsetSecondsPattern.test(raw)
    ? "missing timezone offset"
    : "unrecognized date or instant format";
  return invalidWriteTime(flag, raw, cause);
}

type BlockWriteTimeFallback = "default-instant" | "ingestion-clock";

export function resolveBlockWriteTimes(options: {
  readonly rawWrittenOn: string | undefined;
  readonly rawWrittenAt: string | undefined;
  readonly fallback: BlockWriteTimeFallback;
}): ResolveBlockWriteTimesOutcome {
  const { rawWrittenOn, rawWrittenAt, fallback } = options;
  const parsedWrittenOn =
    rawWrittenOn === undefined
      ? null
      : parseBlockWriteTime("--written-on", rawWrittenOn);
  if (parsedWrittenOn !== null && !parsedWrittenOn.ok) {
    return parsedWrittenOn;
  }
  const parsedWrittenAt =
    rawWrittenAt === undefined
      ? null
      : parseBlockWriteTime("--written-at", rawWrittenAt);
  if (parsedWrittenAt !== null && !parsedWrittenAt.ok) {
    return parsedWrittenAt;
  }
  const writtenOn =
    rawWrittenOn ??
    (parsedWrittenAt === null
      ? defaultWrittenOn
      : parsedWrittenAt.value.utcDay);
  const defaultWrittenAt =
    fallback === "ingestion-clock"
      ? undefined
      : `${defaultWrittenOn}T00:00:00.000Z`;
  const writtenAt =
    parsedWrittenAt !== null
      ? parsedWrittenAt.value.hasExplicitOffset
        ? parsedWrittenAt.value.raw
        : parsedWrittenAt.value.utcInstant
      : parsedWrittenOn !== null
        ? parsedWrittenOn.value.utcInstant
        : defaultWrittenAt;
  const rebuiltAt = rawWrittenAt ?? writtenOn;
  return { ok: true, times: { writtenOn, writtenAt, rebuiltAt } };
}

export function buildAppearance(
  rawKind: string | undefined,
  writtenOn: string,
  rebuiltAt: string,
): BlockAppearance {
  switch (rawKind ?? "command") {
    case "approved":
      return { kind: "approved", folded: true };
    case "draft":
      return { kind: "draft" };
    case "generated":
      return { kind: "generated", rebuiltAt };
    default:
      return { kind: "command", writtenOn };
  }
}

export function parsePrivacyLevel(raw: string | undefined): PrivacyLevel {
  if (raw === "high" || raw === "strictest") return raw;
  return "normal";
}

export function buildSectionEdit(
  baseBlocks: readonly ObservedBlock[],
  key: string,
  plain: string,
  appearance: BlockAppearance,
  omitKeys: ReadonlySet<string>,
): readonly SectionEditEntry[] {
  const edit: SectionEditEntry[] = [];
  let replaced = false;
  for (const block of baseBlocks) {
    if (block.key === key) {
      if (!replaced) {
        edit.push({ kind: "put", block: { key, plain, appearance } });
        replaced = true;
      }
    } else if (!omitKeys.has(block.key)) {
      edit.push({ kind: "keep", block });
    }
  }
  if (!replaced) {
    edit.push({ kind: "put", block: { key, plain, appearance } });
  }
  return edit;
}

export function parseHeaderFieldWrites(
  raw: string | undefined,
):
  | { readonly ok: true; readonly writes: readonly HeaderFieldWrite[] }
  | { readonly ok: false; readonly message: string } {
  if (raw === undefined) return { ok: true, writes: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, message: "Invalid JSON for --header-fields." };
  }
  if (!Array.isArray(parsed)) {
    return { ok: false, message: "--header-fields must be a JSON array." };
  }
  const writes: HeaderFieldWrite[] = [];
  for (const rawItem of parsed) {
    const item: unknown = rawItem;
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      return {
        ok: false,
        message: "Each entry in --header-fields must be an object.",
      };
    }
    const record = new Map<string, unknown>(Object.entries(item));
    const name = record.get("name");
    if (typeof name !== "string") {
      return {
        ok: false,
        message: "Each entry in --header-fields must have a string name.",
      };
    }
    const entry: { name: string; value: HeaderValue } = { name, value: null };
    Object.defineProperty(entry, "value", {
      value: record.get("value"),
      enumerable: true,
      writable: true,
      configurable: true,
    });
    writes.push(entry);
  }
  return { ok: true, writes };
}

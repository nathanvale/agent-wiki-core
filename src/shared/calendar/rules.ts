import { z } from "zod";
import { clockFault, readClock } from "../clock/rules.ts";
import type { ClockSettingKey } from "../clock/rules.ts";
import { localDayOf, parseTimeZoneName } from "../local-day/rules.ts";
import type { LocalDay, TimeZoneName } from "../local-day/rules.ts";
import { refusalLine } from "../refusal-line.ts";

export type CalendarRead =
  | { readonly ok: true; readonly instant: Date; readonly day: LocalDay }
  | { readonly ok: false; readonly message: string };

type CalendarReading = {
  read(): CalendarRead;
  dayOf(instant: Date): LocalDay;
};

export type DeclaredCalendar = CalendarReading & {
  readonly kind: "declared";
  readonly timeZone: TimeZoneName;
};

export type DefaultUtcCalendar = CalendarReading & {
  readonly kind: "default-utc";
};

export type WikiCalendar = DeclaredCalendar | DefaultUtcCalendar;

export type Calendars =
  | {
      readonly zone: "declared";
      readonly family: DeclaredCalendar;
      readonly ingestion: DeclaredCalendar;
      readonly relationship: DeclaredCalendar;
    }
  | {
      readonly zone: "default-utc";
      readonly family: DefaultUtcCalendar;
      readonly ingestion: DefaultUtcCalendar;
      readonly relationship: DefaultUtcCalendar;
    };

export type CalendarSettings = {
  readonly calendarTimeZone: unknown;
  readonly relationshipTimeZone: unknown;
  readonly calendarClock: unknown;
  readonly familyClock: unknown;
  readonly ingestionClock: unknown;
  readonly relationshipClock: unknown;
  readonly zone: "required" | "optional";
};

type ClockSource = {
  readonly clock: (() => Date) | undefined;
  readonly key: ClockSettingKey;
};

type TimeZoneSettingKey = "calendar.timeZone" | "relationship.timeZone";

const clockFunctionSchema = z.custom<() => Date>(
  (value) => typeof value === "function",
);

function parseOptionalClock(
  value: unknown,
  key: ClockSettingKey,
  prefix: string,
): (() => Date) | undefined {
  const fault = clockFault(value);
  if (fault !== null) {
    throw new Error(
      refusalLine({
        problem: `Invalid ${prefix}: ${fault}.`,
        repair: `pass a function returning a valid Date as ${key} or omit it.`,
      }),
    );
  }
  const parsed = clockFunctionSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

function parseOptionalTimeZone(
  value: unknown,
  key: TimeZoneSettingKey,
): TimeZoneName | undefined {
  if (value === undefined) return undefined;
  const repair = `pass "UTC" or an IANA time zone name containing "/" accepted by Intl (such as "Europe/Lisbon") as ${key}, or omit it.`;
  if (typeof value !== "string") {
    throw new Error(
      refusalLine({
        problem: `Invalid calendar settings: ${key} must be a string.`,
        repair,
      }),
    );
  }
  const parsed = parseTimeZoneName(value);
  if (parsed === null) {
    throw new Error(
      refusalLine({
        problem: `Invalid calendar settings: ${key} "${value}" is not UTC or a valid Intl name with "/".`,
        repair,
      }),
    );
  }
  return parsed;
}

function resolveDeclaredTimeZone(
  settings: CalendarSettings,
): TimeZoneName | undefined {
  const calendarZone = parseOptionalTimeZone(
    settings.calendarTimeZone,
    "calendar.timeZone",
  );
  const relationshipZone = parseOptionalTimeZone(
    settings.relationshipTimeZone,
    "relationship.timeZone",
  );
  if (
    calendarZone !== undefined &&
    relationshipZone !== undefined &&
    calendarZone !== relationshipZone
  ) {
    throw new Error(
      refusalLine({
        problem: `Invalid calendar settings: calendar.timeZone "${calendarZone}" conflicts with relationship.timeZone "${relationshipZone}".`,
        repair:
          "set calendar.timeZone and relationship.timeZone to the same time zone, or omit one of them.",
      }),
    );
  }
  const resolved = calendarZone ?? relationshipZone;
  if (resolved === undefined && settings.zone === "required") {
    throw new Error(
      refusalLine({
        problem:
          "Invalid calendar settings: timeZone is required when both ingestion and relationship are enabled.",
        repair:
          'set calendar.timeZone or relationship.timeZone to "UTC" or an IANA time zone name containing "/" accepted by Intl (such as "Europe/Lisbon").',
      }),
    );
  }
  return resolved;
}

function clockSourceFor(
  subjectClock: (() => Date) | undefined,
  subjectKey: Exclude<ClockSettingKey, "calendar.clock">,
  calendarClock: (() => Date) | undefined,
): ClockSource {
  if (subjectClock !== undefined) {
    return { clock: subjectClock, key: subjectKey };
  }
  if (calendarClock !== undefined) {
    return { clock: calendarClock, key: "calendar.clock" };
  }
  return { clock: undefined, key: subjectKey };
}

function createDeclaredCalendar(
  timeZone: TimeZoneName,
  source: ClockSource,
): DeclaredCalendar {
  return {
    kind: "declared",
    timeZone,
    dayOf(instant: Date): LocalDay {
      return localDayOf(instant, timeZone);
    },
    read(): CalendarRead {
      const outcome = readClock(source.clock, source.key);
      if (!outcome.ok) return outcome;
      return {
        ok: true,
        instant: outcome.now,
        day: localDayOf(outcome.now, timeZone),
      };
    },
  };
}

function createDefaultUtcCalendar(source: ClockSource): DefaultUtcCalendar {
  return {
    kind: "default-utc",
    dayOf(instant: Date): LocalDay {
      return localDayOf(instant, "UTC");
    },
    read(): CalendarRead {
      const outcome = readClock(source.clock, source.key);
      if (!outcome.ok) return outcome;
      return {
        ok: true,
        instant: outcome.now,
        day: localDayOf(outcome.now, "UTC"),
      };
    },
  };
}

export function defaultUtcCalendar(
  key: ClockSettingKey = "calendar.clock",
): DefaultUtcCalendar {
  return createDefaultUtcCalendar({ clock: undefined, key });
}

export function assertCalendars(settings: CalendarSettings): Calendars {
  const timeZone = resolveDeclaredTimeZone(settings);
  const calendarClock = parseOptionalClock(
    settings.calendarClock,
    "calendar.clock",
    "calendar option",
  );
  const familyClock = parseOptionalClock(
    settings.familyClock,
    "family.clock",
    "family option",
  );
  const ingestionClock = parseOptionalClock(
    settings.ingestionClock,
    "ingestion.clock",
    "ingestion option",
  );
  const relationshipClock = parseOptionalClock(
    settings.relationshipClock,
    "relationship.clock",
    "relationship settings",
  );

  const familySource = clockSourceFor(
    familyClock,
    "family.clock",
    calendarClock,
  );
  const ingestionSource = clockSourceFor(
    ingestionClock,
    "ingestion.clock",
    calendarClock,
  );
  const relationshipSource = clockSourceFor(
    relationshipClock,
    "relationship.clock",
    calendarClock,
  );

  if (timeZone !== undefined) {
    return {
      zone: "declared",
      family: createDeclaredCalendar(timeZone, familySource),
      ingestion: createDeclaredCalendar(timeZone, ingestionSource),
      relationship: createDeclaredCalendar(timeZone, relationshipSource),
    };
  }
  return {
    zone: "default-utc",
    family: createDefaultUtcCalendar(familySource),
    ingestion: createDefaultUtcCalendar(ingestionSource),
    relationship: createDefaultUtcCalendar(relationshipSource),
  };
}

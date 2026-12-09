import { describe, expect, test } from "bun:test";
import { stateAddon } from "agent-cli-kernel/addons/state";
import {
  sectionAccessFor,
  stateReportIdentity,
  wikiCoreFor,
} from "agent-wiki-core/commands";
import type {
  IngestionOption,
  RelationshipSettings,
} from "agent-wiki-core/commands";
import { assertCalendars } from "../src/shared/calendar/rules.ts";
import type {
  CalendarRead,
  DefaultUtcCalendar,
} from "../src/shared/calendar/rules.ts";
import {
  isLocalDay,
  isTimeZoneName,
  parseLocalDay,
} from "../src/shared/local-day/rules.ts";
import type { LocalDay } from "../src/shared/local-day/rules.ts";
import { exampleDeclarationsOracle } from "./support/ingestion.ts";
import { ingestionWiki, newStateHome } from "./support/ingestion-wiki.ts";
import {
  defaultCombinedRelationshipSettings,
  defaultRelationshipSettings,
} from "./support/relationship.ts";
import { root } from "./support/wiki.ts";

const cliName = "example-wiki";
const sampleWiki = ingestionWiki();

function validIngestionOption(): IngestionOption {
  const state = stateAddon({
    root: newStateHome(),
    report: stateReportIdentity(cliName),
  });
  return {
    ...exampleDeclarationsOracle,
    state,
  };
}

function relationshipWithoutZone(): RelationshipSettings {
  return {
    ...defaultRelationshipSettings,
    reflectionSource: "reflection",
    reflectionKind: "own-words",
  };
}

function mountWikiCore(options: Readonly<Record<string, unknown>>): unknown {
  return Reflect.apply(wikiCoreFor, undefined, [cliName, options]);
}

function mountSectionAccess(
  options: Readonly<Record<string, unknown>>,
): unknown {
  return Reflect.apply(sectionAccessFor, undefined, [options, sampleWiki]);
}

function baseOptions(
  overrides: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  return {
    repoRoot: root,
    environment: {},
    ...overrides,
  };
}

type MountRefusalCase = {
  readonly title: string;
  readonly buildOptions: () => Readonly<Record<string, unknown>>;
  readonly expectedMessage: string;
};

const mountRefusalCases: readonly MountRefusalCase[] = [
  {
    title:
      "zone conflict between calendar.timeZone Australia/Melbourne and relationship.timeZone America/Los_Angeles",
    buildOptions: () =>
      baseOptions({
        calendar: { timeZone: "Australia/Melbourne" },
        relationship: {
          ...defaultRelationshipSettings,
          timeZone: "America/Los_Angeles",
        },
      }),
    expectedMessage:
      'Invalid calendar settings: calendar.timeZone "Australia/Melbourne" conflicts with relationship.timeZone "America/Los_Angeles". Repair: set calendar.timeZone and relationship.timeZone to the same time zone, or omit one of them.',
  },
  {
    title: "invalid calendar.timeZone that is not a string (10)",
    buildOptions: () =>
      baseOptions({
        calendar: { timeZone: 10 },
      }),
    expectedMessage:
      'Invalid calendar settings: calendar.timeZone must be a string. Repair: pass "UTC" or an IANA time zone name containing "/" accepted by Intl (such as "Europe/Lisbon") as calendar.timeZone, or omit it.',
  },
  {
    title: 'invalid calendar.timeZone with no "/" and not UTC ("Melbourne")',
    buildOptions: () =>
      baseOptions({
        calendar: { timeZone: "Melbourne" },
      }),
    expectedMessage:
      'Invalid calendar settings: calendar.timeZone "Melbourne" is not UTC or a valid Intl name with "/". Repair: pass "UTC" or an IANA time zone name containing "/" accepted by Intl (such as "Europe/Lisbon") as calendar.timeZone, or omit it.',
  },
  {
    title: 'invalid calendar.timeZone in offset form ("GMT+10")',
    buildOptions: () =>
      baseOptions({
        calendar: { timeZone: "GMT+10" },
      }),
    expectedMessage:
      'Invalid calendar settings: calendar.timeZone "GMT+10" is not UTC or a valid Intl name with "/". Repair: pass "UTC" or an IANA time zone name containing "/" accepted by Intl (such as "Europe/Lisbon") as calendar.timeZone, or omit it.',
  },
  {
    title: 'invalid calendar.timeZone in offset form ("+01:00")',
    buildOptions: () =>
      baseOptions({
        calendar: { timeZone: "+01:00" },
      }),
    expectedMessage:
      'Invalid calendar settings: calendar.timeZone "+01:00" is not UTC or a valid Intl name with "/". Repair: pass "UTC" or an IANA time zone name containing "/" accepted by Intl (such as "Europe/Lisbon") as calendar.timeZone, or omit it.',
  },
  {
    title: 'invalid calendar.timeZone unknown name with "/" ("Mars/Olympus")',
    buildOptions: () =>
      baseOptions({
        calendar: { timeZone: "Mars/Olympus" },
      }),
    expectedMessage:
      'Invalid calendar settings: calendar.timeZone "Mars/Olympus" is not UTC or a valid Intl name with "/". Repair: pass "UTC" or an IANA time zone name containing "/" accepted by Intl (such as "Europe/Lisbon") as calendar.timeZone, or omit it.',
  },
  {
    title: "invalid relationship.timeZone that is not a string (10)",
    buildOptions: () =>
      baseOptions({
        relationship: {
          ...defaultRelationshipSettings,
          timeZone: 10,
        },
      }),
    expectedMessage:
      'Invalid calendar settings: relationship.timeZone must be a string. Repair: pass "UTC" or an IANA time zone name containing "/" accepted by Intl (such as "Europe/Lisbon") as relationship.timeZone, or omit it.',
  },
  {
    title:
      'invalid relationship.timeZone with no "/" and not UTC ("Melbourne")',
    buildOptions: () =>
      baseOptions({
        relationship: {
          ...defaultRelationshipSettings,
          timeZone: "Melbourne",
        },
      }),
    expectedMessage:
      'Invalid calendar settings: relationship.timeZone "Melbourne" is not UTC or a valid Intl name with "/". Repair: pass "UTC" or an IANA time zone name containing "/" accepted by Intl (such as "Europe/Lisbon") as relationship.timeZone, or omit it.',
  },
  {
    title: 'invalid relationship.timeZone in offset form ("GMT+10")',
    buildOptions: () =>
      baseOptions({
        relationship: {
          ...defaultRelationshipSettings,
          timeZone: "GMT+10",
        },
      }),
    expectedMessage:
      'Invalid calendar settings: relationship.timeZone "GMT+10" is not UTC or a valid Intl name with "/". Repair: pass "UTC" or an IANA time zone name containing "/" accepted by Intl (such as "Europe/Lisbon") as relationship.timeZone, or omit it.',
  },
  {
    title: 'invalid relationship.timeZone in offset form ("+01:00")',
    buildOptions: () =>
      baseOptions({
        relationship: {
          ...defaultRelationshipSettings,
          timeZone: "+01:00",
        },
      }),
    expectedMessage:
      'Invalid calendar settings: relationship.timeZone "+01:00" is not UTC or a valid Intl name with "/". Repair: pass "UTC" or an IANA time zone name containing "/" accepted by Intl (such as "Europe/Lisbon") as relationship.timeZone, or omit it.',
  },
  {
    title:
      'invalid relationship.timeZone unknown name with "/" ("Mars/Olympus")',
    buildOptions: () =>
      baseOptions({
        relationship: {
          ...defaultRelationshipSettings,
          timeZone: "Mars/Olympus",
        },
      }),
    expectedMessage:
      'Invalid calendar settings: relationship.timeZone "Mars/Olympus" is not UTC or a valid Intl name with "/". Repair: pass "UTC" or an IANA time zone name containing "/" accepted by Intl (such as "Europe/Lisbon") as relationship.timeZone, or omit it.',
  },
  {
    title:
      "required zone missing when ingestion and relationship are enabled and neither zone is set",
    buildOptions: () =>
      baseOptions({
        ingestion: validIngestionOption(),
        relationship: relationshipWithoutZone(),
      }),
    expectedMessage:
      'Invalid calendar settings: timeZone is required when both ingestion and relationship are enabled. Repair: set calendar.timeZone or relationship.timeZone to "UTC" or an IANA time zone name containing "/" accepted by Intl (such as "Europe/Lisbon").',
  },
  {
    title: 'calendar.clock that is not a function ("now")',
    buildOptions: () =>
      baseOptions({
        calendar: { clock: "now" },
      }),
    expectedMessage:
      "Invalid calendar option: clock must be a function returning a Date. Repair: pass a function returning a valid Date as calendar.clock or omit it.",
  },
  {
    title: 'subject clock that is not a function (family.clock: "now")',
    buildOptions: () =>
      baseOptions({
        family: { clock: "now" },
      }),
    expectedMessage:
      "Invalid family option: clock must be a function returning a Date. Repair: pass a function returning a valid Date as family.clock or omit it.",
  },
];

describe("wiki calendar mount refusals at wikiCoreFor and sectionAccessFor", () => {
  for (const entry of mountRefusalCases) {
    test(`wikiCoreFor refuses ${entry.title}`, () => {
      expect(() => mountWikiCore(entry.buildOptions())).toThrow(
        entry.expectedMessage,
      );
    });

    test(`sectionAccessFor refuses ${entry.title}`, () => {
      expect(() => mountSectionAccess(entry.buildOptions())).toThrow(
        entry.expectedMessage,
      );
    });
  }
});

describe("wiki calendar mount accept controls at wikiCoreFor and sectionAccessFor", () => {
  test("both zones set to the same Australia/Melbourne mounts at wikiCoreFor and sectionAccessFor", () => {
    const options = baseOptions({
      calendar: { timeZone: "Australia/Melbourne" },
      relationship: {
        ...defaultRelationshipSettings,
        timeZone: "Australia/Melbourne",
      },
    });
    expect(() => mountWikiCore(options)).not.toThrow();
    expect(() => mountSectionAccess(options)).not.toThrow();
  });

  test("UTC mounts at wikiCoreFor and sectionAccessFor", () => {
    const options = baseOptions({
      calendar: { timeZone: "UTC" },
    });
    expect(() => mountWikiCore(options)).not.toThrow();
    expect(() => mountSectionAccess(options)).not.toThrow();
  });

  test("ingestion and relationship enabled with only calendar.timeZone set mounts chapter commands", () => {
    const options = baseOptions({
      calendar: { timeZone: "Australia/Melbourne" },
      ingestion: validIngestionOption(),
      relationship: relationshipWithoutZone(),
    });
    const mounted = mountWikiCore(options);
    expect(Array.isArray(mounted)).toBe(true);
    if (!Array.isArray(mounted)) return;
    const identities = mounted.map((command: unknown) =>
      typeof command === "object" &&
      command !== null &&
      Object.hasOwn(command, "commandIdentity")
        ? String(Reflect.get(command, "commandIdentity"))
        : "",
    );
    expect(identities).toContain(`${cliName}.chapter.plan`);
    expect(identities).toContain(`${cliName}.chapter.apply`);
    expect(() => mountSectionAccess(options)).not.toThrow();
  });

  test("ingestion alone with no zone mounts with the UTC default at wikiCoreFor and sectionAccessFor", () => {
    const options = baseOptions({
      ingestion: validIngestionOption(),
    });
    expect(() => mountWikiCore(options)).not.toThrow();
    expect(() => mountSectionAccess(options)).not.toThrow();
  });

  test("generated matrix of valid and invalid zone pairs holds across wikiCoreFor and sectionAccessFor", () => {
    const validZones = [
      "UTC",
      "Australia/Melbourne",
      "Europe/Lisbon",
      "America/Los_Angeles",
      "Pacific/Chatham",
    ] as const;
    const invalidZones: readonly unknown[] = [
      10,
      "",
      "Melbourne",
      "EST",
      "GMT+10",
      "+01:00",
      "Mars/Olympus",
    ];

    for (const left of validZones) {
      for (const right of validZones) {
        const options = baseOptions({
          calendar: { timeZone: left },
          relationship: {
            ...defaultCombinedRelationshipSettings,
            timeZone: right,
          },
          ingestion: validIngestionOption(),
        });
        if (left === right) {
          expect(
            () => mountWikiCore(options),
            `${left} === ${right}`,
          ).not.toThrow();
          expect(
            () => mountSectionAccess(options),
            `section ${left} === ${right}`,
          ).not.toThrow();
        } else {
          const expected = `Invalid calendar settings: calendar.timeZone "${left}" conflicts with relationship.timeZone "${right}". Repair: set calendar.timeZone and relationship.timeZone to the same time zone, or omit one of them.`;
          expect(() => mountWikiCore(options), `${left} !== ${right}`).toThrow(
            expected,
          );
          expect(
            () => mountSectionAccess(options),
            `section ${left} !== ${right}`,
          ).toThrow(expected);
        }
      }
    }

    for (const bad of invalidZones) {
      const calendarBad = baseOptions({ calendar: { timeZone: bad } });
      expect(
        () => mountWikiCore(calendarBad),
        `calendar ${String(bad)}`,
      ).toThrow(/calendar\.timeZone.*Repair:/);
      expect(
        () => mountSectionAccess(calendarBad),
        `section calendar ${String(bad)}`,
      ).toThrow(/calendar\.timeZone.*Repair:/);

      const relationshipBad = baseOptions({
        relationship: { ...defaultRelationshipSettings, timeZone: bad },
      });
      expect(
        () => mountWikiCore(relationshipBad),
        `relationship ${String(bad)}`,
      ).toThrow(/relationship\.timeZone.*Repair:/);
      expect(
        () => mountSectionAccess(relationshipBad),
        `section relationship ${String(bad)}`,
      ).toThrow(/relationship\.timeZone.*Repair:/);
    }
  });

  test("local-day guards and default-utc calendar shape match the contract", () => {
    expect(isTimeZoneName("UTC")).toBe(true);
    expect(isTimeZoneName("Australia/Melbourne")).toBe(true);
    expect(isTimeZoneName("Melbourne")).toBe(false);
    expect(isTimeZoneName("GMT+10")).toBe(false);
    expect(isTimeZoneName("+01:00")).toBe(false);
    expect(isTimeZoneName("Mars/Olympus")).toBe(false);

    expect(isLocalDay("2026-12-06")).toBe(true);
    expect(isLocalDay("2024-02-29")).toBe(true);
    expect(isLocalDay("2026-02-29")).toBe(false);
    expect(isLocalDay("2026-13-01")).toBe(false);

    const parsedDay: LocalDay | null = parseLocalDay("2026-12-06");
    expect<string | null>(parsedDay).toBe("2026-12-06");
    expect(parseLocalDay("2026-02-29")).toBeNull();

    const calendars = assertCalendars({
      calendarTimeZone: undefined,
      relationshipTimeZone: undefined,
      calendarClock: () => new Date("2026-12-06T13:00:00Z"),
      familyClock: undefined,
      ingestionClock: undefined,
      relationshipClock: undefined,
      zone: "optional",
    });
    expect(calendars.zone).toBe("default-utc");
    if (calendars.zone !== "default-utc") return;
    const utcCalendar: DefaultUtcCalendar = calendars.family;
    const read: CalendarRead = utcCalendar.read();
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect<string>(read.day).toBe("2026-12-06");
    expect<string>(utcCalendar.dayOf(new Date("2026-12-06T23:59:59Z"))).toBe(
      "2026-12-06",
    );
  });
});

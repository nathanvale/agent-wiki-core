import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { connectorConformance } from "agent-wiki-core/connector-kit";
import type { ConnectorConformanceSubject } from "agent-wiki-core/connector-kit";
import {
  buildCalendarBatch,
  calendarConnectorDeclarations,
  calendarItemOf,
  createCalendarFixtureResolver,
  makeCalendarLocator,
  readCalendarIdentity,
} from "../examples/ingestion/calendar-connector.ts";
import type { CalendarRecord } from "../examples/ingestion/calendar-connector.ts";
import { assertNoLeakInFindings } from "./support/connector-kit-fixtures.ts";
import { testFolder } from "./support/test-folder.ts";

const repoRoot = join(import.meta.dir, "..");
const calendarFixturePath = join(
  repoRoot,
  "examples",
  "ingestion",
  "calendar-fixture.json",
);

function calendarRecords(): readonly [CalendarRecord, CalendarRecord] {
  const first: CalendarRecord = {
    eventUid: "cal-uid-0001",
    calendarName: "personal",
    channel: "meeting",
    record: "person_ada_example",
    occurred: "2026-11-02T09:00:00Z",
    summary: "Coffee near the harbour with Ada.",
  };
  const second: CalendarRecord = {
    eventUid: "cal-uid-0002",
    calendarName: "shared",
    channel: "meeting",
    record: "person_grace_example",
    occurred: "2026-11-05T18:30:00Z",
    summary: "Sunday lunch with Grace.",
  };
  return [first, second];
}

function buildCalendarSubject(
  missingPath: string,
): ConnectorConformanceSubject<CalendarRecord> {
  const [first, second] = calendarRecords();
  const existingLocator = makeCalendarLocator(first);
  const deletedLocator = makeCalendarLocator({
    ...first,
    eventUid: "cal-uid-deleted-9999",
  });
  const unknownVersionLocator = existingLocator.replace("/v1.", "/v2.");
  return {
    source: "calendar",
    declarations: calendarConnectorDeclarations,
    summaryCounted: "counted",
    identityFixture: {
      kind: "source-id",
      sameIdentityEditedContent: {
        original: first,
        edited: { ...first, summary: "Tea near the harbour with Ada." },
      },
    },
    makeLocator: makeCalendarLocator,
    readIdentity: readCalendarIdentity,
    identityOf: (record) => record.eventUid,
    sourceReads: {
      first: [first, second],
      reorderedMoved: [
        { ...second, calendarName: "shared-renamed" },
        { ...first, calendarName: "personal-renamed" },
      ],
    },
    longPrefixRecords: {
      first: {
        ...first,
        eventUid: "shared-calendar-uid-prefix-000000000000000000-one",
      },
      second: {
        ...second,
        eventUid: "shared-calendar-uid-prefix-000000000000000000-two",
      },
    },
    recordedLocators: [
      {
        version: 1,
        locator: existingLocator,
        identity: first.eventUid,
      },
    ],
    sampleBatches: [
      buildCalendarBatch([first, second], {
        from: "2026-11-01T00:00:00Z",
        through: "2026-11-30T00:00:00Z",
      }),
    ],
    scheduledMoveFixture: {
      before: first,
      after: { ...first, occurred: "2026-11-18T11:30:00Z" },
      itemOf: calendarItemOf,
    },
    resolver: {
      live: createCalendarFixtureResolver(calendarFixturePath),
      unreachable: createCalendarFixtureResolver(missingPath),
      existingLocator,
      expectedText: first.summary,
      deletedLocator,
      unknownVersionLocator,
    },
  };
}

describe("spec S ticket 3: scheduled calendar reference connector and scheduledMoveFixture kit check", () => {
  test("reference calendar connector passes connectorConformance with zero findings", async () => {
    const folder = testFolder("connector-kit-calendar-");
    const subject = buildCalendarSubject(join(folder, "missing-calendar.json"));
    const findings = await connectorConformance(subject);
    expect(findings).toEqual([]);
  });

  test("fails when scheduledMoveFixture is omitted on a scheduled source", async () => {
    const folder = testFolder("connector-kit-calendar-");
    const base = buildCalendarSubject(join(folder, "missing-calendar.json"));
    const withoutMove: ConnectorConformanceSubject<CalendarRecord> = {
      source: base.source,
      declarations: base.declarations,
      summaryCounted: base.summaryCounted,
      identityFixture: base.identityFixture,
      makeLocator: base.makeLocator,
      readIdentity: base.readIdentity,
      identityOf: base.identityOf,
      sourceReads: base.sourceReads,
      longPrefixRecords: base.longPrefixRecords,
      recordedLocators: base.recordedLocators,
      sampleBatches: base.sampleBatches,
      resolver: base.resolver,
    };
    const findings = await connectorConformance(withoutMove);
    expect(findings).toEqual([
      { check: "scheduled-move", kind: "scheduled-move-fixture-missing" },
    ]);
    assertNoLeakInFindings(findings);
  });

  test("fails when a moved event changes its locator, item ID, or keeps the same occurred timestamp", async () => {
    const folder = testFolder("connector-kit-calendar-");
    const base = buildCalendarSubject(join(folder, "missing-calendar.json"));
    const moveFixture = base.scheduledMoveFixture;
    if (moveFixture === undefined) {
      throw new Error("Expected scheduledMoveFixture on reference subject.");
    }

    const changedLocator = await connectorConformance({
      ...base,
      scheduledMoveFixture: {
        ...moveFixture,
        itemOf: (record) => {
          const item = calendarItemOf(record);
          return record.occurred === moveFixture.after.occurred
            ? {
                ...item,
                locator: makeCalendarLocator({
                  ...record,
                  eventUid: "cal-uid-moved-secret-9999",
                }),
              }
            : item;
        },
      },
    });
    expect(changedLocator).toEqual([
      { check: "scheduled-move", kind: "scheduled-move-locator-changed" },
    ]);
    assertNoLeakInFindings(changedLocator, ["cal-uid-moved-secret-9999"]);

    const changedId = await connectorConformance({
      ...base,
      scheduledMoveFixture: {
        ...moveFixture,
        itemOf: (record) => {
          const item = calendarItemOf(record);
          return record.occurred === moveFixture.after.occurred
            ? { ...item, id: `${item.id}-secret-new-id` }
            : item;
        },
      },
    });
    expect(changedId).toEqual([
      { check: "scheduled-move", kind: "scheduled-move-id-changed" },
    ]);
    assertNoLeakInFindings(changedId, ["secret-new-id"]);

    const unchangedOccurred = await connectorConformance({
      ...base,
      scheduledMoveFixture: {
        ...moveFixture,
        after: { ...moveFixture.before },
      },
    });
    expect(unchangedOccurred).toEqual([
      { check: "scheduled-move", kind: "scheduled-move-occurred-unchanged" },
    ]);
    assertNoLeakInFindings(unchangedOccurred);
  });

  test("fails cleanly without leaking when itemOf throws or produces an invalid batch item", async () => {
    const folder = testFolder("connector-kit-calendar-");
    const base = buildCalendarSubject(join(folder, "missing-calendar.json"));
    const moveFixture = base.scheduledMoveFixture;
    if (moveFixture === undefined) {
      throw new Error("Expected scheduledMoveFixture on reference subject.");
    }

    const throwing = await connectorConformance({
      ...base,
      scheduledMoveFixture: {
        ...moveFixture,
        itemOf: () => {
          throw new Error("secret-calendar-token-leak");
        },
      },
    });
    expect(throwing).toEqual([
      { check: "scheduled-move", kind: "scheduled-move-item-of-threw" },
    ]);
    assertNoLeakInFindings(throwing, ["secret-calendar-token-leak"]);

    const invalidBatch = await connectorConformance({
      ...base,
      scheduledMoveFixture: {
        ...moveFixture,
        itemOf: (record) => ({
          ...calendarItemOf(record),
          occurred:
            record.occurred === moveFixture.after.occurred
              ? "not-an-instant-secret"
              : record.occurred,
        }),
      },
    });
    expect(invalidBatch).toEqual([
      { check: "scheduled-move", kind: "scheduled-move-batch-invalid" },
    ]);
    assertNoLeakInFindings(invalidBatch, ["not-an-instant-secret"]);
  });

  test("resolves cleanly with scheduled-move-batch-invalid on an extreme timestamp without throwing RangeError", async () => {
    const folder = testFolder("connector-kit-calendar-");
    const base = buildCalendarSubject(join(folder, "missing-calendar.json"));
    const moveFixture = base.scheduledMoveFixture;
    if (moveFixture === undefined) {
      throw new Error("Expected scheduledMoveFixture on reference subject.");
    }

    const extremeTimestamp = "+275760-09-13T00:00:00.000Z";
    const findings = await connectorConformance({
      ...base,
      scheduledMoveFixture: {
        ...moveFixture,
        itemOf: (record) => ({
          ...calendarItemOf(record),
          occurred:
            record.occurred === moveFixture.after.occurred
              ? extremeTimestamp
              : record.occurred,
        }),
      },
    });
    expect(findings).toEqual([
      { check: "scheduled-move", kind: "scheduled-move-batch-invalid" },
    ]);
    assertNoLeakInFindings(findings, [extremeTimestamp]);
  });

  test("fails with scheduled-move-occurred-unchanged when before and after represent the same instant in different formats", async () => {
    const folder = testFolder("connector-kit-calendar-");
    const base = buildCalendarSubject(join(folder, "missing-calendar.json"));
    const moveFixture = base.scheduledMoveFixture;
    if (moveFixture === undefined) {
      throw new Error("Expected scheduledMoveFixture on reference subject.");
    }

    const findings = await connectorConformance({
      ...base,
      scheduledMoveFixture: {
        ...moveFixture,
        before: { ...moveFixture.before, occurred: "2026-11-02T09:00:00Z" },
        after: { ...moveFixture.before, occurred: "2026-11-02T09:00:00.000Z" },
      },
    });
    expect(findings).toEqual([
      { check: "scheduled-move", kind: "scheduled-move-occurred-unchanged" },
    ]);
    assertNoLeakInFindings(findings, [
      "2026-11-02T09:00:00Z",
      "2026-11-02T09:00:00.000Z",
    ]);
  });

  test("makeCalendarLocator refuses over-124-byte eventUid with a Repair action for versioned digest migration", () => {
    const [first] = calendarRecords();
    const oversizedUid = `oversized-secret-${"x".repeat(120)}`;
    let caught: unknown;
    try {
      makeCalendarLocator({ ...first, eventUid: oversizedUid });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    const message = caught instanceof Error ? caught.message : "";
    expect(message).toContain("Repair:");
    expect(message).toMatch(/v2/);
    expect(message).toMatch(/SHA-256/);
    expect(message).toMatch(/v1/);
    expect(message).toMatch(/never truncate/i);
    expect(message).not.toContain(oversizedUid);
  });
});

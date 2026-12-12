import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  calendarCli,
  calendarRecordId,
  calendarSectionHeading,
  createIngestionCalendarWiki,
  createNoteCalendarWiki,
  publishSampleBlock,
  readBlockWrittenAt,
  readCreatedField,
  readReceiptArrivedAt,
  relationshipWithZoneSettings,
  relationshipWithoutZoneSettings,
} from "./support/calendar-fixtures.ts";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import { pushArguments } from "./support/ingestion-wiki.ts";
import { readObject, readString } from "./support/json.ts";
import { noteCreateArgs } from "./support/note-create.ts";

describe("wiki calendar clock precedence", () => {
  test("clock precedence uses family.clock for note create and falls back to calendar.clock for ingestion push", async () => {
    const noteFixture = createNoteCalendarWiki();
    const ingestionFixture = createIngestionCalendarWiki();
    const sharedSettings = {
      calendar: { clock: () => new Date("2026-12-06T12:00:00Z") },
      familyClock: () => new Date("2026-12-05T12:00:00Z"),
      ingestion: true,
    } as const;

    const noteCli = calendarCli({
      ...sharedSettings,
      stateHome: noteFixture.stateHome,
    });
    const created = await noteCli.inProcess(
      noteCreateArgs(noteFixture.wikiRoot, "person", "Precedence Person"),
    );
    expect(created.kind).toBe("envelope");
    if (created.kind !== "envelope") return;
    expect(created.exitCode, created.envelope.message).toBe(0);
    expect(
      readCreatedField(
        join(noteFixture.wikiRoot, "wiki/people/precedence-person.md"),
      ),
    ).toBe("2026-12-05");

    const pushCli = calendarCli({
      ...sharedSettings,
      stateHome: ingestionFixture.stateHome,
    });
    const pushed = await pushCli.inProcess(
      pushArguments(ingestionFixture.wikiRoot, ingestionFixture.batchPath),
    );
    expect(pushed.kind).toBe("envelope");
    if (pushed.kind !== "envelope") return;
    expect(pushed.exitCode, pushed.envelope.message).toBe(0);
    expect(readReceiptArrivedAt(ingestionFixture.storePath)).toEqual([
      "2026-12-06T12:00:00.000Z",
    ]);
  });

  test("distinct subject clocks stay separate for family.clock and ingestion.clock", async () => {
    const noteFixture = createNoteCalendarWiki();
    const ingestionFixture = createIngestionCalendarWiki();
    const sharedSettings = {
      familyClock: () => new Date("2026-12-05T12:00:00Z"),
      ingestion: true,
      ingestionClock: () => new Date("2026-12-07T15:30:00Z"),
    } as const;

    const noteCli = calendarCli({
      ...sharedSettings,
      stateHome: noteFixture.stateHome,
    });
    const created = await noteCli.inProcess(
      noteCreateArgs(noteFixture.wikiRoot, "person", "Separate Clocks"),
    );
    expect(created.kind).toBe("envelope");
    if (created.kind !== "envelope") return;
    expect(created.exitCode, created.envelope.message).toBe(0);
    expect(
      readCreatedField(
        join(noteFixture.wikiRoot, "wiki/people/separate-clocks.md"),
      ),
    ).toBe("2026-12-05");

    const pushCli = calendarCli({
      ...sharedSettings,
      stateHome: ingestionFixture.stateHome,
    });
    const pushed = await pushCli.inProcess(
      pushArguments(ingestionFixture.wikiRoot, ingestionFixture.batchPath),
    );
    expect(pushed.kind).toBe("envelope");
    if (pushed.kind !== "envelope") return;
    expect(pushed.exitCode, pushed.envelope.message).toBe(0);
    expect(readReceiptArrivedAt(ingestionFixture.storePath)).toEqual([
      "2026-12-07T15:30:00.000Z",
    ]);
  });

  test("generated clock precedence combinations pick subject clock before calendar.clock", async () => {
    const cases: readonly {
      readonly label: string;
      readonly hasFamilyClock: boolean;
      readonly hasIngestionClock: boolean;
      readonly expectedCreatedDay: string;
      readonly expectedArrivedAt: string;
    }[] = [
      {
        label: "neither subject clock set",
        hasFamilyClock: false,
        hasIngestionClock: false,
        expectedCreatedDay: "2026-12-06",
        expectedArrivedAt: "2026-12-06T12:00:00.000Z",
      },
      {
        label: "only family.clock set",
        hasFamilyClock: true,
        hasIngestionClock: false,
        expectedCreatedDay: "2026-12-05",
        expectedArrivedAt: "2026-12-06T12:00:00.000Z",
      },
      {
        label: "only ingestion.clock set",
        hasFamilyClock: false,
        hasIngestionClock: true,
        expectedCreatedDay: "2026-12-06",
        expectedArrivedAt: "2026-12-07T09:15:00.000Z",
      },
      {
        label: "both subject clocks set",
        hasFamilyClock: true,
        hasIngestionClock: true,
        expectedCreatedDay: "2026-12-05",
        expectedArrivedAt: "2026-12-07T09:15:00.000Z",
      },
    ];

    for (const [index, entry] of cases.entries()) {
      const noteFixture = createNoteCalendarWiki();
      const ingestionFixture = createIngestionCalendarWiki();
      const clockConfig = {
        calendar: { clock: () => new Date("2026-12-06T12:00:00Z") },
        ...(entry.hasFamilyClock
          ? { familyClock: () => new Date("2026-12-05T12:00:00Z") }
          : {}),
        ingestion: true,
        ...(entry.hasIngestionClock
          ? { ingestionClock: () => new Date("2026-12-07T09:15:00Z") }
          : {}),
      } as const;

      const noteCli = calendarCli({
        ...clockConfig,
        stateHome: noteFixture.stateHome,
      });
      const created = await noteCli.inProcess(
        noteCreateArgs(
          noteFixture.wikiRoot,
          "person",
          `Matrix Case ${String(index + 1)}`,
        ),
      );
      expect(created.kind, entry.label).toBe("envelope");
      if (created.kind !== "envelope") continue;
      expect(
        created.exitCode,
        `${entry.label}: ${created.envelope.message}`,
      ).toBe(0);
      expect(
        readCreatedField(
          join(
            noteFixture.wikiRoot,
            `wiki/people/matrix-case-${String(index + 1)}.md`,
          ),
        ),
        entry.label,
      ).toBe(entry.expectedCreatedDay);

      const pushCli = calendarCli({
        ...clockConfig,
        stateHome: ingestionFixture.stateHome,
      });
      const pushed = await pushCli.inProcess(
        pushArguments(ingestionFixture.wikiRoot, ingestionFixture.batchPath),
      );
      expect(pushed.kind, entry.label).toBe("envelope");
      if (pushed.kind !== "envelope") continue;
      expect(
        pushed.exitCode,
        `${entry.label}: ${pushed.envelope.message}`,
      ).toBe(0);
      expect(
        readReceiptArrivedAt(ingestionFixture.storePath),
        entry.label,
      ).toEqual([entry.expectedArrivedAt]);
    }
  });
});

describe("wiki calendar positive controls", () => {
  test("relationship.timeZone alone drives chapter plan local days", async () => {
    const fixture = createIngestionCalendarWiki();
    const cli = calendarCli({
      stateHome: fixture.stateHome,
      ingestion: true,
      relationship: relationshipWithZoneSettings(
        "Australia/Melbourne",
        () => new Date("2026-12-31T13:00:00Z"),
      ),
    });
    const plan = await cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      fixture.wikiRoot,
      "--record",
      calendarRecordId,
    ]);
    expect(plan.kind).toBe("envelope");
    if (plan.kind !== "envelope") return;
    expect(plan.exitCode, plan.envelope.message).toBe(0);
    const data = readObject(
      plan.envelope.result.data,
      "chapter plan data",
      (record) => record,
    );
    expect(readString(data["cutoff"], "cutoff")).toBe(
      "2027-01-01T00:00:00+11:00",
    );
    const window = readObject(
      data["window"],
      "chapter plan window",
      (record) => record,
    );
    expect(readString(window["timeZone"], "window.timeZone")).toBe(
      "Australia/Melbourne",
    );
    expect(readString(window["firstLocalDate"], "firstLocalDate")).toBe(
      "2026-07-01",
    );
    expect(readString(window["lastLocalDate"], "lastLocalDate")).toBe(
      "2026-09-30",
    );
  });

  test("calendar.timeZone alone drives chapter plan local days", async () => {
    const fixture = createIngestionCalendarWiki();
    const cli = calendarCli({
      stateHome: fixture.stateHome,
      calendar: {
        timeZone: "Australia/Melbourne",
        clock: () => new Date("2026-12-31T13:00:00Z"),
      },
      ingestion: true,
      relationship: relationshipWithoutZoneSettings(),
    });
    const plan = await cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      fixture.wikiRoot,
      "--record",
      calendarRecordId,
    ]);
    expect(plan.kind).toBe("envelope");
    if (plan.kind !== "envelope") return;
    expect(plan.exitCode, plan.envelope.message).toBe(0);
    const data = readObject(
      plan.envelope.result.data,
      "chapter plan data",
      (record) => record,
    );
    expect(readString(data["cutoff"], "cutoff")).toBe(
      "2027-01-01T00:00:00+11:00",
    );
    const window = readObject(
      data["window"],
      "chapter plan window",
      (record) => record,
    );
    expect(readString(window["timeZone"], "window.timeZone")).toBe(
      "Australia/Melbourne",
    );
    expect(readString(window["firstLocalDate"], "firstLocalDate")).toBe(
      "2026-07-01",
    );
    expect(readString(window["lastLocalDate"], "lastLocalDate")).toBe(
      "2026-09-30",
    );
  });

  test("calendar.clock alone drives note create day", async () => {
    const fixture = createNoteCalendarWiki();
    const cli = calendarCli({
      stateHome: fixture.stateHome,
      calendar: { clock: () => new Date("2026-12-05T12:00:00Z") },
    });
    const created = await cli.inProcess(
      noteCreateArgs(fixture.wikiRoot, "person", "Calendar Clock Note"),
    );
    expect(created.kind).toBe("envelope");
    if (created.kind !== "envelope") return;
    expect(created.exitCode, created.envelope.message).toBe(0);
    expect(
      readCreatedField(
        join(fixture.wikiRoot, "wiki/people/calendar-clock-note.md"),
      ),
    ).toBe("2026-12-05");
  });

  test("calendar.clock alone drives push arrival time", async () => {
    const fixture = createIngestionCalendarWiki();
    const cli = calendarCli({
      stateHome: fixture.stateHome,
      calendar: { clock: () => new Date("2026-12-06T12:00:00Z") },
      ingestion: true,
    });
    const pushed = await cli.inProcess(
      pushArguments(fixture.wikiRoot, fixture.batchPath),
    );
    expect(pushed.kind).toBe("envelope");
    if (pushed.kind !== "envelope") return;
    expect(pushed.exitCode, pushed.envelope.message).toBe(0);
    expect(readReceiptArrivedAt(fixture.storePath)).toEqual([
      "2026-12-06T12:00:00.000Z",
    ]);
  });

  test("calendar.clock alone drives sectionAccessFor publish written_at", async () => {
    const fixture = createIngestionCalendarWiki();
    const cli = calendarCli({
      stateHome: fixture.stateHome,
      calendar: { clock: () => new Date("2026-12-06T12:00:00Z") },
      ingestion: true,
      commandOwnedSections: [calendarSectionHeading],
    });
    const outcome = await publishSampleBlock(
      cli,
      fixture.wikiRoot,
      "Calendar block",
      "op-calendar-written-at",
    );
    expect(outcome.kind).toBe("written");
    expect(readBlockWrittenAt(fixture.storePath)).toEqual([
      {
        block_key: "Calendar block",
        written_at: "2026-12-06T12:00:00.000Z",
      },
    ]);
  });

  test("chapter plan handles a stored item whose event time is before year 1000 without throwing", async () => {
    const fixture = createIngestionCalendarWiki();
    writeFileSync(
      fixture.batchPath,
      `${JSON.stringify(
        chatBatch(
          [
            chatItem("msg-early", {
              occurred: "0026-03-01T00:00:00Z",
            }),
          ],
          {
            window: {
              from: "0026-03-01T00:00:00Z",
              through: "0026-03-02T00:00:00Z",
            },
          },
        ),
        null,
        2,
      )}\n`,
    );
    const cli = calendarCli({
      stateHome: fixture.stateHome,
      calendar: {
        timeZone: "Australia/Melbourne",
        clock: () => new Date("2026-12-31T13:00:00Z"),
      },
      ingestion: true,
      relationship: relationshipWithoutZoneSettings(),
    });
    const pushed = await cli.inProcess(
      pushArguments(fixture.wikiRoot, fixture.batchPath),
    );
    expect(pushed.kind).toBe("envelope");
    if (pushed.kind !== "envelope") return;
    expect(pushed.exitCode, pushed.envelope.message).toBe(0);

    const plan = await cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      fixture.wikiRoot,
      "--record",
      calendarRecordId,
    ]);
    expect(plan.kind).toBe("envelope");
    if (plan.kind !== "envelope") return;
    expect(plan.exitCode, plan.envelope.message).toBe(0);
    expect(plan.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
    const data = readObject(
      plan.envelope.result.data,
      "chapter plan data",
      (record) => record,
    );
    const window = readObject(
      data["window"],
      "chapter plan window",
      (record) => record,
    );
    expect(readString(window["firstLocalDate"], "firstLocalDate")).toBe(
      "2026-07-01",
    );
    expect(readString(window["lastLocalDate"], "lastLocalDate")).toBe(
      "2026-09-30",
    );
    expect(data["items"]).toEqual([]);
    expect(data["forEarlierChapters"]).toEqual([]);
    expect(data["counted"]).toEqual([]);
    expect(data["readThrough"]).toBe(1);
  });
});

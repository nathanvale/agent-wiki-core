import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  calendarCli,
  calendarRecordId,
  calendarSectionHeading,
  createIngestionCalendarWiki,
  createNoteCalendarWiki,
  publishSampleBlock,
  relationshipWithoutZoneSettings,
} from "./support/calendar-fixtures.ts";
import { pushArguments } from "./support/ingestion-wiki.ts";
import { noteCreateArgs, noteFileArgs } from "./support/note-create.ts";
import { testFolder } from "./support/test-folder.ts";

function throwingClock(detail: string): () => Date {
  return () => {
    throw new Error(detail);
  };
}

function invalidDateClock(): () => Date {
  return () => new Date("invalid");
}

function writeDraftFile(): string {
  const folder = testFolder("calendar-draft-");
  mkdirSync(folder, { recursive: true });
  const path = join(folder, "draft.md");
  writeFileSync(path, "## Relationship\n\n### Brief\n\nSummary.\n");
  return path;
}

describe("wiki calendar run refusals at every command seam", () => {
  test("throwing calendar.clock does not throw at mount and refuses each clock-reading command naming calendar.clock", async () => {
    const noteFixture = createNoteCalendarWiki();
    const ingestionFixture = createIngestionCalendarWiki();
    const draftPath = writeDraftFile();
    let calls = 0;
    const clock = () => {
      calls += 1;
      throw new Error("calendar clock offline");
    };

    const noteCli = calendarCli({
      stateHome: noteFixture.stateHome,
      calendar: { timeZone: "Australia/Melbourne", clock },
    });
    const fullCli = calendarCli({
      stateHome: ingestionFixture.stateHome,
      calendar: { timeZone: "Australia/Melbourne", clock },
      ingestion: true,
      relationship: relationshipWithoutZoneSettings(),
      commandOwnedSections: [calendarSectionHeading],
    });
    expect(calls, "clock is not read at mount").toBe(0);

    const commandCases: readonly {
      readonly name: string;
      readonly cli: ReturnType<typeof calendarCli>;
      readonly argv: readonly string[];
    }[] = [
      {
        name: "family render",
        cli: noteCli,
        argv: [
          "family",
          "render",
          "--wiki",
          noteFixture.wikiRoot,
          "--family",
          "person",
        ],
      },
      {
        name: "note create",
        cli: noteCli,
        argv: noteCreateArgs(noteFixture.wikiRoot, "person", "Refused Create"),
      },
      {
        name: "note file",
        cli: noteCli,
        argv: noteFileArgs(
          noteFixture.wikiRoot,
          "wiki/inbox/draft-note.md",
          "person",
        ),
      },
      {
        name: "ingestion-batch push",
        cli: fullCli,
        argv: pushArguments(
          ingestionFixture.wikiRoot,
          ingestionFixture.batchPath,
        ),
      },
      {
        name: "chapter plan",
        cli: fullCli,
        argv: [
          "chapter",
          "plan",
          "--wiki",
          ingestionFixture.wikiRoot,
          "--record",
          calendarRecordId,
        ],
      },
      {
        name: "chapter apply --draft",
        cli: fullCli,
        argv: [
          "chapter",
          "apply",
          "--wiki",
          ingestionFixture.wikiRoot,
          "--record",
          calendarRecordId,
          "--draft",
          draftPath,
        ],
      },
      {
        name: "chapter apply --repair",
        cli: fullCli,
        argv: [
          "chapter",
          "apply",
          "--wiki",
          ingestionFixture.wikiRoot,
          "--record",
          calendarRecordId,
          "--repair",
        ],
      },
    ];

    for (const entry of commandCases) {
      const run = await entry.cli.inProcess(entry.argv);
      expect(run.kind, entry.name).toBe("envelope");
      if (run.kind !== "envelope") continue;
      expect(run.exitCode, `${entry.name}: ${run.envelope.message}`).not.toBe(
        0,
      );
      expect(run.envelope.result.causeCode, entry.name).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );
      expect(run.envelope.message, entry.name).toBe(
        "The configured clock threw while reading the current instant (calendar clock offline). Repair: return a valid Date from calendar.clock without throwing and run the command again.",
      );
    }

    const publishOutcome = await publishSampleBlock(
      fullCli,
      ingestionFixture.wikiRoot,
      "Refused block",
      "op-refused-calendar-clock",
    );
    expect(publishOutcome.kind).toBe("refused");
    if (publishOutcome.kind !== "refused") return;
    expect(publishOutcome.fault.kind).toBe("unavailable");
    expect(publishOutcome.fault.repair).toBe(
      "The configured clock threw while reading the current instant (calendar clock offline). Repair: return a valid Date from calendar.clock without throwing and run the command again.",
    );
  });

  test("throwing family.clock refuses at command run and names family.clock", async () => {
    const fixture = createNoteCalendarWiki();
    const cli = calendarCli({
      stateHome: fixture.stateHome,
      calendar: { clock: () => new Date("2026-12-06T12:00:00Z") },
      familyClock: throwingClock("family clock offline"),
    });

    const cases: readonly {
      readonly name: string;
      readonly argv: readonly string[];
    }[] = [
      {
        name: "family render",
        argv: [
          "family",
          "render",
          "--wiki",
          fixture.wikiRoot,
          "--family",
          "person",
        ],
      },
      {
        name: "note create",
        argv: noteCreateArgs(fixture.wikiRoot, "person", "Family Clock Fail"),
      },
      {
        name: "note file",
        argv: noteFileArgs(
          fixture.wikiRoot,
          "wiki/inbox/draft-note.md",
          "person",
        ),
      },
    ];

    for (const entry of cases) {
      const run = await cli.inProcess(entry.argv);
      expect(run.kind, entry.name).toBe("envelope");
      if (run.kind !== "envelope") continue;
      expect(run.exitCode, `${entry.name}: ${run.envelope.message}`).not.toBe(
        0,
      );
      expect(run.envelope.result.causeCode, entry.name).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );
      expect(run.envelope.message, entry.name).toBe(
        "The configured clock threw while reading the current instant (family clock offline). Repair: return a valid Date from family.clock without throwing and run the command again.",
      );
    }
  });

  test('calendar.clock returning new Date("invalid") refuses at command run and names calendar.clock', async () => {
    const noteFixture = createNoteCalendarWiki();
    const ingestionFixture = createIngestionCalendarWiki();

    const noteCli = calendarCli({
      stateHome: noteFixture.stateHome,
      calendar: { clock: invalidDateClock() },
    });
    const ingestionCli = calendarCli({
      stateHome: ingestionFixture.stateHome,
      calendar: { clock: invalidDateClock() },
      ingestion: true,
      commandOwnedSections: [calendarSectionHeading],
    });

    const createRun = await noteCli.inProcess(
      noteCreateArgs(noteFixture.wikiRoot, "person", "Invalid Date Person"),
    );
    expect(createRun.kind).toBe("envelope");
    if (createRun.kind !== "envelope") return;
    expect(createRun.exitCode, createRun.envelope.message).not.toBe(0);
    expect(createRun.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(createRun.envelope.message).toBe(
      "The configured clock returned an invalid instant. Repair: return a valid Date from calendar.clock and run the command again.",
    );

    const pushRun = await ingestionCli.inProcess(
      pushArguments(ingestionFixture.wikiRoot, ingestionFixture.batchPath),
    );
    expect(pushRun.kind).toBe("envelope");
    if (pushRun.kind !== "envelope") return;
    expect(pushRun.exitCode, pushRun.envelope.message).not.toBe(0);
    expect(pushRun.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(pushRun.envelope.message).toBe(
      "The configured clock returned an invalid instant. Repair: return a valid Date from calendar.clock and run the command again.",
    );

    const publishOutcome = await publishSampleBlock(
      ingestionCli,
      ingestionFixture.wikiRoot,
      "Invalid clock block",
      "op-invalid-calendar-clock",
    );
    expect(publishOutcome.kind).toBe("refused");
    if (publishOutcome.kind !== "refused") return;
    expect(publishOutcome.fault.kind).toBe("unavailable");
    expect(publishOutcome.fault.repair).toBe(
      "The configured clock returned an invalid instant. Repair: return a valid Date from calendar.clock and run the command again.",
    );
  });
});

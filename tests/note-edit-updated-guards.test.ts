import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  localDayOf,
  parseHeader,
  parseNoteEditChanges,
  planNoteEdit,
  type LocalDay,
} from "agent-wiki-core/notes";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readRecord, readString } from "./support/json.ts";
import {
  makeNoteEditCli,
  readPlanFingerprints,
  writeEditFile,
} from "./support/note-edit-cli.ts";
import {
  makeFixedClockCli,
  makeUpdatedWiki,
  readHeaderChanges,
  runNoteEditApply,
  runNoteEditPlan,
  shedNotePath,
  shedRecordIdNotePath,
  shedSeedNote,
  shedWithoutRecordIdNote,
  updatedClassCases,
  updatedTestTable,
} from "./support/note-edit-updated.ts";

describe("note edit automatic updated guards (agent-wiki-cli#320)", () => {
  test("refuses apply across midnight with the after-fingerprint mismatch repair and writes nothing", async () => {
    let currentInstant = new Date("2026-10-18T23:59:00.000Z");
    const wiki = makeUpdatedWiki();
    const cli = makeNoteEditCli({
      stateHome: newStateHome(),
      calendar: { timeZone: "UTC", clock: () => currentInstant },
    });
    const editFile = writeEditFile({
      sectionLineEdits: [
        {
          kind: "append",
          section: "Overview",
          line: "- Painted the shed door.",
        },
      ],
    });

    const planDayOne = await runNoteEditPlan(cli, wiki, shedNotePath, editFile);
    expect(planDayOne.kind).toBe("envelope");
    if (planDayOne.kind !== "envelope") return;
    expect(planDayOne.exitCode, planDayOne.envelope.message).toBe(0);
    const dayOneFields = readPlanFingerprints(planDayOne.envelope.result.data);

    currentInstant = new Date("2026-10-19T00:01:00.000Z");
    const applyAfterMidnight = await runNoteEditApply(
      cli,
      wiki,
      shedNotePath,
      editFile,
      dayOneFields.baseFingerprint,
      dayOneFields.afterFingerprint,
    );
    expect(applyAfterMidnight.kind).toBe("envelope");
    if (applyAfterMidnight.kind !== "envelope") return;
    expect(
      applyAfterMidnight.exitCode,
      applyAfterMidnight.envelope.message,
    ).toBe(3);
    expect(applyAfterMidnight.envelope.message).toContain(
      "Planned after-fingerprint",
    );
    expect(applyAfterMidnight.envelope.message).toContain(
      "does not match --after-fingerprint",
    );
    expect(applyAfterMidnight.envelope.message).toContain(
      "run note edit plan again",
    );
    expect(readFileSync(join(wiki, shedNotePath), "utf8")).toBe(shedSeedNote);
  });

  test("allows an already-landed apply retry on the next day without rewriting updated", async () => {
    let currentInstant = new Date("2026-10-18T23:59:00.000Z");
    const wiki = makeUpdatedWiki();
    const cli = makeNoteEditCli({
      stateHome: newStateHome(),
      calendar: { timeZone: "UTC", clock: () => currentInstant },
    });
    const editFile = writeEditFile({
      sectionLineEdits: [
        {
          kind: "append",
          section: "Overview",
          line: "- Painted the shed door.",
        },
      ],
    });

    const planDayOne = await runNoteEditPlan(cli, wiki, shedNotePath, editFile);
    expect(planDayOne.kind).toBe("envelope");
    if (planDayOne.kind !== "envelope") return;
    expect(planDayOne.exitCode, planDayOne.envelope.message).toBe(0);
    const dayOneFields = readPlanFingerprints(planDayOne.envelope.result.data);

    const applyDayOne = await runNoteEditApply(
      cli,
      wiki,
      shedNotePath,
      editFile,
      dayOneFields.baseFingerprint,
      dayOneFields.afterFingerprint,
    );
    expect(applyDayOne.kind).toBe("envelope");
    if (applyDayOne.kind !== "envelope") return;
    expect(applyDayOne.exitCode, applyDayOne.envelope.message).toBe(0);

    currentInstant = new Date("2026-10-19T08:00:00.000Z");
    const retryDayTwo = await runNoteEditApply(
      cli,
      wiki,
      shedNotePath,
      editFile,
      dayOneFields.baseFingerprint,
      dayOneFields.afterFingerprint,
    );
    expect(retryDayTwo.kind).toBe("envelope");
    if (retryDayTwo.kind !== "envelope") return;
    expect(retryDayTwo.exitCode, retryDayTwo.envelope.message).toBe(0);
    expect(
      readRecord(retryDayTwo.envelope.result.data, "retry data")["status"],
    ).toBe("unchanged");
    expect(
      parseHeader(readFileSync(join(wiki, shedNotePath), "utf8")).properties[
        "updated"
      ],
    ).toBe("2026-10-18");
  });

  test("skips the automatic updated write when the existing updated line is unwritable, while explicit updated writes still refuse", async () => {
    const unwritableForms = [
      { label: "single-quoted", lines: ["updated: '2026-06-03'"] },
      {
        label: "trailing-comment",
        lines: ['updated: "2026-06-03" # last touched'],
      },
      {
        label: "repeated-key",
        lines: ['updated: "2026-06-03"', 'updated: "2026-06-04"'],
      },
    ] as const;

    for (const form of unwritableForms) {
      const noteText = shedSeedNote.replace(
        'updated: "2026-06-03"',
        form.lines.join("\n"),
      );
      const wiki = makeUpdatedWiki({ [shedNotePath]: noteText });
      const cli = makeFixedClockCli("2026-10-18T09:30:00.000Z");

      const sectionEditFile = writeEditFile({
        sectionLineEdits: [
          {
            kind: "append",
            section: "Overview",
            line: `- Checked ${form.label} roof nails.`,
          },
        ],
      });
      const planned = await runNoteEditPlan(
        cli,
        wiki,
        shedNotePath,
        sectionEditFile,
      );
      expect(planned.kind, form.label).toBe("envelope");
      if (planned.kind !== "envelope") return;
      expect(
        planned.exitCode,
        `${form.label}: ${planned.envelope.message}`,
      ).toBe(0);
      expect(
        readHeaderChanges(planned.envelope.result.data),
        form.label,
      ).toEqual([]);
      const planFields = readPlanFingerprints(planned.envelope.result.data);

      const applied = await runNoteEditApply(
        cli,
        wiki,
        shedNotePath,
        sectionEditFile,
        planFields.baseFingerprint,
        planFields.afterFingerprint,
      );
      expect(applied.kind, form.label).toBe("envelope");
      if (applied.kind !== "envelope") return;
      expect(
        applied.exitCode,
        `${form.label}: ${applied.envelope.message}`,
      ).toBe(0);
      const afterDisk = readFileSync(join(wiki, shedNotePath), "utf8");
      expect(afterDisk, form.label).toContain(form.lines.join("\n"));
      expect(afterDisk, form.label).toContain(
        `- Checked ${form.label} roof nails.`,
      );

      const explicitEditFile = writeEditFile({
        headerWrites: [{ name: "updated", value: "2026-10-18" }],
      });
      const explicitPlan = await runNoteEditPlan(
        cli,
        wiki,
        shedNotePath,
        explicitEditFile,
      );
      expect(explicitPlan.kind, `${form.label} explicit`).toBe("envelope");
      if (explicitPlan.kind !== "envelope") return;
      expect(
        explicitPlan.exitCode,
        `${form.label}: ${explicitPlan.envelope.message}`,
      ).toBe(3);
      expect(readFileSync(join(wiki, shedNotePath), "utf8"), form.label).toBe(
        afterDisk,
      );
    }
  });

  test("skips the automatic updated write without refusal when updated has a non-owner writer", () => {
    const commandOwnedTable = {
      ...updatedTestTable,
      families: updatedTestTable.families.map((entry) =>
        entry.family === "shed"
          ? {
              ...entry,
              familyFields: entry.familyFields.map((field) =>
                field.name === "updated"
                  ? { ...field, writer: "chapter apply" }
                  : field,
              ),
            }
          : entry,
      ),
    };
    const parsed = parseNoteEditChanges({
      sectionLineEdits: [
        {
          kind: "append",
          section: "Overview",
          line: "- Replaced a roof shingle.",
        },
      ],
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const day: LocalDay = localDayOf("2026-10-18T12:00:00.000Z", "UTC");
    const planned = planNoteEdit({
      notePath: shedNotePath,
      noteBytes: new TextEncoder().encode(shedSeedNote),
      familyTableText: JSON.stringify(commandOwnedTable),
      commandOwnedSections: [],
      changes: parsed.changes,
      day,
    });
    expect(planned.kind).toBe("ready");
    if (planned.kind !== "ready") return;
    expect(planned.headerChanges).toEqual([]);
    expect(planned.afterText).toContain('updated: "2026-06-03"');
    expect(planned.afterText).toContain("- Replaced a roof shingle.");
  });

  test("refuses note edit plan with the calendar message and writes nothing when plan's calendar fails", async () => {
    const wiki = makeUpdatedWiki();
    const cli = makeNoteEditCli({
      stateHome: newStateHome(),
      calendar: {
        timeZone: "UTC",
        clock: () => new Date(Number.NaN),
      },
    });
    const editFile = writeEditFile({
      sectionLineEdits: [
        {
          kind: "append",
          section: "Overview",
          line: "- Checked hinges.",
        },
      ],
    });

    const planned = await runNoteEditPlan(cli, wiki, shedNotePath, editFile);
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    expect(planned.exitCode, planned.envelope.message).toBe(3);
    expect(planned.envelope.message).toContain(
      "The configured clock returned an invalid instant.",
    );
    expect(readFileSync(join(wiki, shedNotePath), "utf8")).toBe(shedSeedNote);
  });

  test("refuses note edit apply with the calendar message and writes nothing when apply's calendar fails", async () => {
    let failClock = false;
    const wiki = makeUpdatedWiki();
    const cli = makeNoteEditCli({
      stateHome: newStateHome(),
      calendar: {
        timeZone: "UTC",
        clock: () =>
          failClock
            ? new Date(Number.NaN)
            : new Date("2026-10-18T09:30:00.000Z"),
      },
    });
    const editFile = writeEditFile({
      sectionLineEdits: [
        {
          kind: "append",
          section: "Overview",
          line: "- Checked hinges.",
        },
      ],
    });

    const planned = await runNoteEditPlan(cli, wiki, shedNotePath, editFile);
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    expect(planned.exitCode, planned.envelope.message).toBe(0);
    const planFields = readPlanFingerprints(planned.envelope.result.data);

    failClock = true;
    const applied = await runNoteEditApply(
      cli,
      wiki,
      shedNotePath,
      editFile,
      planFields.baseFingerprint,
      planFields.afterFingerprint,
    );
    expect(applied.kind).toBe("envelope");
    if (applied.kind !== "envelope") return;
    expect(applied.exitCode, applied.envelope.message).toBe(3);
    expect(applied.envelope.message).toContain(
      "The configured clock returned an invalid instant.",
    );
    expect(readFileSync(join(wiki, shedNotePath), "utf8")).toBe(shedSeedNote);
  });

  test("note record-id apply does not write updated", async () => {
    const wiki = makeUpdatedWiki({
      [shedRecordIdNotePath]: shedWithoutRecordIdNote,
    });
    const cli = makeFixedClockCli("2026-10-18T09:30:00.000Z");

    const planned = await cli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wiki,
      "--note",
      shedRecordIdNotePath,
    ]);
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    expect(planned.exitCode, planned.envelope.message).toBe(0);
    const planFingerprint = readString(
      readRecord(planned.envelope.result.data, "record-id plan data")[
        "planFingerprint"
      ],
      "planFingerprint",
    );

    const applied = await cli.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      wiki,
      "--note",
      shedRecordIdNotePath,
      "--plan-fingerprint",
      planFingerprint,
    ]);
    expect(applied.kind).toBe("envelope");
    if (applied.kind !== "envelope") return;
    expect(applied.exitCode, applied.envelope.message).toBe(0);

    const properties = parseHeader(
      readFileSync(join(wiki, shedRecordIdNotePath), "utf8"),
    ).properties;
    expect(properties["record_id"]).toBe("shed_rex_kennel");
    expect(properties["updated"]).toBe("2026-06-03");
  });

  test("sets double-quoted updated across the class of declared families, edit kinds, and local days", () => {
    const days = ["2026-01-01", "2026-07-15", "2026-12-31"] as const;

    for (const dayText of days) {
      const day: LocalDay = localDayOf(`${dayText}T12:00:00.000Z`, "UTC");
      for (const entry of updatedClassCases) {
        const parsed = parseNoteEditChanges(entry.rawEdit);
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) return;
        const planned = planNoteEdit({
          notePath: entry.notePath,
          noteBytes: new TextEncoder().encode(entry.noteText),
          familyTableText: JSON.stringify(updatedTestTable),
          commandOwnedSections: [],
          changes: parsed.changes,
          day,
        });
        expect(planned.kind).toBe("ready");
        if (planned.kind !== "ready") return;
        const afterProperties = parseHeader(planned.afterText).properties;
        if (entry.declaresUpdated) {
          expect(planned.afterText).toContain(`updated: "${dayText}"`);
          expect(afterProperties["updated"]).toBe(dayText);
          expect(
            planned.headerChanges.some(
              (change) =>
                change.name === "updated" &&
                change.kind === "update" &&
                change.after === dayText,
            ),
          ).toBe(true);
        } else {
          expect(Object.hasOwn(afterProperties, "updated")).toBe(false);
          expect(
            planned.headerChanges.some((change) => change.name === "updated"),
          ).toBe(false);
        }
      }
    }
  });
});

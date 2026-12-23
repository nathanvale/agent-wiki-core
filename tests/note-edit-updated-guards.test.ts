import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  localDayOf,
  parseHeader,
  parseNoteEditChanges,
  planNoteEdit,
} from "agent-wiki-core/notes";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readRecord, readString } from "./support/json.ts";
import {
  makeNoteEditCli,
  readPlanFingerprints,
  writeEditFile,
} from "./support/note-edit-cli.ts";
import {
  kettleNotePath,
  kettleSeedNote,
  makeFixedClockCli,
  makeUpdatedWiki,
  runNoteEditApply,
  runNoteEditPlan,
  shedNotePath,
  shedRecordIdNotePath,
  shedSeedNote,
  shedWithoutRecordIdNote,
  updatedTestTable,
} from "./support/note-edit-updated.ts";

describe("note edit automatic updated guards (agent-wiki-cli#320)", () => {
  test("refuses apply across midnight with the re-plan repair, while an already-landed retry on the next day succeeds", async () => {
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
      "run note edit plan again",
    );
    expect(readFileSync(join(wiki, shedNotePath), "utf8")).toBe(shedSeedNote);

    const planDayTwo = await runNoteEditPlan(cli, wiki, shedNotePath, editFile);
    expect(planDayTwo.kind).toBe("envelope");
    if (planDayTwo.kind !== "envelope") return;
    const dayTwoFields = readPlanFingerprints(planDayTwo.envelope.result.data);

    const applyDayTwo = await runNoteEditApply(
      cli,
      wiki,
      shedNotePath,
      editFile,
      dayTwoFields.baseFingerprint,
      dayTwoFields.afterFingerprint,
    );
    expect(applyDayTwo.kind).toBe("envelope");
    if (applyDayTwo.kind !== "envelope") return;
    expect(applyDayTwo.exitCode, applyDayTwo.envelope.message).toBe(0);
    expect(
      parseHeader(readFileSync(join(wiki, shedNotePath), "utf8")).properties[
        "updated"
      ],
    ).toBe("2026-10-19");

    currentInstant = new Date("2026-10-20T08:00:00.000Z");
    const retryDayThree = await runNoteEditApply(
      cli,
      wiki,
      shedNotePath,
      editFile,
      dayTwoFields.baseFingerprint,
      dayTwoFields.afterFingerprint,
    );
    expect(retryDayThree.kind).toBe("envelope");
    if (retryDayThree.kind !== "envelope") return;
    expect(retryDayThree.exitCode, retryDayThree.envelope.message).toBe(0);
    expect(
      readRecord(retryDayThree.envelope.result.data, "retry data")["status"],
    ).toBe("unchanged");
    expect(
      parseHeader(readFileSync(join(wiki, shedNotePath), "utf8")).properties[
        "updated"
      ],
    ).toBe("2026-10-19");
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

  test("sets updated across the class of declared families, edit kinds, and local days", () => {
    const days = ["2026-01-01", "2026-07-15", "2026-12-31"] as const;
    const cases: readonly {
      readonly notePath: string;
      readonly noteText: string;
      readonly declaresUpdated: boolean;
      readonly rawEdit: Record<string, unknown>;
    }[] = [
      {
        notePath: shedNotePath,
        noteText: shedSeedNote,
        declaresUpdated: true,
        rawEdit: { headerWrites: [{ name: "status", value: "archived" }] },
      },
      {
        notePath: shedNotePath,
        noteText: shedSeedNote,
        declaresUpdated: true,
        rawEdit: {
          sectionLineEdits: [
            {
              kind: "append",
              section: "Overview",
              line: "- Tightened bolts.",
            },
          ],
        },
      },
      {
        notePath: shedNotePath,
        noteText: shedSeedNote,
        declaresUpdated: true,
        rawEdit: {
          headerWrites: [{ name: "status", value: "archived" }],
          sectionLineEdits: [
            {
              kind: "append",
              section: "Overview",
              line: "- Closed for winter.",
            },
          ],
        },
      },
      {
        notePath: kettleNotePath,
        noteText: kettleSeedNote,
        declaresUpdated: false,
        rawEdit: { headerWrites: [{ name: "status", value: "archived" }] },
      },
      {
        notePath: kettleNotePath,
        noteText: kettleSeedNote,
        declaresUpdated: false,
        rawEdit: {
          sectionLineEdits: [
            {
              kind: "append",
              section: "Overview",
              line: "- Polished handle.",
            },
          ],
        },
      },
      {
        notePath: "wiki/free/shed-checklist.md",
        noteText: [
          "---",
          'title: "Shed Checklist"',
          'summary: "Seasonal jobs for the shed."',
          'created: "2026-06-03"',
          "tags: [example-wiki]",
          "---",
          "",
          "## Overview",
          "",
          "- Sweep floor.",
          "",
        ].join("\n"),
        declaresUpdated: false,
        rawEdit: {
          headerWrites: [
            { name: "summary", value: "Updated seasonal jobs for the shed." },
          ],
        },
      },
    ];

    for (const dayText of days) {
      const day = localDayOf(`${dayText}T12:00:00.000Z`, "UTC");
      for (const entry of cases) {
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

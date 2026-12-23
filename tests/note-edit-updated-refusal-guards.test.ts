import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseHeader } from "agent-wiki-core/notes";
import { familyWikiFixture } from "./support/family-wiki.ts";
import {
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
  updatedTestTable,
} from "./support/note-edit-updated.ts";

describe("note edit automatic updated refusal guards (agent-wiki-cli#320)", () => {
  test("skips the automatic updated write when a required family header field is missing, while explicit updated writes still refuse", async () => {
    const wiki = makeUpdatedWiki({
      [shedRecordIdNotePath]: shedWithoutRecordIdNote,
    });
    const cli = makeFixedClockCli("2026-10-18T09:30:00.000Z");

    const sectionEditFile = writeEditFile({
      sectionLineEdits: [
        {
          kind: "append",
          section: "Overview",
          line: "- Added a brass hinge.",
        },
      ],
    });
    const planned = await runNoteEditPlan(
      cli,
      wiki,
      shedRecordIdNotePath,
      sectionEditFile,
    );
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    expect(planned.exitCode, planned.envelope.message).toBe(0);
    expect(readHeaderChanges(planned.envelope.result.data)).toEqual([]);
    const planFields = readPlanFingerprints(planned.envelope.result.data);

    const applied = await runNoteEditApply(
      cli,
      wiki,
      shedRecordIdNotePath,
      sectionEditFile,
      planFields.baseFingerprint,
      planFields.afterFingerprint,
    );
    expect(applied.kind).toBe("envelope");
    if (applied.kind !== "envelope") return;
    expect(applied.exitCode, applied.envelope.message).toBe(0);

    const afterDisk = readFileSync(join(wiki, shedRecordIdNotePath), "utf8");
    expect(afterDisk).toContain("- Added a brass hinge.");
    expect(afterDisk).toContain('updated: "2026-06-03"');
    expect(parseHeader(afterDisk).properties["updated"]).toBe("2026-06-03");

    const explicitEditFile = writeEditFile({
      headerWrites: [{ name: "updated", value: "2026-10-18" }],
    });
    const explicitPlan = await runNoteEditPlan(
      cli,
      wiki,
      shedRecordIdNotePath,
      explicitEditFile,
    );
    expect(explicitPlan.kind).toBe("envelope");
    if (explicitPlan.kind !== "envelope") return;
    expect(explicitPlan.exitCode, explicitPlan.envelope.message).toBe(3);
    expect(readFileSync(join(wiki, shedRecordIdNotePath), "utf8")).toBe(
      afterDisk,
    );
  });

  test("skips the automatic updated write when the family declares updated as an owner-writable list, while explicit updated writes still refuse", async () => {
    const listUpdatedTable = {
      ...updatedTestTable,
      families: updatedTestTable.families.map((entry) =>
        entry.family === "shed"
          ? {
              ...entry,
              familyFields: entry.familyFields.map((field) =>
                field.name === "updated"
                  ? {
                      name: "updated",
                      value: "[]",
                      valueType: "list",
                      writer: "owner",
                    }
                  : field,
              ),
            }
          : entry,
      ),
    };
    const listUpdatedNote = shedSeedNote.replace(
      'updated: "2026-06-03"',
      'updated: ["2026-06-03"]',
    );
    const wiki = familyWikiFixture({
      table: listUpdatedTable,
      notes: {
        [shedNotePath]: listUpdatedNote,
      },
    });
    const cli = makeFixedClockCli("2026-10-18T09:30:00.000Z");

    const sectionEditFile = writeEditFile({
      sectionLineEdits: [
        {
          kind: "append",
          section: "Overview",
          line: "- Oiled the latch.",
        },
      ],
    });
    const planned = await runNoteEditPlan(
      cli,
      wiki,
      shedNotePath,
      sectionEditFile,
    );
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    expect(planned.exitCode, planned.envelope.message).toBe(0);
    expect(readHeaderChanges(planned.envelope.result.data)).toEqual([]);
    const planFields = readPlanFingerprints(planned.envelope.result.data);

    const applied = await runNoteEditApply(
      cli,
      wiki,
      shedNotePath,
      sectionEditFile,
      planFields.baseFingerprint,
      planFields.afterFingerprint,
    );
    expect(applied.kind).toBe("envelope");
    if (applied.kind !== "envelope") return;
    expect(applied.exitCode, applied.envelope.message).toBe(0);

    const afterDisk = readFileSync(join(wiki, shedNotePath), "utf8");
    expect(afterDisk).toContain("- Oiled the latch.");
    expect(afterDisk).toContain('updated: ["2026-06-03"]');
    expect(parseHeader(afterDisk).properties["updated"]).toEqual([
      "2026-06-03",
    ]);

    const explicitEditFile = writeEditFile({
      headerWrites: [{ name: "updated", value: "2026-10-18" }],
    });
    const explicitPlan = await runNoteEditPlan(
      cli,
      wiki,
      shedNotePath,
      explicitEditFile,
    );
    expect(explicitPlan.kind).toBe("envelope");
    if (explicitPlan.kind !== "envelope") return;
    expect(explicitPlan.exitCode, explicitPlan.envelope.message).toBe(3);
    expect(readFileSync(join(wiki, shedNotePath), "utf8")).toBe(afterDisk);
  });
});

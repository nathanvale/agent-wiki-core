import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseHeader } from "agent-wiki-core/notes";
import { readRecord, readString } from "./support/json.ts";
import { expectCleanWikiChecks } from "./support/note-create.ts";
import {
  readPlanFingerprints,
  sha256HexOf,
  writeEditFile,
} from "./support/note-edit-cli.ts";
import {
  kettleNotePath,
  makeFixedClockCli,
  makeUpdatedWiki,
  readHeaderChanges,
  runNoteEditApply,
  runNoteEditPlan,
  shedNotePath,
  shedSeedNote,
} from "./support/note-edit-updated.ts";

describe("note edit automatic updated field (agent-wiki-cli#320)", () => {
  test("writes the wiki calendar day double-quoted to updated and lists it in headerChanges when the family declares updated", async () => {
    const wiki = makeUpdatedWiki();
    const cli = makeFixedClockCli("2026-10-18T09:30:00.000Z");
    const editFile = writeEditFile({
      sectionLineEdits: [
        {
          kind: "append",
          section: "Overview",
          line: "- Oiled the cedar hinges.",
        },
      ],
    });
    const expectedText = [
      "---",
      "family: shed",
      'title: "Garden Shed"',
      'summary: "Cedar shed beside the apple tree."',
      'created: "2026-06-03"',
      "tags: [example-wiki]",
      "record_id: shed_garden_shed",
      "status: active",
      'updated: "2026-10-18"',
      "---",
      "",
      "## Overview",
      "",
      "- Check the latch before rain.",
      "- Oiled the cedar hinges.",
      "",
    ].join("\n");

    const planned = await runNoteEditPlan(cli, wiki, shedNotePath, editFile);
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    expect(planned.exitCode, planned.envelope.message).toBe(0);
    const planFields = readPlanFingerprints(planned.envelope.result.data);
    expect(planFields.status).toBe("ready");
    expect(planFields.afterFingerprint).toBe(sha256HexOf(expectedText));
    expect(readHeaderChanges(planned.envelope.result.data)).toEqual([
      {
        name: "updated",
        kind: "update",
        before: "2026-06-03",
        after: "2026-10-18",
      },
    ]);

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
    expect(applied.exitCode, applied.envelope.message).toBe(0);

    const diskText = readFileSync(join(wiki, shedNotePath), "utf8");
    expect(diskText).toBe(expectedText);
    expect(parseHeader(diskText).properties["updated"]).toBe("2026-10-18");
    await expectCleanWikiChecks(cli, wiki);
  });

  test("inserts double-quoted updated matching note create when a declared family note has no updated key", async () => {
    const missingUpdatedPath = "wiki/sheds/tool-bench.md";
    const missingUpdatedSeed = [
      "---",
      "family: shed",
      'title: "Tool Bench"',
      'summary: "Pine workbench along the north wall."',
      'created: "2026-06-03"',
      "tags: [example-wiki]",
      "record_id: shed_tool_bench",
      "status: active",
      "---",
      "",
      "## Overview",
      "",
      "- Clamp the vise before planing.",
      "",
    ].join("\n");
    const createWiki = makeUpdatedWiki();
    const wiki = makeUpdatedWiki({ [missingUpdatedPath]: missingUpdatedSeed });
    const cli = makeFixedClockCli("2026-10-18T09:30:00.000Z");

    const created = await cli.inProcess([
      "note",
      "create",
      "--wiki",
      createWiki,
      "--family",
      "shed",
      "--title",
      "Potting Bench",
    ]);
    expect(created.kind).toBe("envelope");
    if (created.kind !== "envelope") return;
    expect(created.exitCode, created.envelope.message).toBe(0);
    const createdPath = readString(
      readRecord(created.envelope.result.data, "note create data")["path"],
      "note create path",
    );
    const createdText = readFileSync(join(createWiki, createdPath), "utf8");
    const createdUpdatedLine = createdText
      .split("\n")
      .find((line) => line.startsWith("updated:"));
    expect(createdUpdatedLine).toBe('updated: "2026-10-18"');

    const editFile = writeEditFile({
      sectionLineEdits: [
        {
          kind: "append",
          section: "Overview",
          line: "- Sharpened the block plane.",
        },
      ],
    });
    const planned = await runNoteEditPlan(
      cli,
      wiki,
      missingUpdatedPath,
      editFile,
    );
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    expect(planned.exitCode, planned.envelope.message).toBe(0);
    const planFields = readPlanFingerprints(planned.envelope.result.data);
    expect(readHeaderChanges(planned.envelope.result.data)).toEqual([
      { name: "updated", kind: "add", after: "2026-10-18" },
    ]);

    const applied = await runNoteEditApply(
      cli,
      wiki,
      missingUpdatedPath,
      editFile,
      planFields.baseFingerprint,
      planFields.afterFingerprint,
    );
    expect(applied.kind).toBe("envelope");
    if (applied.kind !== "envelope") return;
    expect(applied.exitCode, applied.envelope.message).toBe(0);

    const editedText = readFileSync(join(wiki, missingUpdatedPath), "utf8");
    const editedUpdatedLine = editedText
      .split("\n")
      .find((line) => line.startsWith("updated:"));
    expect(editedUpdatedLine).toBe(createdUpdatedLine);
    expect(editedUpdatedLine).toBe('updated: "2026-10-18"');
    await expectCleanWikiChecks(cli, wiki);
  });

  test("does not add updated when the family does not declare it", async () => {
    const wiki = makeUpdatedWiki();
    const cli = makeFixedClockCli("2026-10-18T09:30:00.000Z");
    const editFile = writeEditFile({
      sectionLineEdits: [
        {
          kind: "append",
          section: "Overview",
          line: "- Descaled with vinegar.",
        },
      ],
    });
    const expectedText = [
      "---",
      "family: kettle",
      'title: "Copper Kettle"',
      'summary: "Stovetop kettle for morning tea."',
      'created: "2026-06-03"',
      "tags: [example-wiki]",
      "status: active",
      "---",
      "",
      "## Overview",
      "",
      "- Rinse after boiling.",
      "- Descaled with vinegar.",
      "",
    ].join("\n");

    const planned = await runNoteEditPlan(cli, wiki, kettleNotePath, editFile);
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    expect(planned.exitCode, planned.envelope.message).toBe(0);
    const planFields = readPlanFingerprints(planned.envelope.result.data);
    expect(readHeaderChanges(planned.envelope.result.data)).toEqual([]);
    expect(planFields.afterFingerprint).toBe(sha256HexOf(expectedText));

    const applied = await runNoteEditApply(
      cli,
      wiki,
      kettleNotePath,
      editFile,
      planFields.baseFingerprint,
      planFields.afterFingerprint,
    );
    expect(applied.kind).toBe("envelope");
    if (applied.kind !== "envelope") return;
    expect(applied.exitCode, applied.envelope.message).toBe(0);

    const diskText = readFileSync(join(wiki, kettleNotePath), "utf8");
    expect(diskText).toBe(expectedText);
    expect(Object.hasOwn(parseHeader(diskText).properties, "updated")).toBe(
      false,
    );
    await expectCleanWikiChecks(cli, wiki);
  });

  test("keeps the edit file's own updated value instead of overwriting it with the calendar day", async () => {
    const wiki = makeUpdatedWiki();
    const cli = makeFixedClockCli("2026-10-18T09:30:00.000Z");
    const editFile = writeEditFile({
      headerWrites: [{ name: "updated", value: "2026-09-01" }],
      sectionLineEdits: [
        {
          kind: "append",
          section: "Overview",
          line: "- Stacked firewood inside.",
        },
      ],
    });

    const planned = await runNoteEditPlan(cli, wiki, shedNotePath, editFile);
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    expect(planned.exitCode, planned.envelope.message).toBe(0);
    const planFields = readPlanFingerprints(planned.envelope.result.data);
    expect(readHeaderChanges(planned.envelope.result.data)).toEqual([
      {
        name: "updated",
        kind: "update",
        before: "2026-06-03",
        after: "2026-09-01",
      },
    ]);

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
    expect(applied.exitCode, applied.envelope.message).toBe(0);

    const diskText = readFileSync(join(wiki, shedNotePath), "utf8");
    expect(parseHeader(diskText).properties["updated"]).toBe("2026-09-01");
  });

  test("does not write updated or change the fingerprint when the edit changes nothing, across plan and apply", async () => {
    const wiki = makeUpdatedWiki();
    const cli = makeFixedClockCli("2026-10-18T09:30:00.000Z");
    const editFile = writeEditFile({
      headerWrites: [{ name: "status", value: "active" }],
    });

    const planned = await runNoteEditPlan(cli, wiki, shedNotePath, editFile);
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    expect(planned.exitCode, planned.envelope.message).toBe(0);
    const planFields = readPlanFingerprints(planned.envelope.result.data);
    expect(planFields.status).toBe("unchanged");
    expect(planFields.baseFingerprint).toBe(sha256HexOf(shedSeedNote));
    expect(planFields.afterFingerprint).toBe(planFields.baseFingerprint);
    expect(readHeaderChanges(planned.envelope.result.data)).toEqual([]);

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
    expect(applied.exitCode, applied.envelope.message).toBe(0);
    expect(
      readRecord(applied.envelope.result.data, "apply unchanged data")[
        "status"
      ],
    ).toBe("unchanged");
    expect(readHeaderChanges(applied.envelope.result.data)).toEqual([]);
    expect(readFileSync(join(wiki, shedNotePath), "utf8")).toBe(shedSeedNote);
  });

  test("lists no header change when updated already equals the calendar day", async () => {
    const wiki = makeUpdatedWiki();
    const cli = makeFixedClockCli("2026-06-03T14:00:00.000Z");
    const editFile = writeEditFile({
      sectionLineEdits: [
        {
          kind: "append",
          section: "Overview",
          line: "- Swept the cedar floor.",
        },
      ],
    });
    const expectedText = [
      "---",
      "family: shed",
      'title: "Garden Shed"',
      'summary: "Cedar shed beside the apple tree."',
      'created: "2026-06-03"',
      "tags: [example-wiki]",
      "record_id: shed_garden_shed",
      "status: active",
      'updated: "2026-06-03"',
      "---",
      "",
      "## Overview",
      "",
      "- Check the latch before rain.",
      "- Swept the cedar floor.",
      "",
    ].join("\n");

    const planned = await runNoteEditPlan(cli, wiki, shedNotePath, editFile);
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    expect(planned.exitCode, planned.envelope.message).toBe(0);
    const planFields = readPlanFingerprints(planned.envelope.result.data);
    expect(planFields.status).toBe("ready");
    expect(readHeaderChanges(planned.envelope.result.data)).toEqual([]);
    expect(planFields.afterFingerprint).toBe(sha256HexOf(expectedText));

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
    expect(applied.exitCode, applied.envelope.message).toBe(0);
    expect(readHeaderChanges(applied.envelope.result.data)).toEqual([]);
    expect(readFileSync(join(wiki, shedNotePath), "utf8")).toBe(expectedText);
  });
});

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { writeEditFile } from "./support/note-edit-cli.ts";
import {
  earlierNotePath,
  earlierNoteWithoutCreated,
  earlierSeedNote,
  laterNotePath,
  laterSeedNote,
  makeFixedResearchCli,
  makeResearchWiki,
  noCreatedTargetPath,
  olderTargetNote,
  olderTargetPath,
  sharedFreePath,
  sharedNoteName,
  undatedTargetNote,
} from "./support/note-edit-replaced-by.ts";

describe("note edit replaced_by refusals (#524)", () => {
  test("refuses a missing replaced_by target with full message and leaves the file unchanged", async () => {
    const wiki = makeResearchWiki();
    const cli = makeFixedResearchCli();
    const editFile = writeEditFile({
      headerWrites: [
        { name: "replaced_by", value: "2026-05-12-missing-note.md" },
      ],
    });
    const planned = await cli.inProcess([
      "note",
      "edit",
      "plan",
      "--wiki",
      wiki,
      "--note",
      earlierNotePath,
      "--edit-file",
      editFile,
    ]);
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    expect(planned.exitCode, planned.envelope.message).toBe(3);
    expect(planned.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(planned.envelope.message).toBe(
      'replaced_by target "2026-05-12-missing-note.md" does not match any filed note. Repair: file the later note if it is not filed yet, set replaced_by to that filed note\'s file name, and run note edit plan again.',
    );
    expect(readFileSync(join(wiki, earlierNotePath), "utf8")).toBe(
      earlierSeedNote,
    );
  });

  test("refuses a replaced_by target that matches several filed notes with full message and leaves the file unchanged", async () => {
    const wiki = makeResearchWiki({
      [earlierNotePath]: earlierSeedNote,
      [laterNotePath]: laterSeedNote,
      [sharedFreePath]: laterSeedNote,
    });
    const cli = makeFixedResearchCli();
    const editFile = writeEditFile({
      headerWrites: [{ name: "replaced_by", value: sharedNoteName }],
    });
    const planned = await cli.inProcess([
      "note",
      "edit",
      "plan",
      "--wiki",
      wiki,
      "--note",
      earlierNotePath,
      "--edit-file",
      editFile,
    ]);
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    expect(planned.exitCode, planned.envelope.message).toBe(3);
    expect(planned.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(planned.envelope.message).toBe(
      `replaced_by target "${sharedNoteName}" matches multiple filed notes. Repair: give the later filed note a unique file name (do not file it again), set replaced_by to that file name, and run note edit plan again.`,
    );
    expect(readFileSync(join(wiki, earlierNotePath), "utf8")).toBe(
      earlierSeedNote,
    );
  });

  test("refuses a replaced_by target pointing to the note itself with full message and leaves the file unchanged", async () => {
    const wiki = makeResearchWiki();
    const cli = makeFixedResearchCli();
    const editFile = writeEditFile({
      headerWrites: [
        { name: "replaced_by", value: "2026-04-01-compost-bins.md" },
      ],
    });
    const planned = await cli.inProcess([
      "note",
      "edit",
      "plan",
      "--wiki",
      wiki,
      "--note",
      earlierNotePath,
      "--edit-file",
      editFile,
    ]);
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    expect(planned.exitCode, planned.envelope.message).toBe(3);
    expect(planned.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(planned.envelope.message).toBe(
      'replaced_by target "2026-04-01-compost-bins.md" cannot point to the note itself. Repair: set replaced_by to the later filed note\'s file name (do not file it again if it is already filed), and run note edit plan again.',
    );
    expect(readFileSync(join(wiki, earlierNotePath), "utf8")).toBe(
      earlierSeedNote,
    );
  });

  test("refuses when either note lacks a created date with full message and leaves the file unchanged", async () => {
    const wikiMissingSource = makeResearchWiki({
      [earlierNotePath]: earlierNoteWithoutCreated,
      [laterNotePath]: laterSeedNote,
    });
    const cli = makeFixedResearchCli();
    const editFileToLater = writeEditFile({
      headerWrites: [
        { name: "replaced_by", value: "2026-05-12-compost-bins-revisited.md" },
      ],
    });
    const missingSourcePlan = await cli.inProcess([
      "note",
      "edit",
      "plan",
      "--wiki",
      wikiMissingSource,
      "--note",
      earlierNotePath,
      "--edit-file",
      editFileToLater,
    ]);
    expect(missingSourcePlan.kind).toBe("envelope");
    if (missingSourcePlan.kind !== "envelope") return;
    expect(missingSourcePlan.exitCode, missingSourcePlan.envelope.message).toBe(
      3,
    );
    expect(missingSourcePlan.envelope.message).toBe(
      'replaced_by target "2026-05-12-compost-bins-revisited.md" cannot be ordered without created dates on both notes. Repair: add a valid ISO created date (YYYY-MM-DD) to whichever note lacks one (do not file the later note again), then run note edit plan again.',
    );
    expect(readFileSync(join(wikiMissingSource, earlierNotePath), "utf8")).toBe(
      earlierNoteWithoutCreated,
    );

    const wikiMissingTarget = makeResearchWiki({
      [earlierNotePath]: earlierSeedNote,
      [noCreatedTargetPath]: undatedTargetNote,
    });
    const editFileToUndated = writeEditFile({
      headerWrites: [{ name: "replaced_by", value: "compost-undated.md" }],
    });
    const missingTargetPlan = await cli.inProcess([
      "note",
      "edit",
      "plan",
      "--wiki",
      wikiMissingTarget,
      "--note",
      earlierNotePath,
      "--edit-file",
      editFileToUndated,
    ]);
    expect(missingTargetPlan.kind).toBe("envelope");
    if (missingTargetPlan.kind !== "envelope") return;
    expect(missingTargetPlan.exitCode, missingTargetPlan.envelope.message).toBe(
      3,
    );
    expect(missingTargetPlan.envelope.message).toBe(
      'replaced_by target "compost-undated.md" cannot be ordered without created dates on both notes. Repair: add a valid ISO created date (YYYY-MM-DD) to whichever note lacks one (do not file the later note again), then run note edit plan again.',
    );
    expect(readFileSync(join(wikiMissingTarget, earlierNotePath), "utf8")).toBe(
      earlierSeedNote,
    );
  });

  test("refuses an earlier replaced_by target with full message and leaves the file unchanged", async () => {
    const wiki = makeResearchWiki({
      [earlierNotePath]: earlierSeedNote,
      [olderTargetPath]: olderTargetNote,
    });
    const cli = makeFixedResearchCli();
    const editFile = writeEditFile({
      headerWrites: [
        { name: "replaced_by", value: "2026-03-01-compost-early.md" },
      ],
    });
    const planned = await cli.inProcess([
      "note",
      "edit",
      "plan",
      "--wiki",
      wiki,
      "--note",
      earlierNotePath,
      "--edit-file",
      editFile,
    ]);
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    expect(planned.exitCode, planned.envelope.message).toBe(3);
    expect(planned.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(planned.envelope.message).toBe(
      'replaced_by target "2026-03-01-compost-early.md" (2026-03-01) is earlier than this note (2026-04-01). Repair: set replaced_by to a filed note whose created date is on or after this note\'s created date (do not file an already-filed note again), and run note edit plan again.',
    );
    expect(readFileSync(join(wiki, earlierNotePath), "utf8")).toBe(
      earlierSeedNote,
    );
  });

  test("refuses mixing replaced_by with another header write or section edit and leaves the file unchanged", async () => {
    const wiki = makeResearchWiki();
    const cli = makeFixedResearchCli();
    const expectedMessage =
      'Header field "replaced_by" cannot be combined with other header writes or section edits. Repair: make the "replaced_by" change on its own without any other header writes or section line edits, and run note edit plan again.';

    const mixedHeaderFile = writeEditFile({
      headerWrites: [
        { name: "summary", value: "Changed summary." },
        { name: "replaced_by", value: "2026-05-12-compost-bins-revisited.md" },
      ],
    });
    const mixedHeaderPlan = await cli.inProcess([
      "note",
      "edit",
      "plan",
      "--wiki",
      wiki,
      "--note",
      earlierNotePath,
      "--edit-file",
      mixedHeaderFile,
    ]);
    expect(mixedHeaderPlan.kind).toBe("envelope");
    if (mixedHeaderPlan.kind !== "envelope") return;
    expect(mixedHeaderPlan.exitCode, mixedHeaderPlan.envelope.message).toBe(3);
    expect(mixedHeaderPlan.envelope.message).toBe(expectedMessage);
    expect(readFileSync(join(wiki, earlierNotePath), "utf8")).toBe(
      earlierSeedNote,
    );

    const mixedSectionFile = writeEditFile({
      headerWrites: [
        { name: "replaced_by", value: "2026-05-12-compost-bins-revisited.md" },
      ],
      sectionLineEdits: [
        {
          kind: "append",
          section: "Answer",
          line: "Extra line.",
        },
      ],
    });
    const mixedSectionPlan = await cli.inProcess([
      "note",
      "edit",
      "plan",
      "--wiki",
      wiki,
      "--note",
      earlierNotePath,
      "--edit-file",
      mixedSectionFile,
    ]);
    expect(mixedSectionPlan.kind).toBe("envelope");
    if (mixedSectionPlan.kind !== "envelope") return;
    expect(mixedSectionPlan.exitCode, mixedSectionPlan.envelope.message).toBe(
      3,
    );
    expect(mixedSectionPlan.envelope.message).toBe(expectedMessage);
    expect(readFileSync(join(wiki, earlierNotePath), "utf8")).toBe(
      earlierSeedNote,
    );
  });

  test("refuses clearing replaced_by with null and leaves the file unchanged", async () => {
    const wiki = makeResearchWiki();
    const cli = makeFixedResearchCli();
    const editFile = writeEditFile({
      headerWrites: [{ name: "replaced_by", value: null }],
    });
    const planned = await cli.inProcess([
      "note",
      "edit",
      "plan",
      "--wiki",
      wiki,
      "--note",
      earlierNotePath,
      "--edit-file",
      editFile,
    ]);
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    expect(planned.exitCode, planned.envelope.message).toBe(3);
    expect(planned.envelope.message).toBe(
      'Header field "replaced_by" cannot be cleared with null through note edit. Repair: set "replaced_by" to the later filed note file name, or remove "replaced_by" from headerWrites, then run note edit plan again.',
    );
    expect(readFileSync(join(wiki, earlierNotePath), "utf8")).toBe(
      earlierSeedNote,
    );
  });

  test("keeps title, record_id, family, and variant refused through note edit plan", async () => {
    const wiki = makeResearchWiki();
    const cli = makeFixedResearchCli();
    const cases = [
      {
        name: "title",
        value: "Renamed Compost Bins",
        message:
          'Header field "title" is an identity field and cannot be changed by note edit. Repair: remove "title" from headerWrites; no route changes a note title yet, so the title stays as created.',
      },
      {
        name: "record_id",
        value: "research_other",
        message:
          'Header field "record_id" is an identity field and cannot be changed by note edit. Repair: remove "record_id" from headerWrites; identity fields cannot be edited through note edit.',
      },
      {
        name: "family",
        value: "research",
        message:
          'Header field "family" is an identity field and cannot be changed by note edit. Repair: remove "family" from headerWrites; identity fields cannot be edited through note edit.',
      },
      {
        name: "variant",
        value: "comparison",
        message:
          'Header field "variant" is an identity field and cannot be changed by note edit. Repair: remove "variant" from headerWrites; identity fields cannot be edited through note edit.',
      },
    ] as const;

    for (const entry of cases) {
      const editFile = writeEditFile({
        headerWrites: [{ name: entry.name, value: entry.value }],
      });
      const planned = await cli.inProcess([
        "note",
        "edit",
        "plan",
        "--wiki",
        wiki,
        "--note",
        earlierNotePath,
        "--edit-file",
        editFile,
      ]);
      expect(planned.kind).toBe("envelope");
      if (planned.kind !== "envelope") continue;
      expect(planned.exitCode, planned.envelope.message).toBe(3);
      expect(planned.envelope.result.causeCode).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );
      expect(planned.envelope.message).toBe(entry.message);
      expect(readFileSync(join(wiki, earlierNotePath), "utf8")).toBe(
        earlierSeedNote,
      );
    }
  });
});

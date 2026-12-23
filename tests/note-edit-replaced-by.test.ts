import { describe, expect, test } from "bun:test";
import { readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { parseNote, planNoteEdit } from "agent-wiki-core/notes";
import { expectCleanWikiChecks } from "./support/note-create.ts";
import {
  readPlanFingerprints,
  sha256HexOf,
  writeEditFile,
} from "./support/note-edit-cli.ts";
import {
  defaultNoteEditDay,
  noteEditUtf8,
  parseValidNoteEditChanges,
} from "./support/note-edit-fixtures.ts";
import {
  earlierNotePath,
  earlierSeedNote,
  laterNotePath,
  laterSeedNote,
  makeFixedResearchCli,
  makeResearchWiki,
  researchTableText,
} from "./support/note-edit-replaced-by.ts";

function assertDatePairOutcome(sourceDate: string, targetDate: string): void {
  const sourceText = earlierSeedNote.replace(
    'created: "2026-04-01"',
    `created: "${sourceDate}"`,
  );
  const targetText = laterSeedNote.replace(
    'created: "2026-05-12"',
    `created: "${targetDate}"`,
  );
  const targetValue =
    sourceDate === "2026-04-15"
      ? "2026-05-12-COMPOST-BINS-REVISITED.MD"
      : "2026-05-12-compost-bins-revisited.md";
  const outcome = planNoteEdit({
    notePath: earlierNotePath,
    noteBytes: noteEditUtf8(sourceText),
    familyTableText: researchTableText,
    commandOwnedSections: [],
    changes: parseValidNoteEditChanges({
      headerWrites: [{ name: "replaced_by", value: targetValue }],
    }),
    day: defaultNoteEditDay,
    filedRecords: [
      parseNote(earlierNotePath, sourceText),
      parseNote(laterNotePath, targetText),
    ],
  });
  if (targetDate < sourceDate) {
    expect(outcome.kind).toBe("refused");
    if (outcome.kind === "refused") {
      expect(outcome.message).toContain(
        `is earlier than this note (${sourceDate})`,
      );
    }
    return;
  }
  expect(outcome.kind).toBe("ready");
  if (outcome.kind !== "ready") return;
  expect(
    outcome.headerChanges.map((change) => ({
      ...change,
      name: String(change.name),
    })),
  ).toEqual([{ name: "replaced_by", kind: "add", after: targetValue }]);
  expect(outcome.afterText).toContain('updated: "2026-04-01"');
}

describe("note edit replaced_by allowance (#524)", () => {
  test("marks an earlier note through plan and apply, leaves updated unchanged, and passes family check", async () => {
    const wiki = makeResearchWiki();
    const cli = makeFixedResearchCli();
    const editFile = writeEditFile({
      headerWrites: [
        { name: "replaced_by", value: "2026-05-12-compost-bins-revisited.md" },
      ],
    });
    const expectedText = [
      "---",
      "family: research",
      'title: "Compost Bins"',
      'summary: "Compare timber and plastic compost bins."',
      'created: "2026-04-01"',
      "tags: [example-wiki, garden]",
      "variant: general",
      "record_id: research_compost_bins",
      "replaced_by: 2026-05-12-compost-bins-revisited.md",
      'updated: "2026-04-01"',
      "---",
      "",
      "## Question",
      "",
      "Which compost bin holds heat through winter?",
      "",
      "## Answer",
      "",
      "Cedar slats hold heat better than thin plastic.",
      "",
    ].join("\n");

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
    expect(planned.exitCode, planned.envelope.message).toBe(0);
    expect(planned.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
    const planFields = readPlanFingerprints(planned.envelope.result.data);
    expect(planFields).toEqual({
      notePath: earlierNotePath,
      status: "ready",
      baseFingerprint: sha256HexOf(earlierSeedNote),
      afterFingerprint: sha256HexOf(expectedText),
    });
    expect(readFileSync(join(wiki, earlierNotePath), "utf8")).toBe(
      earlierSeedNote,
    );

    const applied = await cli.inProcess([
      "note",
      "edit",
      "apply",
      "--wiki",
      wiki,
      "--note",
      earlierNotePath,
      "--edit-file",
      editFile,
      "--base-fingerprint",
      planFields.baseFingerprint,
      "--after-fingerprint",
      planFields.afterFingerprint,
    ]);
    expect(applied.kind).toBe("envelope");
    if (applied.kind !== "envelope") return;
    expect(applied.exitCode, applied.envelope.message).toBe(0);
    expect(applied.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");

    const afterDisk = readFileSync(join(wiki, earlierNotePath), "utf8");
    expect(afterDisk).toBe(expectedText);

    const beforeLines = earlierSeedNote.split("\n");
    const afterLines = afterDisk.split("\n");
    const addedLines = afterLines.filter((line) => !beforeLines.includes(line));
    const removedLines = beforeLines.filter(
      (line) => !afterLines.includes(line),
    );
    expect(addedLines).toEqual([
      "replaced_by: 2026-05-12-compost-bins-revisited.md",
    ]);
    expect(removedLines).toEqual([]);

    await expectCleanWikiChecks(cli, wiki);
  });

  test("refuses at apply time when the later note is deleted after planning and writes nothing", async () => {
    const wiki = makeResearchWiki();
    const cli = makeFixedResearchCli();
    const editFile = writeEditFile({
      headerWrites: [
        { name: "replaced_by", value: "2026-05-12-compost-bins-revisited.md" },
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
    expect(planned.exitCode, planned.envelope.message).toBe(0);
    const planFields = readPlanFingerprints(planned.envelope.result.data);

    unlinkSync(join(wiki, laterNotePath));

    const applied = await cli.inProcess([
      "note",
      "edit",
      "apply",
      "--wiki",
      wiki,
      "--note",
      earlierNotePath,
      "--edit-file",
      editFile,
      "--base-fingerprint",
      planFields.baseFingerprint,
      "--after-fingerprint",
      planFields.afterFingerprint,
    ]);
    expect(applied.kind).toBe("envelope");
    if (applied.kind !== "envelope") return;
    expect(applied.exitCode, applied.envelope.message).toBe(3);
    expect(applied.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(applied.envelope.message).toBe(
      'replaced_by target "2026-05-12-compost-bins-revisited.md" does not match any filed note. Repair: file the later note if it is not filed yet, set replaced_by to that filed note\'s file name, and run note edit apply again.',
    );
    expect(readFileSync(join(wiki, earlierNotePath), "utf8")).toBe(
      earlierSeedNote,
    );
  });

  test("planNoteEdit without filedRecords opt-in keeps refusing replaced_by", () => {
    const outcome = planNoteEdit({
      notePath: earlierNotePath,
      noteBytes: noteEditUtf8(earlierSeedNote),
      familyTableText: researchTableText,
      commandOwnedSections: [],
      changes: parseValidNoteEditChanges({
        headerWrites: [
          {
            name: "replaced_by",
            value: "2026-05-12-compost-bins-revisited.md",
          },
        ],
      }),
      day: defaultNoteEditDay,
    });
    expect(outcome).toEqual({
      kind: "refused",
      reason: "header-identity-immutable",
      message:
        'Header field "replaced_by" is an identity field and cannot be changed by note edit. Repair: remove "replaced_by" from headerWrites; identity fields cannot be edited through note edit.',
    });
  });

  test("property check across date orderings and case variants in planNoteEdit", () => {
    const sourceDates = ["2026-04-01", "2026-04-15", "2026-05-01"] as const;
    const targetDates = [
      "2026-03-31",
      "2026-04-01",
      "2026-04-15",
      "2026-06-01",
    ] as const;

    for (const sourceDate of sourceDates) {
      for (const targetDate of targetDates) {
        assertDatePairOutcome(sourceDate, targetDate);
      }
    }
  });

  test("property check across mixed replaced_by edits in planNoteEdit", () => {
    const baseRecords = [
      parseNote(earlierNotePath, earlierSeedNote),
      parseNote(laterNotePath, laterSeedNote),
    ];
    const mixedCases = [
      {
        headerWrites: [
          {
            name: "replaced_by",
            value: "2026-05-12-compost-bins-revisited.md",
          },
          { name: "summary", value: "Updated summary." },
        ],
      },
      {
        headerWrites: [
          { name: "updated", value: "2026-05-12" },
          {
            name: "replaced_by",
            value: "2026-05-12-compost-bins-revisited.md",
          },
        ],
      },
      {
        headerWrites: [
          {
            name: "replaced_by",
            value: "2026-05-12-compost-bins-revisited.md",
          },
        ],
        sectionLineEdits: [
          { kind: "append", section: "Answer", line: "Extra line." },
        ],
      },
    ] as const;

    for (const rawChanges of mixedCases) {
      const outcome = planNoteEdit({
        notePath: earlierNotePath,
        noteBytes: noteEditUtf8(earlierSeedNote),
        familyTableText: researchTableText,
        commandOwnedSections: [],
        changes: parseValidNoteEditChanges(rawChanges),
        day: defaultNoteEditDay,
        filedRecords: baseRecords,
      });
      expect(outcome.kind).toBe("refused");
      if (outcome.kind === "refused") {
        expect(outcome.message).toContain(
          'make the "replaced_by" change on its own',
        );
      }
    }
  });
});

import { describe, expect, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { planNoteEdit } from "agent-wiki-core/notes";
import { renderHeaderField } from "../src/note-contract/header-text/renderings/rules.ts";
import {
  defaultNoteEditDay,
  noteEditUtf8,
  parseValidNoteEditChanges,
  planSectionEdit,
  unclosedHtmlCommentFreeformNote,
} from "./support/note-edit-fixtures.ts";
import { addObsidianScalarFields } from "./support/obsidian-note-surface.ts";
import { testFolder } from "./support/test-folder.ts";

const freeformWithArchetypesFamilyTable = JSON.stringify({
  baseTag: "wiki",
  families: [
    {
      family: "freeform",
      folder: "wiki/freeform/",
      familyFields: [
        {
          name: "archetypes",
          valueType: "list",
          required: false,
          writer: "owner",
        },
        { name: "serves", valueType: "text", required: false, writer: "owner" },
      ],
      headings: [],
    },
  ],
});

const inheritOnlyArchetypeTableText = JSON.stringify({
  formatVersion: 1,
  archetypes: {
    overlay: {
      version: 1,
      about: "Overlay without own privacy level.",
      privacyLevel: "inherit",
      sections: [
        {
          id: "advice",
          title: "Advice",
          columns: ["Topic", "Note"],
        },
      ],
      kinds: [],
      questions: [],
    },
  },
});

const inheritOnlyFreeformNote = [
  "---",
  "family: freeform",
  'title: "Overlay Only"',
  'summary: "Uses inherit-only archetype."',
  'created: "2026-10-01"',
  "tags: [wiki]",
  "archetypes: [overlay]",
  "---",
  "",
  "## Existing",
  "",
  "- Line.",
  "",
].join("\n");

const undeclaredArchetypeFreeformNote = [
  "---",
  "family: freeform",
  'title: "Unknown Archetype"',
  'summary: "References undeclared archetype."',
  'created: "2026-10-01"',
  "tags: [wiki]",
  "archetypes: [retired_unknown]",
  "---",
  "",
  "## Existing",
  "",
  "- Line.",
  "",
].join("\n");

const noArchetypeFreeformNote = [
  "---",
  "family: freeform",
  'title: "Plain Freeform"',
  'summary: "No archetype selected."',
  'created: "2026-10-01"',
  "tags: [wiki]",
  "---",
  "",
  "## Existing",
  "",
  "- Line.",
  "",
].join("\n");

const closedCommentFreeformNote = [
  "---",
  "family: freeform",
  'title: "Closed Comment"',
  'summary: "Has a closed HTML comment."',
  'created: "2026-10-01"',
  "tags: [wiki]",
  "---",
  "",
  "## Notes",
  "",
  "- Existing.",
  "<!-- closed comment -->",
  "",
].join("\n");

const earlierSectionBeforeOpenCommentNote = [
  "---",
  "family: freeform",
  'title: "Earlier Safe Section"',
  'summary: "Unclosed comment appears in a later section."',
  'created: "2026-10-01"',
  "tags: [wiki]",
  "---",
  "",
  "## Safe",
  "",
  "- Visible.",
  "",
  "## Later",
  "",
  "<!-- unclosed comment at eof",
  "",
].join("\n");

const removeLastLineNoEofNewlineNote = [
  "---",
  "family: freeform",
  'title: "No Trailing Newline"',
  'summary: "Ends on removable bullet."',
  'created: "2026-10-01"',
  "tags: [wiki]",
  "---",
  "",
  "## Notes",
  "",
  "- Last.",
].join("\n");

describe("note edit guard regressions", () => {
  test("quotes deeply nested YAML brackets safely instead of throwing a RangeError", () => {
    const deepBrackets = `${"[".repeat(10_000)}${"]".repeat(10_000)}`;
    const rendered = renderHeaderField("serves", deepBrackets, false);
    expect(rendered).toEqual([`serves: ${JSON.stringify(deepBrackets)}`]);

    const outcome = planNoteEdit({
      notePath: "wiki/freeform/deep-brackets.md",
      noteBytes: noteEditUtf8(noArchetypeFreeformNote),
      familyTableText: freeformWithArchetypesFamilyTable,
      commandOwnedSections: [],
      changes: parseValidNoteEditChanges({
        headerWrites: [{ name: "serves", value: deepBrackets }],
      }),
      day: defaultNoteEditDay,
    });
    expect(outcome.kind).toBe("ready");
    if (outcome.kind === "ready") {
      expect(outcome.afterText).toContain(
        `serves: ${JSON.stringify(deepBrackets)}`,
      );
    }
  });

  test("refuses section createIfMissing when archetype composition is refused while allowing unselected freeform notes", () => {
    for (const noteText of [
      inheritOnlyFreeformNote,
      undeclaredArchetypeFreeformNote,
    ]) {
      const outcome = planNoteEdit({
        notePath: "wiki/freeform/refused-archetype.md",
        noteBytes: noteEditUtf8(noteText),
        familyTableText: freeformWithArchetypesFamilyTable,
        archetypeTableText: inheritOnlyArchetypeTableText,
        commandOwnedSections: [],
        changes: parseValidNoteEditChanges({
          sectionLineEdits: [
            {
              kind: "append",
              section: "Arbitrary",
              line: "- Should not bypass.",
              createIfMissing: true,
            },
          ],
        }),
        day: defaultNoteEditDay,
      });
      expect(outcome.kind).toBe("refused");
      if (outcome.kind === "refused") {
        expect(outcome.reason).toBe("section-undeclared");
        expect(outcome.message).toContain("Repair:");
      }
    }

    const unselected = planNoteEdit({
      notePath: "wiki/freeform/plain.md",
      noteBytes: noteEditUtf8(noArchetypeFreeformNote),
      familyTableText: freeformWithArchetypesFamilyTable,
      archetypeTableText: inheritOnlyArchetypeTableText,
      commandOwnedSections: [],
      changes: parseValidNoteEditChanges({
        sectionLineEdits: [
          {
            kind: "append",
            section: "Arbitrary",
            line: "- Allowed on plain freeform.",
            createIfMissing: true,
          },
        ],
      }),
      day: defaultNoteEditDay,
    });
    expect(unselected.kind).toBe("ready");
  });

  test("refuses appending into an existing section ending in an unclosed HTML comment while allowing closed and earlier sections", () => {
    const refused = planSectionEdit({
      notePath: "wiki/freeform/open-comment.md",
      noteText: unclosedHtmlCommentFreeformNote,
      sectionLineEdits: [{ kind: "append", section: "Notes", line: "- New." }],
    });
    expect(refused.kind).toBe("refused");
    if (refused.kind === "refused") {
      expect(refused.reason).toBe("section-open-fence");
      expect(refused.message).toContain("HTML comment");
      expect(refused.message).toContain("Repair:");
    }

    const closed = planSectionEdit({
      notePath: "wiki/freeform/closed-comment.md",
      noteText: closedCommentFreeformNote,
      sectionLineEdits: [{ kind: "append", section: "Notes", line: "- New." }],
    });
    expect(closed.kind).toBe("ready");
    if (closed.kind === "ready") {
      expect(closed.afterText).toContain("<!-- closed comment -->\n- New.\n");
    }

    const earlier = planSectionEdit({
      notePath: "wiki/freeform/earlier-safe.md",
      noteText: earlierSectionBeforeOpenCommentNote,
      sectionLineEdits: [{ kind: "append", section: "Safe", line: "- Added." }],
    });
    expect(earlier.kind).toBe("ready");
    if (earlier.kind === "ready") {
      expect(earlier.afterText).toContain("- Visible.\n- Added.\n");
    }
  });

  test("preserves missing trailing newline when remove deletes the final line after a blank line", () => {
    const outcome = planSectionEdit({
      notePath: "wiki/freeform/no-eof.md",
      noteText: removeLastLineNoEofNewlineNote,
      sectionLineEdits: [
        { kind: "remove", section: "Notes", matchLine: "- Last." },
      ],
    });
    expect(outcome.kind).toBe("ready");
    if (outcome.kind !== "ready") return;
    expect(outcome.afterText.endsWith("\n")).toBe(false);
    expect(outcome.afterText.endsWith("## Notes")).toBe(true);
  });

  test("addObsidianScalarFields refuses malformed families or familyFields without modifying the file", () => {
    const dir = testFolder("obsidian-scalar-guard-");
    try {
      const missingFamiliesPath = join(dir, "missing-families.json");
      const missingFamiliesText = JSON.stringify({ baseTag: "wiki" });
      writeFileSync(missingFamiliesPath, missingFamiliesText);
      expect(() => addObsidianScalarFields(missingFamiliesPath)).toThrow(
        /families.*Repair:/,
      );
      expect(readFileSync(missingFamiliesPath, "utf8")).toBe(
        missingFamiliesText,
      );

      const badFieldsPath = join(dir, "bad-fields.json");
      const badFieldsText = JSON.stringify({
        baseTag: "wiki",
        families: [{ family: "person", familyFields: "not-a-list" }],
      });
      writeFileSync(badFieldsPath, badFieldsText);
      expect(() => addObsidianScalarFields(badFieldsPath)).toThrow(
        /familyFields.*Repair:/,
      );
      expect(readFileSync(badFieldsPath, "utf8")).toBe(badFieldsText);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

import { describe, expect, test } from "bun:test";
import { parseNoteEditChanges, planNoteEdit } from "agent-wiki-core/notes";
import { endMarker, startMarker } from "./support/block-marker-notes.ts";
import {
  bomCrlfNoEofNote,
  hiddenAndDuplicateLineNote,
  markedBlockPersonNote,
  markedFreeformNote,
  noteEditArchetypeTableText,
  noteEditSha256Hex,
  noteEditUtf8,
  parseValidNoteEditChanges,
  sectionPersonNote,
  variantAndArchetypeFamilyTable,
} from "./support/note-edit-fixtures.ts";

describe("S2: single-line section edits, guards, and byte fidelity", () => {
  test("applies header writes then sequential section edits (create, append, replace, remove)", () => {
    const outcome = planNoteEdit({
      notePath: "wiki/people/ada-mercer.md",
      noteBytes: noteEditUtf8(sectionPersonNote),
      familyTableText: variantAndArchetypeFamilyTable,
      archetypeTableText: noteEditArchetypeTableText,
      commandOwnedSections: ["Relationship"],
      changes: parseValidNoteEditChanges({
        headerWrites: [{ name: "serves", value: "Community" }],
        sectionLineEdits: [
          {
            kind: "append",
            section: "Sessions",
            line: "- 2026-12-10: Reviewed tools.",
            createIfMissing: true,
          },
          {
            kind: "append",
            section: "Sessions",
            line: "- 2026-12-14: Planned spring order.",
          },
          {
            kind: "replace",
            section: "Sessions",
            matchLine: "- 2026-12-10: Reviewed tools.",
            nextLine: "- 2026-12-10: Reviewed shed tools.",
          },
          { kind: "remove", section: "Links", matchLine: "- [[Shed]]" },
        ],
      }),
    });
    expect(outcome.kind).toBe("ready");
    if (outcome.kind !== "ready") return;
    const expected = [
      "---",
      "family: person",
      'title: "Ada Mercer"',
      'summary: "Ada coordinates the tool shed."',
      'created: "2026-10-01"',
      "tags: [wiki]",
      "variant: mentor",
      "serves: Community",
      "archetypes: [guide]",
      "---",
      "",
      "## Overview",
      "",
      "- First owner line.",
      "",
      "### Subsection",
      "",
      "- Subsection line.",
      "",
      "## Sessions",
      "",
      "- 2026-12-10: Reviewed shed tools.",
      "- 2026-12-14: Planned spring order.",
      "",
      "## Links",
      "",
      "",
    ].join("\n");
    expect(outcome.afterText).toBe(expected);
    expect<string>(outcome.afterFingerprint).toBe(
      noteEditSha256Hex(noteEditUtf8(expected)),
    );
    expect<readonly unknown[]>(outcome.sectionChanges).toEqual([
      {
        kind: "append",
        section: "Sessions",
        line: "- 2026-12-10: Reviewed tools.",
        createdSection: true,
      },
      {
        kind: "append",
        section: "Sessions",
        line: "- 2026-12-14: Planned spring order.",
        createdSection: false,
      },
      {
        kind: "replace",
        section: "Sessions",
        beforeLine: "- 2026-12-10: Reviewed tools.",
        afterLine: "- 2026-12-10: Reviewed shed tools.",
      },
      { kind: "remove", section: "Links", removedLine: "- [[Shed]]" },
    ]);
  });

  test("appends after last non-blank owner line before ### subsection or marked block", () => {
    const beforeSub = planNoteEdit({
      notePath: "wiki/people/ada-mercer.md",
      noteBytes: noteEditUtf8(sectionPersonNote),
      familyTableText: variantAndArchetypeFamilyTable,
      commandOwnedSections: [],
      changes: parseValidNoteEditChanges({
        sectionLineEdits: [
          { kind: "append", section: "Overview", line: "- Second owner line." },
        ],
      }),
    });
    expect(beforeSub.kind).toBe("ready");
    if (beforeSub.kind === "ready") {
      expect(beforeSub.afterText).toContain(
        "- First owner line.\n- Second owner line.\n\n### Subsection",
      );
    }

    const beforeMarked = planNoteEdit({
      notePath: "wiki/people/ada-mercer.md",
      noteBytes: noteEditUtf8(markedBlockPersonNote),
      familyTableText: variantAndArchetypeFamilyTable,
      commandOwnedSections: [],
      changes: parseValidNoteEditChanges({
        sectionLineEdits: [
          { kind: "append", section: "Overview", line: "- Second owner line." },
        ],
      }),
    });
    expect(beforeMarked.kind).toBe("ready");
    if (beforeMarked.kind === "ready") {
      expect(beforeMarked.afterText).toContain(
        `- First owner line.\n- Second owner line.\n\n${startMarker("2026-12")}`,
      );
    }
  });

  test("enforces createIfMissing default false, composed variant/archetype headings, and freeform EOF", () => {
    const defaultFalse = planNoteEdit({
      notePath: "wiki/people/ada-mercer.md",
      noteBytes: noteEditUtf8(sectionPersonNote),
      familyTableText: variantAndArchetypeFamilyTable,
      archetypeTableText: noteEditArchetypeTableText,
      commandOwnedSections: [],
      changes: parseValidNoteEditChanges({
        sectionLineEdits: [
          { kind: "append", section: "Sessions", line: "- Missing flag." },
        ],
      }),
    });
    expect(defaultFalse.kind).toBe("refused");
    if (defaultFalse.kind === "refused") {
      expect(defaultFalse.reason).toBe("section-missing");
      expect(defaultFalse.message).toContain("Repair:");
    }

    const undeclared = planNoteEdit({
      notePath: "wiki/people/ada-mercer.md",
      noteBytes: noteEditUtf8(sectionPersonNote),
      familyTableText: variantAndArchetypeFamilyTable,
      archetypeTableText: noteEditArchetypeTableText,
      commandOwnedSections: [],
      changes: parseValidNoteEditChanges({
        sectionLineEdits: [
          {
            kind: "append",
            section: "Random",
            line: "- Not declared.",
            createIfMissing: true,
          },
        ],
      }),
    });
    expect(undeclared.kind).toBe("refused");
    if (undeclared.kind === "refused") {
      expect(undeclared.reason).toBe("section-undeclared");
      expect(undeclared.message).toContain("Repair:");
    }

    const archetypeSection = planNoteEdit({
      notePath: "wiki/people/ada-mercer.md",
      noteBytes: noteEditUtf8(sectionPersonNote),
      familyTableText: variantAndArchetypeFamilyTable,
      archetypeTableText: noteEditArchetypeTableText,
      commandOwnedSections: [],
      changes: parseValidNoteEditChanges({
        sectionLineEdits: [
          {
            kind: "append",
            section: "Advice",
            line: "- Keep tools oiled.",
            createIfMissing: true,
          },
        ],
      }),
    });
    expect(archetypeSection.kind).toBe("ready");
    if (archetypeSection.kind === "ready") {
      expect(
        archetypeSection.afterText.endsWith(
          "## Advice\n\n- Keep tools oiled.\n",
        ),
      ).toBe(true);
    }

    const freeformNote =
      '---\nfamily: freeform\ntitle: "Loose"\nsummary: "Free."\ncreated: "2026-10-01"\ntags: [wiki]\n---\n\n## Alpha\n\nOne.\n';
    const freeformOutcome = planNoteEdit({
      notePath: "wiki/freeform/loose.md",
      noteBytes: noteEditUtf8(freeformNote),
      familyTableText: variantAndArchetypeFamilyTable,
      commandOwnedSections: [],
      changes: parseValidNoteEditChanges({
        sectionLineEdits: [
          {
            kind: "append",
            section: "Anything",
            line: "- Created at EOF.",
            createIfMissing: true,
          },
        ],
      }),
    });
    expect(freeformOutcome.kind).toBe("ready");
    if (freeformOutcome.kind === "ready") {
      expect(freeformOutcome.afterText).toBe(
        `${freeformNote}\n## Anything\n\n- Created at EOF.\n`,
      );
    }
  });

  test("guards real block markers and marked block interiors while allowing unsealed matches", () => {
    expect(
      parseNoteEditChanges({
        sectionLineEdits: [
          { kind: "append", section: "Overview", line: startMarker("k") },
        ],
      }).ok,
    ).toBe(false);
    expect(
      parseNoteEditChanges({
        sectionLineEdits: [
          { kind: "append", section: "Overview", line: endMarker("k") },
        ],
      }).ok,
    ).toBe(false);

    const blocked = planNoteEdit({
      notePath: "wiki/freeform/marked.md",
      noteBytes: noteEditUtf8(markedFreeformNote),
      familyTableText: variantAndArchetypeFamilyTable,
      commandOwnedSections: [],
      changes: parseValidNoteEditChanges({
        sectionLineEdits: [
          {
            kind: "replace",
            section: "Notes",
            matchLine: "- Only sealed line.",
            nextLine: "- Tampered.",
          },
        ],
      }),
    });
    expect(blocked.kind).toBe("refused");
    if (blocked.kind === "refused") {
      expect(blocked.reason).toBe("section-marked-block");
      expect(blocked.message).toContain("Repair:");
    }

    const unsealedEdited = planNoteEdit({
      notePath: "wiki/freeform/marked.md",
      noteBytes: noteEditUtf8(markedFreeformNote),
      familyTableText: variantAndArchetypeFamilyTable,
      commandOwnedSections: [],
      changes: parseValidNoteEditChanges({
        sectionLineEdits: [
          {
            kind: "replace",
            section: "Notes",
            matchLine: "- Shared line.",
            nextLine: "- Owner updated line.",
          },
        ],
      }),
    });
    expect(unsealedEdited.kind).toBe("ready");
    if (unsealedEdited.kind === "ready") {
      expect(unsealedEdited.afterText).toContain(
        `## Notes\n\n- Owner updated line.\n\n${startMarker("2026-12")}\n- Only sealed line.\n- Shared line.\n${endMarker("2026-12")}`,
      );
    }
  });

  test("rejects structural Markdown delimiters and accepts 4-space indented headings and closed comments", () => {
    const disallowedLines = [
      "# Top heading",
      "## Section heading",
      "   ### Three-space heading",
      "```",
      "```ts",
      "~~~",
      "---",
      "===",
      "   ---   ",
      "<!-- unclosed comment",
      "<!-- ok --> <!-- unclosed",
      "   ",
      "line1\nline2",
      "line1\rline2",
      "bad\u0000null",
      "bad\uD800surrogate",
    ];
    const mistakenlyAccepted: string[] = [];
    for (const line of disallowedLines) {
      const parsed = parseNoteEditChanges({
        sectionLineEdits: [{ kind: "append", section: "Overview", line }],
      });
      if (parsed.ok) mistakenlyAccepted.push(line);
    }
    expect(mistakenlyAccepted).toEqual([]);

    const allowedLines = [
      "    ## Four-space indented heading",
      "Review next week <!-- note -->",
      "<!-- note -->",
      "- Plain bullet item",
    ];
    for (const line of allowedLines) {
      const parsed = parseNoteEditChanges({
        sectionLineEdits: [{ kind: "append", section: "Overview", line }],
      });
      expect(parsed.ok).toBe(true);
    }
  });

  test("enforces command-owned, duplicate, open-fence, comment/fence hidden, and ambiguous refusals", () => {
    const commandOwned = planNoteEdit({
      notePath: "wiki/people/ada-mercer.md",
      noteBytes: noteEditUtf8(sectionPersonNote),
      familyTableText: variantAndArchetypeFamilyTable,
      commandOwnedSections: ["Relationship"],
      changes: parseValidNoteEditChanges({
        sectionLineEdits: [
          {
            kind: "append",
            section: "relationship",
            line: "- Should fail.",
            createIfMissing: true,
          },
        ],
      }),
    });
    expect(commandOwned.kind).toBe("refused");
    if (commandOwned.kind === "refused") {
      expect(commandOwned.reason).toBe("section-command-owned");
    }

    const dup = planNoteEdit({
      notePath: "wiki/people/ada-mercer.md",
      noteBytes: noteEditUtf8(
        `${sectionPersonNote}\n## Overview\n\n- Extra.\n`,
      ),
      familyTableText: variantAndArchetypeFamilyTable,
      commandOwnedSections: [],
      changes: parseValidNoteEditChanges({
        sectionLineEdits: [
          { kind: "append", section: "Overview", line: "- Line." },
        ],
      }),
    });
    expect(dup.kind).toBe("refused");
    if (dup.kind === "refused") expect(dup.reason).toBe("section-duplicate");

    const openFence = planNoteEdit({
      notePath: "wiki/people/ada-mercer.md",
      noteBytes: noteEditUtf8(`${sectionPersonNote}\n\`\`\`\nunclosed fence\n`),
      familyTableText: variantAndArchetypeFamilyTable,
      commandOwnedSections: [],
      changes: parseValidNoteEditChanges({
        sectionLineEdits: [
          { kind: "append", section: "Overview", line: "- Line." },
        ],
      }),
    });
    expect(openFence.kind).toBe("refused");
    if (openFence.kind === "refused") {
      expect(openFence.reason).toBe("section-open-fence");
    }

    const inFence = planNoteEdit({
      notePath: "wiki/freeform/hidden.md",
      noteBytes: noteEditUtf8(hiddenAndDuplicateLineNote),
      familyTableText: variantAndArchetypeFamilyTable,
      commandOwnedSections: [],
      changes: parseValidNoteEditChanges({
        sectionLineEdits: [
          { kind: "remove", section: "Notes", matchLine: "- Inside fence." },
        ],
      }),
    });
    expect(inFence.kind).toBe("refused");
    if (inFence.kind === "refused")
      expect(inFence.reason).toBe("line-not-found");

    const inComment = planNoteEdit({
      notePath: "wiki/freeform/hidden.md",
      noteBytes: noteEditUtf8(hiddenAndDuplicateLineNote),
      familyTableText: variantAndArchetypeFamilyTable,
      commandOwnedSections: [],
      changes: parseValidNoteEditChanges({
        sectionLineEdits: [
          { kind: "remove", section: "Notes", matchLine: "- Inside comment." },
        ],
      }),
    });
    expect(inComment.kind).toBe("refused");
    if (inComment.kind === "refused") {
      expect(inComment.reason).toBe("line-not-found");
    }

    const ambiguous = planNoteEdit({
      notePath: "wiki/freeform/hidden.md",
      noteBytes: noteEditUtf8(hiddenAndDuplicateLineNote),
      familyTableText: variantAndArchetypeFamilyTable,
      commandOwnedSections: [],
      changes: parseValidNoteEditChanges({
        sectionLineEdits: [
          { kind: "remove", section: "Notes", matchLine: "- Repeated." },
        ],
      }),
    });
    expect(ambiguous.kind).toBe("refused");
    if (ambiguous.kind === "refused") {
      expect(ambiguous.reason).toBe("line-ambiguous");
    }
  });

  test("preserves UTF-8 BOM, CRLF line endings, and missing EOF newline across edits", () => {
    const baseBytes = noteEditUtf8(bomCrlfNoEofNote);
    expect(baseBytes[0]).toBe(0xef);
    expect(baseBytes[1]).toBe(0xbb);
    expect(baseBytes[2]).toBe(0xbf);

    const outcome = planNoteEdit({
      notePath: "wiki/freeform/windows-note.md",
      noteBytes: baseBytes,
      familyTableText: variantAndArchetypeFamilyTable,
      commandOwnedSections: [],
      changes: parseValidNoteEditChanges({
        sectionLineEdits: [
          { kind: "append", section: "Notes", line: "- Appended line." },
          {
            kind: "append",
            section: "Extra",
            line: "- Created section line.",
            createIfMissing: true,
          },
        ],
      }),
    });
    expect(outcome.kind).toBe("ready");
    if (outcome.kind !== "ready") return;
    const expected = [
      "\uFEFF---",
      "family: freeform",
      'title: "Windows Note"',
      'summary: "BOM and CRLF."',
      'created: "2026-10-01"',
      "tags: [wiki]",
      "---",
      "",
      "## Notes",
      "",
      "- Existing line.",
      "- Appended line.",
      "",
      "## Extra",
      "",
      "- Created section line.",
    ].join("\r\n");
    expect(outcome.afterText).toBe(expected);
    expect(outcome.afterBytes[0]).toBe(0xef);
    expect(outcome.afterBytes[1]).toBe(0xbb);
    expect(outcome.afterBytes[2]).toBe(0xbf);
    expect(outcome.afterText.endsWith("\r\n")).toBe(false);
    expect<string>(outcome.afterFingerprint).toBe(
      noteEditSha256Hex(noteEditUtf8(expected)),
    );
  });
});

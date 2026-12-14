import { describe, expect, test } from "bun:test";
import { parseNoteEditChanges } from "agent-wiki-core/notes";
import { endMarker, startMarker } from "./support/block-marker-notes.ts";
import {
  allowedSectionEdits,
  bomCrlfNoEofNote,
  disallowedSectionHeadings,
  disallowedSectionLines,
  expectedBomCrlfResult,
  expectedSequentialSectionChanges,
  expectedSequentialSectionNote,
  hiddenAndDuplicateLineNote,
  markedBlockDeclaredHeadingNote,
  markedBlockHeadingNote,
  markedBlockPersonNote,
  markedFreeformNote,
  noteEditArchetypeTableText,
  noteEditSha256Hex,
  noteEditUtf8,
  planSectionEdit,
  removeBlankCollapseNote,
  sectionPersonNote,
  sequentialSectionEdits,
  unclosedHtmlCommentDeclaredNote,
  unclosedHtmlCommentFreeformNote,
  unpairedBeginAtEofNote,
  unpairedBeginHeadingNote,
  unpairedEndMarkerNote,
} from "./support/note-edit-fixtures.ts";

describe("S2: single-line section edits, guards, and byte fidelity", () => {
  test("applies header writes then sequential section edits (create, append, replace, remove)", () => {
    const outcome = planSectionEdit({
      notePath: "wiki/people/ada-mercer.md",
      noteText: sectionPersonNote,
      archetypeTableText: noteEditArchetypeTableText,
      commandOwnedSections: ["Relationship"],
      headerWrites: [{ name: "serves", value: "Community" }],
      sectionLineEdits: sequentialSectionEdits,
    });
    expect(outcome.kind).toBe("ready");
    if (outcome.kind !== "ready") return;
    expect(outcome.afterText).toBe(expectedSequentialSectionNote);
    expect<string>(outcome.afterFingerprint).toBe(
      noteEditSha256Hex(noteEditUtf8(expectedSequentialSectionNote)),
    );
    expect<readonly unknown[]>(outcome.sectionChanges).toEqual(
      expectedSequentialSectionChanges,
    );
  });

  test("appends after last non-blank owner line before ### subsection or marked block", () => {
    const beforeSub = planSectionEdit({
      notePath: "wiki/people/ada-mercer.md",
      noteText: sectionPersonNote,
      sectionLineEdits: [
        { kind: "append", section: "Overview", line: "- Second owner line." },
      ],
    });
    expect(beforeSub.kind).toBe("ready");
    if (beforeSub.kind === "ready") {
      expect(beforeSub.afterText).toContain(
        "- First owner line.\n- Second owner line.\n\n### Subsection",
      );
    }

    const beforeMarked = planSectionEdit({
      notePath: "wiki/people/ada-mercer.md",
      noteText: markedBlockPersonNote,
      sectionLineEdits: [
        { kind: "append", section: "Overview", line: "- Second owner line." },
      ],
    });
    expect(beforeMarked.kind).toBe("ready");
    if (beforeMarked.kind === "ready") {
      expect(beforeMarked.afterText).toContain(
        `- First owner line.\n- Second owner line.\n\n${startMarker("2026-12")}`,
      );
    }
  });

  test("enforces createIfMissing default false, composed variant/archetype headings, and freeform EOF", () => {
    const defaultFalse = planSectionEdit({
      notePath: "wiki/people/ada-mercer.md",
      noteText: sectionPersonNote,
      archetypeTableText: noteEditArchetypeTableText,
      sectionLineEdits: [
        { kind: "append", section: "Sessions", line: "- Missing flag." },
      ],
    });
    expect(defaultFalse.kind).toBe("refused");
    if (defaultFalse.kind === "refused") {
      expect(defaultFalse.reason).toBe("section-missing");
      expect(defaultFalse.message).toContain("Repair:");
    }

    const undeclared = planSectionEdit({
      notePath: "wiki/people/ada-mercer.md",
      noteText: sectionPersonNote,
      archetypeTableText: noteEditArchetypeTableText,
      sectionLineEdits: [
        {
          kind: "append",
          section: "Random",
          line: "- Not declared.",
          createIfMissing: true,
        },
      ],
    });
    expect(undeclared.kind).toBe("refused");
    if (undeclared.kind === "refused") {
      expect(undeclared.reason).toBe("section-undeclared");
      expect(undeclared.message).toContain("Repair:");
    }

    const archetypeSection = planSectionEdit({
      notePath: "wiki/people/ada-mercer.md",
      noteText: sectionPersonNote,
      archetypeTableText: noteEditArchetypeTableText,
      sectionLineEdits: [
        {
          kind: "append",
          section: "Advice",
          line: "- Keep tools oiled.",
          createIfMissing: true,
        },
      ],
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
    const freeformOutcome = planSectionEdit({
      notePath: "wiki/freeform/loose.md",
      noteText: freeformNote,
      sectionLineEdits: [
        {
          kind: "append",
          section: "Anything",
          line: "- Created at EOF.",
          createIfMissing: true,
        },
      ],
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

    const blocked = planSectionEdit({
      notePath: "wiki/freeform/marked.md",
      noteText: markedFreeformNote,
      sectionLineEdits: [
        {
          kind: "replace",
          section: "Notes",
          matchLine: "- Only sealed line.",
          nextLine: "- Tampered.",
        },
      ],
    });
    expect(blocked.kind).toBe("refused");
    if (blocked.kind === "refused") {
      expect(blocked.reason).toBe("section-marked-block");
      expect(blocked.message).toContain("Repair:");
    }

    const unsealedEdited = planSectionEdit({
      notePath: "wiki/freeform/marked.md",
      noteText: markedFreeformNote,
      sectionLineEdits: [
        {
          kind: "replace",
          section: "Notes",
          matchLine: "- Shared line.",
          nextLine: "- Owner updated line.",
        },
      ],
    });
    expect(unsealedEdited.kind).toBe("ready");
    if (unsealedEdited.kind === "ready") {
      expect(unsealedEdited.afterText).toContain(
        `## Notes\n\n- Owner updated line.\n\n${startMarker("2026-12")}\n- Only sealed line.\n- Shared line.\n${endMarker("2026-12")}`,
      );
    }
  });

  test("refuses editing a ## heading inside a marked block and never inserts a created section inside a marked block", () => {
    const sealedBytes = `${startMarker("K")}\n## Notes\n\n- gen\n${endMarker("K")}`;
    expect(markedBlockHeadingNote).toContain(sealedBytes);

    for (const createIfMissing of [false, true]) {
      const outcome = planSectionEdit({
        notePath: "wiki/freeform/marked-heading.md",
        noteText: markedBlockHeadingNote,
        sectionLineEdits: [
          { kind: "append", section: "Notes", line: "- new", createIfMissing },
        ],
      });
      expect(outcome.kind).toBe("refused");
      if (outcome.kind === "refused") {
        expect(outcome.reason).toBe("section-marked-block");
        expect(outcome.message).toContain("Repair:");
      }
    }

    const sealedDeclaredBytes = `${startMarker("K")}\n## Links\n\n- gen\n${endMarker("K")}`;
    const createdOutside = planSectionEdit({
      notePath: "wiki/people/ada-mercer.md",
      noteText: markedBlockDeclaredHeadingNote,
      sectionLineEdits: [
        {
          kind: "append",
          section: "Sessions",
          line: "- new",
          createIfMissing: true,
        },
      ],
    });
    expect(createdOutside.kind).toBe("ready");
    if (createdOutside.kind === "ready") {
      expect(createdOutside.afterText).toContain(sealedDeclaredBytes);
      expect(createdOutside.afterText).toContain(
        `${endMarker("K")}\n\n## Sessions\n\n- new\n`,
      );
    }
  });

  test("refuses createIfMissing at EOF when the note ends inside an unpaired BEGIN block marker", () => {
    const outcome = planSectionEdit({
      notePath: "wiki/freeform/unpaired-begin-eof.md",
      noteText: unpairedBeginAtEofNote,
      sectionLineEdits: [
        {
          kind: "append",
          section: "Notes",
          line: "- new",
          createIfMissing: true,
        },
      ],
    });
    expect(outcome.kind).toBe("refused");
    if (outcome.kind === "refused") {
      expect(outcome.reason).toBe("section-marked-block");
      expect(outcome.message).toContain('BEGIN block marker for "K"');
      expect(outcome.message).toContain(
        "Repair: restore or remove the unmatched BEGIN/END block marker",
      );
    }
  });

  test("refuses section edits on a ## heading inside an unpaired BEGIN block marker", () => {
    const edits = [
      {
        kind: "append",
        section: "Notes",
        line: "- new",
        createIfMissing: false,
      },
      { kind: "remove", section: "Notes", matchLine: "- gen" },
    ] as const;
    for (const edit of edits) {
      const outcome = planSectionEdit({
        notePath: "wiki/freeform/unpaired-begin-heading.md",
        noteText: unpairedBeginHeadingNote,
        sectionLineEdits: [edit],
      });
      expect(outcome.kind).toBe("refused");
      if (outcome.kind === "refused") {
        expect(outcome.reason).toBe("section-marked-block");
        expect(outcome.message).toContain('BEGIN block marker for "K"');
        expect(outcome.message).toContain(
          "Repair: restore or remove the unmatched BEGIN/END block marker",
        );
      }
    }
  });

  test("refuses section edits when the note contains an unpaired END block marker", () => {
    const outcome = planSectionEdit({
      notePath: "wiki/freeform/unpaired-end.md",
      noteText: unpairedEndMarkerNote,
      sectionLineEdits: [{ kind: "append", section: "Notes", line: "- new" }],
    });
    expect(outcome.kind).toBe("refused");
    if (outcome.kind === "refused") {
      expect(outcome.reason).toBe("section-marked-block");
      expect(outcome.message).toContain('END block marker for "K"');
      expect(outcome.message).toContain(
        "Repair: restore or remove the unmatched BEGIN/END block marker",
      );
    }
  });

  test("collapses adjacent blank lines when remove deletes a line surrounded by blank lines", () => {
    const outcome = planSectionEdit({
      notePath: "wiki/freeform/blank-collapse.md",
      noteText: removeBlankCollapseNote,
      sectionLineEdits: [
        { kind: "remove", section: "Notes", matchLine: "- a" },
      ],
    });
    expect(outcome.kind).toBe("ready");
    if (outcome.kind !== "ready") return;
    expect(outcome.afterText).not.toContain("\n\n\n");
    expect(outcome.afterText).toContain("## Notes\n\n## Log\n\n- b\n");
  });

  test("refuses createIfMissing at EOF when the body ends inside an unclosed HTML comment", () => {
    const freeformRefused = planSectionEdit({
      notePath: "wiki/freeform/open-comment.md",
      noteText: unclosedHtmlCommentFreeformNote,
      sectionLineEdits: [
        {
          kind: "append",
          section: "Extra",
          line: "- hidden",
          createIfMissing: true,
        },
      ],
    });
    expect(freeformRefused.kind).toBe("refused");
    if (freeformRefused.kind === "refused") {
      expect(freeformRefused.reason).toBe("section-open-fence");
      expect(freeformRefused.message).toContain("HTML comment");
      expect(freeformRefused.message).toContain("Repair:");
    }

    const declaredRefused = planSectionEdit({
      notePath: "wiki/people/ada-mercer.md",
      noteText: unclosedHtmlCommentDeclaredNote,
      sectionLineEdits: [
        {
          kind: "append",
          section: "Links",
          line: "- hidden",
          createIfMissing: true,
        },
      ],
    });
    expect(declaredRefused.kind).toBe("refused");
    if (declaredRefused.kind === "refused") {
      expect(declaredRefused.reason).toBe("section-open-fence");
      expect(declaredRefused.message).toContain("HTML comment");
      expect(declaredRefused.message).toContain("Repair:");
    }
  });

  test("rejects structural Markdown delimiters in lines and headings while accepting safe forms", () => {
    const mistakenlyAcceptedLines = disallowedSectionLines.filter(
      (line) =>
        parseNoteEditChanges({
          sectionLineEdits: [{ kind: "append", section: "Overview", line }],
        }).ok,
    );
    expect(mistakenlyAcceptedLines).toEqual([]);

    const mistakenlyAcceptedHeadings = disallowedSectionHeadings.filter(
      (section) =>
        parseNoteEditChanges({
          sectionLineEdits: [{ kind: "append", section, line: "- item" }],
        }).ok,
    );
    expect(mistakenlyAcceptedHeadings).toEqual([]);

    for (const entry of allowedSectionEdits) {
      expect(
        parseNoteEditChanges({
          sectionLineEdits: [{ kind: "append", ...entry }],
        }).ok,
      ).toBe(true);
    }
  });

  test("enforces command-owned, duplicate, open-fence, comment/fence hidden, and ambiguous refusals", () => {
    const commandOwned = planSectionEdit({
      notePath: "wiki/people/ada-mercer.md",
      noteText: sectionPersonNote,
      commandOwnedSections: ["Relationship"],
      sectionLineEdits: [
        {
          kind: "append",
          section: "relationship",
          line: "- Should fail.",
          createIfMissing: true,
        },
      ],
    });
    expect(commandOwned.kind).toBe("refused");
    if (commandOwned.kind === "refused") {
      expect(commandOwned.reason).toBe("section-command-owned");
    }

    const dup = planSectionEdit({
      notePath: "wiki/people/ada-mercer.md",
      noteText: `${sectionPersonNote}\n## Overview\n\n- Extra.\n`,
      sectionLineEdits: [
        { kind: "append", section: "Overview", line: "- Line." },
      ],
    });
    expect(dup.kind).toBe("refused");
    if (dup.kind === "refused") expect(dup.reason).toBe("section-duplicate");

    const openFence = planSectionEdit({
      notePath: "wiki/people/ada-mercer.md",
      noteText: `${sectionPersonNote}\n\`\`\`\nunclosed fence\n`,
      sectionLineEdits: [
        { kind: "append", section: "Overview", line: "- Line." },
      ],
    });
    expect(openFence.kind).toBe("refused");
    if (openFence.kind === "refused") {
      expect(openFence.reason).toBe("section-open-fence");
    }

    const hiddenCases = [
      { matchLine: "- Inside fence.", reason: "line-not-found" },
      { matchLine: "- Inside comment.", reason: "line-not-found" },
      { matchLine: "- Repeated.", reason: "line-ambiguous" },
    ] as const;
    for (const item of hiddenCases) {
      const outcome = planSectionEdit({
        notePath: "wiki/freeform/hidden.md",
        noteText: hiddenAndDuplicateLineNote,
        sectionLineEdits: [
          { kind: "remove", section: "Notes", matchLine: item.matchLine },
        ],
      });
      expect(outcome.kind).toBe("refused");
      if (outcome.kind === "refused") expect(outcome.reason).toBe(item.reason);
    }
  });

  test("preserves UTF-8 BOM, CRLF line endings, and missing EOF newline across edits", () => {
    const baseBytes = noteEditUtf8(bomCrlfNoEofNote);
    expect(baseBytes[0]).toBe(0xef);
    expect(baseBytes[1]).toBe(0xbb);
    expect(baseBytes[2]).toBe(0xbf);

    const outcome = planSectionEdit({
      notePath: "wiki/freeform/windows-note.md",
      noteText: bomCrlfNoEofNote,
      sectionLineEdits: [
        { kind: "append", section: "Notes", line: "- Appended line." },
        {
          kind: "append",
          section: "Extra",
          line: "- Created section line.",
          createIfMissing: true,
        },
      ],
    });
    expect(outcome.kind).toBe("ready");
    if (outcome.kind !== "ready") return;
    expect(outcome.afterText).toBe(expectedBomCrlfResult);
    expect(outcome.afterBytes[0]).toBe(0xef);
    expect(outcome.afterBytes[1]).toBe(0xbb);
    expect(outcome.afterBytes[2]).toBe(0xbf);
    expect(outcome.afterText.endsWith("\r\n")).toBe(false);
    expect<string>(outcome.afterFingerprint).toBe(
      noteEditSha256Hex(noteEditUtf8(expectedBomCrlfResult)),
    );
  });
});

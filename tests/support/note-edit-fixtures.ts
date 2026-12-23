import { createHash } from "node:crypto";
import {
  localDayOf,
  parseNoteEditChanges,
  planNoteEdit,
  type LocalDay,
  type NoteEditChanges,
  type NoteEditPlanOutcome,
  type SectionHeading,
} from "agent-wiki-core/notes";
import { endMarker, startMarker } from "./block-marker-notes.ts";

export function noteEditSha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function noteEditUtf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export function parseValidNoteEditChanges(raw: unknown): NoteEditChanges {
  const parsed = parseNoteEditChanges(raw);
  if (!parsed.ok) throw new Error(parsed.message);
  return parsed.changes;
}

const variantAndArchetypeFamilyTable = JSON.stringify({
  baseTag: "wiki",
  families: [
    {
      family: "person",
      folder: "wiki/people/",
      familyFields: [
        { name: "serves", valueType: "text", required: false, writer: "owner" },
        {
          name: "archetypes",
          valueType: "list",
          required: false,
          writer: "owner",
        },
      ],
      headings: [
        { name: "Overview", optional: false },
        { name: "Links", optional: true, afterVariants: true },
      ],
      variants: [
        {
          name: "mentor",
          headings: [{ name: "Sessions" }],
        },
      ],
    },
    {
      family: "freeform",
      folder: "wiki/freeform/",
      familyFields: [],
      headings: [],
    },
  ],
});

export const noteEditArchetypeTableText = JSON.stringify({
  formatVersion: 1,
  archetypes: {
    guide: {
      version: 1,
      about: "Trusted advisor.",
      privacyLevel: "normal",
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

export const sectionPersonNote = [
  "---",
  "family: person",
  'title: "Ada Mercer"',
  'summary: "Ada coordinates the tool shed."',
  'created: "2026-10-01"',
  "tags: [wiki]",
  "variant: mentor",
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
  "## Links",
  "",
  "- [[Shed]]",
  "",
].join("\n");

export const markedBlockPersonNote = [
  "---",
  "family: person",
  'title: "Ada Mercer"',
  'summary: "Ada coordinates the tool shed."',
  'created: "2026-10-01"',
  "tags: [wiki]",
  "variant: mentor",
  "---",
  "",
  "## Overview",
  "",
  "- First owner line.",
  "",
  startMarker("2026-12"),
  "- Sealed line.",
  endMarker("2026-12"),
  "",
  "## Links",
  "",
  "- [[Shed]]",
  "",
].join("\n");

export const markedFreeformNote = [
  "---",
  "family: freeform",
  'title: "Marked"',
  'summary: "Has marked block."',
  'created: "2026-10-01"',
  "tags: [wiki]",
  "---",
  "",
  "## Notes",
  "",
  "- Shared line.",
  "",
  startMarker("2026-12"),
  "- Only sealed line.",
  "- Shared line.",
  endMarker("2026-12"),
  "",
].join("\n");

export const hiddenAndDuplicateLineNote = [
  "---",
  "family: freeform",
  'title: "Hidden"',
  'summary: "Tests hidden lines."',
  'created: "2026-10-01"',
  "tags: [wiki]",
  "---",
  "",
  "<!--",
  "## Notes",
  "-->",
  "",
  "## Notes",
  "",
  "- Repeated.",
  "- Repeated.",
  "```",
  "- Inside fence.",
  "```",
  "<!--",
  "- Inside comment.",
  "-->",
  "",
].join("\n");

export const bomCrlfNoEofNote = [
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
].join("\r\n");

export const defaultNoteEditDay: LocalDay = localDayOf(
  "2026-12-14T12:00:00.000Z",
  "UTC",
);

export function planSectionEdit(input: {
  readonly notePath: string;
  readonly noteText: string;
  readonly sectionLineEdits: readonly Record<string, unknown>[];
  readonly headerWrites?: readonly Record<string, unknown>[];
  readonly archetypeTableText?: string;
  readonly commandOwnedSections?: readonly SectionHeading[];
}): NoteEditPlanOutcome {
  return planNoteEdit({
    notePath: input.notePath,
    noteBytes: noteEditUtf8(input.noteText),
    familyTableText: variantAndArchetypeFamilyTable,
    ...(input.archetypeTableText === undefined
      ? {}
      : { archetypeTableText: input.archetypeTableText }),
    commandOwnedSections: input.commandOwnedSections ?? [],
    changes: parseValidNoteEditChanges({
      ...(input.headerWrites === undefined
        ? {}
        : { headerWrites: input.headerWrites }),
      sectionLineEdits: input.sectionLineEdits,
    }),
    day: defaultNoteEditDay,
  });
}

export const markedBlockHeadingNote = [
  "---",
  "family: freeform",
  'title: "Marked Heading"',
  'summary: "Heading inside marked block."',
  'created: "2026-10-01"',
  "tags: [wiki]",
  "---",
  "",
  "## Outcome",
  "",
  startMarker("K"),
  "## Notes",
  "",
  "- gen",
  endMarker("K"),
  "",
].join("\n");

export const markedBlockDeclaredHeadingNote = [
  "---",
  "family: person",
  'title: "Ada Mercer"',
  'summary: "Ada coordinates the tool shed."',
  'created: "2026-10-01"',
  "tags: [wiki]",
  "variant: mentor",
  "---",
  "",
  "## Overview",
  "",
  "- First owner line.",
  "",
  startMarker("K"),
  "## Links",
  "",
  "- gen",
  endMarker("K"),
  "",
].join("\n");

export const removeBlankCollapseNote = [
  "---",
  "family: freeform",
  'title: "Blank Collapse"',
  'summary: "Single line between blanks."',
  'created: "2026-10-01"',
  "tags: [wiki]",
  "---",
  "",
  "## Notes",
  "",
  "- a",
  "",
  "## Log",
  "",
  "- b",
  "",
].join("\n");

export const unclosedHtmlCommentFreeformNote = [
  "---",
  "family: freeform",
  'title: "Open Comment"',
  'summary: "Ends in HTML comment."',
  'created: "2026-10-01"',
  "tags: [wiki]",
  "---",
  "",
  "## Notes",
  "",
  "- Existing.",
  "<!-- unclosed comment at eof",
  "",
].join("\n");

export const unclosedHtmlCommentDeclaredNote = [
  "---",
  "family: person",
  'title: "Ada Mercer"',
  'summary: "Ada coordinates the tool shed."',
  'created: "2026-10-01"',
  "tags: [wiki]",
  "variant: mentor",
  "---",
  "",
  "## Overview",
  "",
  "- First owner line.",
  "<!-- unclosed comment at eof",
  "",
].join("\n");

export const expectedSequentialSectionNote = [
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

export const expectedBomCrlfResult = [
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

export const disallowedSectionLines = [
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
] as const;

export const disallowedSectionHeadings = [
  "Notes <!--",
  "Notes <!-- ok --> <!-- bad",
  startMarker("K"),
  endMarker("K"),
] as const;

export const allowedSectionEdits = [
  { section: "Overview", line: "    ## Four-space indented heading" },
  { section: "Overview", line: "Review next week <!-- note -->" },
  { section: "Overview", line: "<!-- note -->" },
  { section: "Notes <!-- ok -->", line: "- Plain bullet item" },
] as const;

export const sequentialSectionEdits = [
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
] as const;

export const expectedSequentialSectionChanges = [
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
] as const;

export const unpairedBeginAtEofNote = [
  "---",
  "family: freeform",
  'title: "Unpaired Begin EOF"',
  'summary: "Ends with unpaired begin marker."',
  'created: "2026-10-01"',
  "tags: [wiki]",
  "---",
  "",
  "## Outcome",
  "",
  startMarker("K"),
  "",
].join("\n");

export const unpairedBeginHeadingNote = [
  "---",
  "family: freeform",
  'title: "Unpaired Begin Heading"',
  'summary: "Heading inside unpaired begin marker."',
  'created: "2026-10-01"',
  "tags: [wiki]",
  "---",
  "",
  startMarker("K"),
  "## Notes",
  "",
  "- gen",
  "",
].join("\n");

export const unpairedEndMarkerNote = [
  "---",
  "family: freeform",
  'title: "Unpaired End Marker"',
  'summary: "Contains unpaired end marker."',
  'created: "2026-10-01"',
  "tags: [wiki]",
  "---",
  "",
  "## Notes",
  "",
  "- Existing.",
  "",
  endMarker("K"),
  "",
].join("\n");

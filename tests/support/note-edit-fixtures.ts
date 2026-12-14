import { createHash } from "node:crypto";
import {
  parseNoteEditChanges,
  type NoteEditChanges,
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

export const variantAndArchetypeFamilyTable = JSON.stringify({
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

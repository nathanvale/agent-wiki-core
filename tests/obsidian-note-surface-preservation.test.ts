import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import type {
  BlockReplacement,
  NoteRead,
  SectionEditEntry,
} from "agent-wiki-core/notes";
import { parseSectionMarkdownBlocks } from "../src/note-surface/rules.ts";
import { endMarker, startMarker } from "./support/block-marker-notes.ts";
import { ingestionWiki } from "./support/ingestion-wiki.ts";
import { runNoteCheck } from "./support/note-check.ts";
import {
  noteWithRawBody,
  publishEdit,
} from "./support/obsidian-note-surface.ts";

const noteRelativePath = "wiki/people/ada-example.md";

function marked(
  key: string,
  ...interior: readonly string[]
): readonly string[] {
  return [startMarker(key), ...interior, endMarker(key)];
}

function replaceOrAppend(
  base: NoteRead,
  putBlock: BlockReplacement,
): readonly SectionEditEntry[] {
  const replacesExisting = base.blocks.some(
    (block) => block.key === putBlock.key,
  );
  if (replacesExisting) {
    return base.blocks.map((block) =>
      block.key === putBlock.key
        ? ({ kind: "put", block: putBlock } as const)
        : ({ kind: "keep", block } as const),
    );
  }
  return [
    ...base.blocks.map((block) => ({ kind: "keep", block }) as const),
    { kind: "put", block: putBlock } as const,
  ];
}

describe("P1-A: section and block parsing preserves untouched bytes outside changed blocks", () => {
  const cases: readonly {
    readonly name: string;
    readonly initialBody: string;
    readonly expectedInitialKeys: readonly string[];
    readonly buildEdit: (base: NoteRead) => readonly SectionEditEntry[];
    readonly expectedFinalBody: string;
    readonly expectNoteCheckClean: boolean;
    readonly expectedOutcome?: "written" | "unchanged";
  }[] = [
    {
      name: "unmarked owner text with a heading, a fence holding a subheading and a callout, and text after the fence stays byte for byte",
      initialBody: [
        "## Fixture blocks",
        "",
        "### Hand-kept note",
        "",
        "```markdown",
        "#### Subheading inside fence",
        "### Inside fence",
        "> [!info] Callout inside fence",
        "```",
        "",
        "Text after the fence.",
      ].join("\n"),
      expectedInitialKeys: [],
      buildEdit: (base) =>
        replaceOrAppend(base, {
          key: "Standing facts",
          plain: "### Standing facts\n- Prefers tea.",
          appearance: { kind: "command", writtenOn: "2026-12-01" },
        }),
      expectedFinalBody: [
        "## Fixture blocks",
        "",
        "### Hand-kept note",
        "",
        "```markdown",
        "#### Subheading inside fence",
        "### Inside fence",
        "> [!info] Callout inside fence",
        "```",
        "",
        "Text after the fence.",
        "",
        ...marked(
          "Standing facts",
          "> [!info] Standing facts · written 1 Dec 2026",
          ">",
          "> - Prefers tea.",
        ),
      ].join("\n"),
      expectNoteCheckClean: true,
    },
    {
      name: "loose paragraphs before, between and after callouts",
      initialBody: [
        "## Fixture blocks",
        "",
        "Loose paragraph before callouts.",
        "",
        ...marked(
          "First",
          "> [!info] First · written 30 Nov 2026",
          ">",
          "> - First body.",
        ),
        "",
        "Loose paragraph between callouts.",
        "",
        ...marked(
          "Second",
          "> [!info] Second · written 30 Nov 2026",
          ">",
          "> - Second body.",
        ),
        "",
        "Loose paragraph after callouts.",
      ].join("\n"),
      expectedInitialKeys: ["First", "Second"],
      buildEdit: (base) =>
        replaceOrAppend(base, {
          key: "Second",
          plain: "### Second\n- Updated second body.",
          appearance: { kind: "command", writtenOn: "2026-12-01" },
        }),
      expectedFinalBody: [
        "## Fixture blocks",
        "",
        "Loose paragraph before callouts.",
        "",
        ...marked(
          "First",
          "> [!info] First · written 30 Nov 2026",
          ">",
          "> - First body.",
        ),
        "",
        "Loose paragraph between callouts.",
        "",
        ...marked(
          "Second",
          "> [!info] Second · written 1 Dec 2026",
          ">",
          "> - Updated second body.",
        ),
        "",
        "Loose paragraph after callouts.",
      ].join("\n"),
      expectNoteCheckClean: true,
    },
    {
      name: "two sections with the same heading separated by another section",
      initialBody: [
        "## Fixture blocks",
        "",
        ...marked(
          "First",
          "> [!info] First · written 30 Nov 2026",
          ">",
          "> - First body.",
        ),
        "",
        "## My notes",
        "",
        "Personal note between repeated sections.",
        "",
        "## Fixture blocks",
        "",
        "### Hand-kept second",
        "",
        "Kept in the second section.",
      ].join("\n"),
      expectedInitialKeys: ["First"],
      buildEdit: (base) =>
        replaceOrAppend(base, {
          key: "First",
          plain: "### First\n- Updated first body.",
          appearance: { kind: "command", writtenOn: "2026-12-01" },
        }),
      expectedFinalBody: [
        "## Fixture blocks",
        "",
        ...marked(
          "First",
          "> [!info] First · written 1 Dec 2026",
          ">",
          "> - Updated first body.",
        ),
        "",
        "## My notes",
        "",
        "Personal note between repeated sections.",
        "",
        "## Fixture blocks",
        "",
        "### Hand-kept second",
        "",
        "Kept in the second section.",
      ].join("\n"),
      expectNoteCheckClean: false,
    },
    {
      name: "person-added anchor line after a callout stays untouched on put",
      initialBody: [
        "## Fixture blocks",
        "",
        ...marked(
          "Standing facts",
          "> [!info] Standing facts · written 30 Nov 2026",
          ">",
          "> - First fact.",
        ),
        "",
        "^my-anchor",
      ].join("\n"),
      expectedInitialKeys: ["Standing facts"],
      buildEdit: (base) =>
        replaceOrAppend(base, {
          key: "Standing facts",
          plain: "### Standing facts\n- Updated fact.",
          appearance: { kind: "command", writtenOn: "2026-12-01" },
        }),
      expectedFinalBody: [
        "## Fixture blocks",
        "",
        ...marked(
          "Standing facts",
          "> [!info] Standing facts · written 1 Dec 2026",
          ">",
          "> - Updated fact.",
        ),
        "",
        "^my-anchor",
      ].join("\n"),
      expectNoteCheckClean: true,
    },
    {
      name: "reorder edit never moves an existing block and leaves the note unchanged",
      initialBody: [
        "## Fixture blocks",
        "",
        "Loose paragraph before callouts.",
        "",
        ...marked(
          "First",
          "> [!info] First · written 30 Nov 2026",
          ">",
          "> - First body.",
        ),
        "",
        "Loose paragraph between callouts.",
        "",
        ...marked(
          "Second",
          "> [!info] Second · written 30 Nov 2026",
          ">",
          "> - Second body.",
        ),
        "",
        "Loose paragraph after callouts.",
      ].join("\n"),
      expectedInitialKeys: ["First", "Second"],
      buildEdit: (base) =>
        [...base.blocks].reverse().map((block) => ({ kind: "keep", block })),
      expectedFinalBody: [
        "## Fixture blocks",
        "",
        "Loose paragraph before callouts.",
        "",
        ...marked(
          "First",
          "> [!info] First · written 30 Nov 2026",
          ">",
          "> - First body.",
        ),
        "",
        "Loose paragraph between callouts.",
        "",
        ...marked(
          "Second",
          "> [!info] Second · written 30 Nov 2026",
          ">",
          "> - Second body.",
        ),
        "",
        "Loose paragraph after callouts.",
      ].join("\n"),
      expectedOutcome: "unchanged",
      expectNoteCheckClean: true,
    },
    {
      name: "removing the only block at the end of the file leaves no trailing blank line",
      initialBody: [
        "## Fixture blocks",
        "",
        ...marked(
          "First",
          "> [!info] First · written 30 Nov 2026",
          ">",
          "> - First body.",
        ),
      ].join("\n"),
      expectedInitialKeys: ["First"],
      buildEdit: () => [],
      expectedFinalBody: "## Fixture blocks",
      expectNoteCheckClean: true,
    },
    {
      name: "removing the last block at the end of the file leaves no trailing blank line",
      initialBody: [
        "## Fixture blocks",
        "",
        ...marked(
          "First",
          "> [!info] First · written 30 Nov 2026",
          ">",
          "> - First body.",
        ),
        "",
        ...marked(
          "Second",
          "> [!info] Second · written 30 Nov 2026",
          ">",
          "> - Second body.",
        ),
      ].join("\n"),
      expectedInitialKeys: ["First", "Second"],
      buildEdit: (base) => {
        const first = base.blocks[0];
        return first === undefined ? [] : [{ kind: "keep", block: first }];
      },
      expectedFinalBody: [
        "## Fixture blocks",
        "",
        ...marked(
          "First",
          "> [!info] First · written 30 Nov 2026",
          ">",
          "> - First body.",
        ),
      ].join("\n"),
      expectNoteCheckClean: true,
    },
  ];

  for (const item of cases) {
    test(item.name, async () => {
      const initialNote = noteWithRawBody(item.initialBody);
      const wiki = ingestionWiki({
        notes: { [noteRelativePath]: initialNote },
      });
      const noteFullPath = join(wiki, noteRelativePath);
      const surface = obsidianNoteSurface({
        wikiRoot: wiki,
        families: ["person"],
      });

      const readBefore = await surface.read(
        "person_ada_example",
        "Fixture blocks",
      );
      expect(readBefore.kind).toBe("read");
      if (readBefore.kind !== "read") return;

      expect(readBefore.note.blocks.map((block) => block.key)).toEqual([
        ...item.expectedInitialKeys,
      ]);

      const { published } = await publishEdit(
        surface,
        readBefore.note,
        item.buildEdit(readBefore.note),
        `p1a-${item.name.slice(0, 12)}`,
      );
      expect(published.kind).toBe(item.expectedOutcome ?? "written");

      const actualBytes = readFileSync(noteFullPath, "utf8");
      const expectedNote = noteWithRawBody(item.expectedFinalBody);
      expect(actualBytes).toBe(expectedNote);

      if (item.expectNoteCheckClean) {
        const noteRun = runNoteCheck(["--wiki", wiki]);
        expect(noteRun.exitCode, noteRun.envelope.message).toBe(0);
        expect(noteRun.envelope.result.data).toMatchObject({
          findingCount: 0,
          findings: [],
        });
      }
    });
  }

  test("unmarked ### text with a fenced #### heading is a block to the shared parser and owner text to the Obsidian adapter", async () => {
    const sectionMarkdown = [
      "### Hand-kept note",
      "",
      "```markdown",
      "#### Subheading inside fence",
      "### Heading inside fence",
      "```",
      "",
      "Text after the fence.",
    ].join("\n");
    const expectedPlain = [
      "### Hand-kept note",
      "```markdown",
      "#### Subheading inside fence",
      "### Heading inside fence",
      "```",
      "",
      "Text after the fence.",
    ].join("\n");
    const wiki = ingestionWiki({
      notes: {
        [noteRelativePath]: noteWithRawBody(
          `## Fixture blocks\n\n${sectionMarkdown}`,
        ),
      },
    });
    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });
    const readResult = await surface.read(
      "person_ada_example",
      "Fixture blocks",
    );
    expect(readResult.kind).toBe("read");
    if (readResult.kind !== "read") return;

    const sharedBlocks = parseSectionMarkdownBlocks(sectionMarkdown);
    expect(sharedBlocks.map((block) => block.key)).toEqual(["Hand-kept note"]);
    expect(sharedBlocks[0]?.plain).toBe(expectedPlain);
    expect(readResult.note.blocks).toEqual([]);
    expect(readResult.note.findings).toEqual([]);
  });
});

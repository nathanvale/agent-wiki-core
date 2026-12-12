import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import { createObsidianNoteSurface } from "../src/note-surface/obsidian.ts";
import { readFileBytesOptional } from "../src/note-surface/obsidian-file.ts";
import { parseSectionMarkdownBlocks } from "../src/note-surface/rules.ts";
import { markdownSectionSpans } from "../src/shared/rules.ts";
import { endMarker, startMarker } from "./support/block-marker-notes.ts";
import { ingestionWiki } from "./support/ingestion-wiki.ts";
import {
  noteWithRawBody,
  publishEdit,
} from "./support/obsidian-note-surface.ts";
import { afterTempFileWrite } from "./support/obsidian-write-faults.ts";

const noteRelativePath = "wiki/people/ada-example.md";

function marked(
  key: string,
  ...interior: readonly string[]
): readonly string[] {
  return [startMarker(key), ...interior, endMarker(key)];
}

describe("P1: CommonMark fence closing preserves longer fences across parsing and edits", () => {
  test("parseSectionMarkdownBlocks keeps a four-backtick fence open past inner three-backtick lines and headings", () => {
    const markdown = [
      "### Hand-kept block",
      "",
      "````markdown",
      "```js",
      "### Heading inside inner fence",
      "```",
      "### Heading after inner fence",
      "````",
      "",
      "After four-backtick fence.",
    ].join("\n");

    const blocks = parseSectionMarkdownBlocks(markdown);
    expect(blocks.map((block) => block.key)).toEqual(["Hand-kept block"]);
    expect(blocks[0]?.plain).toBe(
      [
        "### Hand-kept block",
        "````markdown",
        "```js",
        "### Heading inside inner fence",
        "```",
        "### Heading after inner fence",
        "````",
        "",
        "After four-backtick fence.",
      ].join("\n"),
    );
  });

  test("markdownSectionSpans keeps a four-backtick fence open past inner fences and level-2 headings, and closes with up to three leading spaces and trailing spaces", () => {
    const lines = [
      "## Fixture blocks",
      "",
      "````markdown",
      "```js",
      "## Not a section after info fence",
      "```",
      "````js",
      "    ````",
      "   ````   ",
      "",
      "## My notes",
      "",
      "Real section.",
    ];

    const spans = markdownSectionSpans(lines, 0, 2);
    expect(spans.map((span) => span.name)).toEqual([
      "Fixture blocks",
      "My notes",
    ]);
  });

  test("Obsidian put next to owner text with a four-backtick fence keeps every byte of the owner text", async () => {
    const handKeptBlock = [
      "### Hand-kept note",
      "",
      "````markdown",
      "```js",
      "### Heading",
      "```",
      "````",
      "",
      "Trailing note line.",
    ].join("\n");
    const initialBody = ["## Fixture blocks", "", handKeptBlock].join("\n");
    const wiki = ingestionWiki({
      notes: { [noteRelativePath]: noteWithRawBody(initialBody) },
    });
    const noteFullPath = join(wiki, noteRelativePath);
    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });

    const base = await surface.read("person_ada_example", "Fixture blocks");
    expect(base.kind).toBe("read");
    if (base.kind !== "read") return;

    expect(base.note.blocks).toEqual([]);

    const { published } = await publishEdit(
      surface,
      base.note,
      [
        ...base.note.blocks.map((block) => ({ kind: "keep", block }) as const),
        {
          kind: "put",
          block: {
            key: "Standing facts",
            plain: "### Standing facts\n- Prefers tea.",
            appearance: { kind: "command", writtenOn: "2026-12-01" },
          },
        },
      ],
      "fence-four-backticks",
    );
    expect(published.kind).toBe("written");

    const expectedBody = [
      "## Fixture blocks",
      "",
      handKeptBlock,
      "",
      ...marked(
        "Standing facts",
        "> [!info] Standing facts · written 1 Dec 2026",
        ">",
        "> - Prefers tea.",
      ),
    ].join("\n");
    expect(readFileSync(noteFullPath, "utf8")).toBe(
      noteWithRawBody(expectedBody),
    );
  });
});

describe("P1: append after a kept block keeps a person's block ID line attached to the kept block", () => {
  test("keep Standing facts then put a new block inserts after ^my-anchor at end of section", async () => {
    const initialBody = [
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
    ].join("\n");
    const wiki = ingestionWiki({
      notes: { [noteRelativePath]: noteWithRawBody(initialBody) },
    });
    const noteFullPath = join(wiki, noteRelativePath);
    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });

    const base = await surface.read("person_ada_example", "Fixture blocks");
    expect(base.kind).toBe("read");
    if (base.kind !== "read") return;

    const { published } = await publishEdit(
      surface,
      base.note,
      [
        ...base.note.blocks.map((block) => ({ kind: "keep", block }) as const),
        {
          kind: "put",
          block: {
            key: "Follow-ups",
            plain: "### Follow-ups\n- Send book title.",
            appearance: { kind: "command", writtenOn: "2026-12-01" },
          },
        },
      ],
      "append-after-anchor-eof",
    );
    expect(published.kind).toBe("written");

    const expectedBody = [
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
      "",
      ...marked(
        "Follow-ups",
        "> [!info] Follow-ups · written 1 Dec 2026",
        ">",
        "> - Send book title.",
      ),
    ].join("\n");
    expect(readFileSync(noteFullPath, "utf8")).toBe(
      noteWithRawBody(expectedBody),
    );
  });

  test("keep Standing facts then put a new block inserts after ^my-anchor before a following section", async () => {
    const initialBody = [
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
      "",
      "## My notes",
      "",
      "Personal note.",
    ].join("\n");
    const wiki = ingestionWiki({
      notes: { [noteRelativePath]: noteWithRawBody(initialBody) },
    });
    const noteFullPath = join(wiki, noteRelativePath);
    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });

    const base = await surface.read("person_ada_example", "Fixture blocks");
    expect(base.kind).toBe("read");
    if (base.kind !== "read") return;

    const { published } = await publishEdit(
      surface,
      base.note,
      [
        ...base.note.blocks.map((block) => ({ kind: "keep", block }) as const),
        {
          kind: "put",
          block: {
            key: "Follow-ups",
            plain: "### Follow-ups\n- Send book title.",
            appearance: { kind: "command", writtenOn: "2026-12-01" },
          },
        },
      ],
      "append-after-anchor-section",
    );
    expect(published.kind).toBe("written");

    const expectedBody = [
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
      "",
      ...marked(
        "Follow-ups",
        "> [!info] Follow-ups · written 1 Dec 2026",
        ">",
        "> - Send book title.",
      ),
      "",
      "## My notes",
      "",
      "Personal note.",
    ].join("\n");
    expect(readFileSync(noteFullPath, "utf8")).toBe(
      noteWithRawBody(expectedBody),
    );
  });
});

describe("spec Z check 10 (block markers check 8): an invalid header write leaves the file byte for byte unchanged", () => {
  test("a summary that breaks the person first-word rule is refused as invalid-edit naming the field, and the note is unchanged", async () => {
    const initialNote = noteWithRawBody("## Fixture blocks");
    const wiki = ingestionWiki({
      notes: { [noteRelativePath]: initialNote },
    });
    const noteFullPath = join(wiki, noteRelativePath);
    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });

    const base = await surface.read("person_ada_example", "Fixture blocks");
    expect(base.kind).toBe("read");
    if (base.kind !== "read") return;

    const prepared = surface.prepare({
      base: base.note,
      edit: [],
      headerFields: [{ name: "summary", value: "Updated summary." }],
      privacy: "normal",
      intentKey: "header-write-refused",
      commandIdentity: "fixture-wiki.fixture-block.put",
    });
    expect(prepared.kind).toBe("refused");
    if (prepared.kind === "refused") {
      expect(prepared.fault.kind).toBe("invalid-edit");
      expect(prepared.fault.repair).toContain('Header field "summary"');
      expect(prepared.fault.repair).toContain("summary-first-word");
    }
    expect(readFileSync(noteFullPath, "utf8")).toBe(initialNote);
  });
});

describe("P1: atomic write preserves target note permissions and uses 0600 for temp files", () => {
  for (const mode of [0o600, 0o644] as const) {
    test(`publish preserves 0${mode.toString(8)} mode and creates temp file as 0600`, async () => {
      const initialNote = noteWithRawBody("## Fixture blocks");
      const wiki = ingestionWiki({
        notes: { [noteRelativePath]: initialNote },
      });
      const noteFullPath = join(wiki, noteRelativePath);
      const peopleDir = join(wiki, "wiki/people");
      chmodSync(noteFullPath, mode);

      const observedTempModes: number[] = [];
      const surface = createObsidianNoteSurface(
        { wikiRoot: wiki, families: ["person"] },
        {
          fileSeam: afterTempFileWrite(() => {
            const tempName = readdirSync(peopleDir).find((name) =>
              name.endsWith(".tmp"),
            );
            if (tempName !== undefined) {
              observedTempModes.push(
                statSync(join(peopleDir, tempName)).mode & 0o777,
              );
            }
          }),
        },
      );

      const base = await surface.read("person_ada_example", "Fixture blocks");
      expect(base.kind).toBe("read");
      if (base.kind !== "read") return;

      const { published } = await publishEdit(
        surface,
        base.note,
        [
          {
            kind: "put",
            block: {
              key: "Standing facts",
              plain: "### Standing facts\n- Mode check.",
              appearance: { kind: "command", writtenOn: "2026-12-01" },
            },
          },
        ],
        `preserve-mode-${mode.toString(8)}`,
      );
      expect(published.kind).toBe("written");
      expect(observedTempModes).toEqual([0o600]);
      expect(statSync(noteFullPath).mode & 0o777).toBe(mode);
    });
  }
});

describe("P2: readFileBytesOptional distinguishes ENOENT from other read errors", () => {
  test("returns missing only for ENOENT and error with detail for unreadable files", () => {
    const wiki = ingestionWiki({
      notes: { [noteRelativePath]: noteWithRawBody("## Fixture blocks") },
    });
    const noteFullPath = join(wiki, noteRelativePath);

    expect(
      readFileBytesOptional(wiki, "wiki/people/does-not-exist.md"),
    ).toEqual({ kind: "missing" });

    chmodSync(noteFullPath, 0o000);
    try {
      const result = readFileBytesOptional(wiki, noteRelativePath);
      expect(result.kind).toBe("error");
      if (result.kind === "error") {
        expect(result.detail.length).toBeGreaterThan(0);
      }
    } finally {
      chmodSync(noteFullPath, 0o644);
    }
  });

  test("preflight refuses an unreadable note as unavailable and a deleted note as missing-record", async () => {
    const wiki = ingestionWiki({
      notes: { [noteRelativePath]: noteWithRawBody("## Fixture blocks") },
    });
    const noteFullPath = join(wiki, noteRelativePath);
    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });

    const base = await surface.read("person_ada_example", "Fixture blocks");
    expect(base.kind).toBe("read");
    if (base.kind !== "read") return;

    const prepared = surface.prepare({
      base: base.note,
      edit: [
        {
          kind: "put",
          block: {
            key: "Standing facts",
            plain: "### Standing facts\n- Preflight check.",
            appearance: { kind: "command", writtenOn: "2026-12-01" },
          },
        },
      ],
      headerFields: [],
      privacy: "normal",
      intentKey: "preflight-read-error",
      commandIdentity: "fixture-wiki.fixture-block.put",
    });
    expect(prepared.kind).toBe("ok");
    if (prepared.kind !== "ok") return;

    chmodSync(noteFullPath, 0o000);
    try {
      const unreadablePreflight = await surface.preflight(prepared.prepared);
      expect(unreadablePreflight.kind).toBe("refused");
      if (unreadablePreflight.kind === "refused") {
        expect(unreadablePreflight.fault.kind).toBe("unavailable");
        expect(unreadablePreflight.fault.repair.length).toBeGreaterThan(0);
      }
    } finally {
      chmodSync(noteFullPath, 0o644);
    }

    rmSync(noteFullPath);
    const missingPreflight = await surface.preflight(prepared.prepared);
    expect(missingPreflight.kind).toBe("refused");
    if (missingPreflight.kind === "refused") {
      expect(missingPreflight.fault.kind).toBe("missing-record");
    }
  });
});

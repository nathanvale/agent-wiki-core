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
import { ingestionWiki } from "./support/ingestion-wiki.ts";
import {
  noteWithRawBody,
  publishEdit,
} from "./support/obsidian-note-surface.ts";

const noteRelativePath = "wiki/people/ada-example.md";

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

  test("Obsidian put next to a hand-kept block with a four-backtick fence keeps every byte of the hand-kept block", async () => {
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

    expect(base.note.blocks.map((block) => block.key)).toEqual([
      "Hand-kept note",
    ]);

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
      "> [!info] Standing facts · written 1 Dec 2026",
      ">",
      "> - Prefers tea.",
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
      "> [!info] Standing facts · written 30 Nov 2026",
      ">",
      "> - First fact.",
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
      "> [!info] Standing facts · written 30 Nov 2026",
      ">",
      "> - First fact.",
      "",
      "^my-anchor",
      "",
      "> [!info] Follow-ups · written 1 Dec 2026",
      ">",
      "> - Send book title.",
    ].join("\n");
    expect(readFileSync(noteFullPath, "utf8")).toBe(
      noteWithRawBody(expectedBody),
    );
  });

  test("keep Standing facts then put a new block inserts after ^my-anchor before a following section", async () => {
    const initialBody = [
      "## Fixture blocks",
      "",
      "> [!info] Standing facts · written 30 Nov 2026",
      ">",
      "> - First fact.",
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
      "> [!info] Standing facts · written 30 Nov 2026",
      ">",
      "> - First fact.",
      "",
      "^my-anchor",
      "",
      "> [!info] Follow-ups · written 1 Dec 2026",
      ">",
      "> - Send book title.",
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

describe("headerFields writes through prepare and publish on obsidianNoteSurface", () => {
  test("prepare accepts valid headerFields and publish writes only the named key while preserving the rest of the note", async () => {
    const initialNote = noteWithRawBody("## Fixture blocks").replace(
      "summary: Example person note.",
      "summary: Ada is an example person note.",
    );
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
      headerFields: [{ name: "summary", value: "Ada: updated summary." }],
      privacy: "normal",
      intentKey: "header-write-accepted",
      commandIdentity: "fixture-wiki.fixture-block.put",
    });
    expect(prepared.kind).toBe("ok");
    if (prepared.kind !== "ok") return;
    expect(prepared.prepared.changed).toBe(true);

    const published = await surface.publish(prepared.prepared, {
      operationId: "op-header-write-accepted",
      commandIdentity: "fixture-wiki.fixture-block.put",
      signal: new AbortController().signal,
      resume: null,
      checkpoint: () => Promise.resolve(),
    });
    expect(published.kind).toBe("written");
    if (published.kind !== "written") return;
    expect(published.after.context.headerFields["summary"]).toBe(
      "Ada: updated summary.",
    );
    expect(readFileSync(noteFullPath, "utf8")).toBe(
      initialNote.replace(
        "summary: Ada is an example person note.",
        'summary: "Ada: updated summary."',
      ),
    );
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
          beforeRename() {
            const tempName = readdirSync(peopleDir).find((name) =>
              name.endsWith(".tmp"),
            );
            if (tempName !== undefined) {
              observedTempModes.push(
                statSync(join(peopleDir, tempName)).mode & 0o777,
              );
            }
          },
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
    const missingPath = join(wiki, "wiki/people/does-not-exist.md");

    expect(readFileBytesOptional(missingPath)).toEqual({ kind: "missing" });

    chmodSync(noteFullPath, 0o000);
    try {
      const result = readFileBytesOptional(noteFullPath);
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

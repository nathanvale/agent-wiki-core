import { describe, expect, test } from "bun:test";
import { chmodSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import type { BlockReplacement, NoteRead } from "agent-wiki-core/notes";
import { createObsidianNoteSurface } from "../src/note-surface/obsidian.ts";
import { ingestionWiki } from "./support/ingestion-wiki.ts";

const noteRelativePath = "wiki/people/ada-example.md";

function noteWithRawBody(body: string, eol: "\n" | "\r\n" = "\n"): string {
  return [
    "---",
    "family: person",
    "title: Ada Example",
    "summary: Example person note.",
    "created: 2026-01-01",
    "tags: [wiki]",
    "record_id: person_ada_example",
    "---",
    "",
    body,
    "",
  ].join(eol);
}

async function publishEdit(
  surface: ReturnType<typeof obsidianNoteSurface>,
  base: NoteRead,
  edit: Parameters<typeof surface.prepare>[0]["edit"],
  intentKey: string,
) {
  const prepared = surface.prepare({
    base,
    edit,
    headerFields: [],
    privacy: "normal",
    intentKey,
    commandIdentity: "fixture-wiki.fixture-block.put",
  });
  expect(prepared.kind).toBe("ok");
  if (prepared.kind !== "ok") {
    throw new Error(`prepare refused: ${prepared.fault.kind}`);
  }
  const preflight = await surface.preflight(prepared.prepared);
  expect(preflight.kind).toBe("ok");
  const published = await surface.publish(prepared.prepared, {
    operationId: `op-${intentKey}`,
    commandIdentity: "fixture-wiki.fixture-block.put",
    signal: new AbortController().signal,
    resume: null,
    checkpoint: () => Promise.resolve(),
  });
  return { prepared: prepared.prepared, published };
}

describe("P1-A: section and block parsing preserves untouched bytes outside changed blocks", () => {
  const cases: readonly {
    readonly name: string;
    readonly initialBody: string;
    readonly expectedInitialKeys: readonly string[];
    readonly putBlock: BlockReplacement;
    readonly expectedRenderedPut: string;
    readonly expectedFinalBody: string;
  }[] = [
    {
      name: "fenced hand-kept block with heading and callout inside fence plus text after fence",
      initialBody: [
        "## Fixture blocks",
        "",
        "### Hand-kept note",
        "",
        "```markdown",
        "### Inside fence",
        "> [!info] Callout inside fence",
        "```",
        "",
        "Text after the fence.",
      ].join("\n"),
      expectedInitialKeys: ["Hand-kept note"],
      putBlock: {
        key: "Standing facts",
        plain: "### Standing facts\n- Prefers tea.",
        appearance: { kind: "command", writtenOn: "2026-12-01" },
      },
      expectedRenderedPut: [
        "> [!info] Standing facts · written 1 Dec 2026",
        ">",
        "> - Prefers tea.",
      ].join("\n"),
      expectedFinalBody: [
        "## Fixture blocks",
        "",
        "### Hand-kept note",
        "",
        "```markdown",
        "### Inside fence",
        "> [!info] Callout inside fence",
        "```",
        "",
        "Text after the fence.",
        "",
        "> [!info] Standing facts · written 1 Dec 2026",
        ">",
        "> - Prefers tea.",
      ].join("\n"),
    },
    {
      name: "loose paragraphs before, between and after callouts",
      initialBody: [
        "## Fixture blocks",
        "",
        "Loose paragraph before callouts.",
        "",
        "> [!info] First · written 30 Nov 2026",
        ">",
        "> - First body.",
        "",
        "Loose paragraph between callouts.",
        "",
        "> [!info] Second · written 30 Nov 2026",
        ">",
        "> - Second body.",
        "",
        "Loose paragraph after callouts.",
      ].join("\n"),
      expectedInitialKeys: ["First", "Second"],
      putBlock: {
        key: "Second",
        plain: "### Second\n- Updated second body.",
        appearance: { kind: "command", writtenOn: "2026-12-01" },
      },
      expectedRenderedPut: [
        "> [!info] Second · written 1 Dec 2026",
        ">",
        "> - Updated second body.",
      ].join("\n"),
      expectedFinalBody: [
        "## Fixture blocks",
        "",
        "Loose paragraph before callouts.",
        "",
        "> [!info] First · written 30 Nov 2026",
        ">",
        "> - First body.",
        "",
        "Loose paragraph between callouts.",
        "",
        "> [!info] Second · written 1 Dec 2026",
        ">",
        "> - Updated second body.",
        "",
        "Loose paragraph after callouts.",
      ].join("\n"),
    },
    {
      name: "two sections with the same heading separated by another section",
      initialBody: [
        "## Fixture blocks",
        "",
        "> [!info] First · written 30 Nov 2026",
        ">",
        "> - First body.",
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
      expectedInitialKeys: ["First", "Hand-kept second"],
      putBlock: {
        key: "First",
        plain: "### First\n- Updated first body.",
        appearance: { kind: "command", writtenOn: "2026-12-01" },
      },
      expectedRenderedPut: [
        "> [!info] First · written 1 Dec 2026",
        ">",
        "> - Updated first body.",
      ].join("\n"),
      expectedFinalBody: [
        "## Fixture blocks",
        "",
        "> [!info] First · written 1 Dec 2026",
        ">",
        "> - Updated first body.",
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

      const replacesExisting = readBefore.note.blocks.some(
        (block) => block.key === item.putBlock.key,
      );
      const edit = replacesExisting
        ? readBefore.note.blocks.map((block) =>
            block.key === item.putBlock.key
              ? ({ kind: "put", block: item.putBlock } as const)
              : ({ kind: "keep", block } as const),
          )
        : [
            ...readBefore.note.blocks.map(
              (block) => ({ kind: "keep", block }) as const,
            ),
            { kind: "put", block: item.putBlock } as const,
          ];

      const { published } = await publishEdit(
        surface,
        readBefore.note,
        edit,
        `p1a-${item.name.slice(0, 12)}`,
      );
      expect(published.kind).toBe("written");

      const actualBytes = readFileSync(noteFullPath, "utf8");
      const expectedNote = noteWithRawBody(item.expectedFinalBody);
      expect(actualBytes).toBe(expectedNote);
      expect(actualBytes).toContain(item.expectedRenderedPut);
    });
  }
});

describe("P1-B: file-system errors during publish return unconfirmed instead of throwing", () => {
  test("read-only note folder returns unconfirmed and leaves the note untouched", async () => {
    const initialNote = noteWithRawBody("## Fixture blocks");
    const wiki = ingestionWiki({
      notes: { [noteRelativePath]: initialNote },
    });
    const noteFullPath = join(wiki, noteRelativePath);
    const peopleDir = join(wiki, "wiki/people");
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
            plain: "### Standing facts\n- Must fail cleanly on EACCES.",
            appearance: { kind: "command", writtenOn: "2026-12-01" },
          },
        },
      ],
      headerFields: [],
      privacy: "normal",
      intentKey: "p1b-readonly",
      commandIdentity: "fixture-wiki.fixture-block.put",
    });
    expect(prepared.kind).toBe("ok");
    if (prepared.kind !== "ok") return;

    chmodSync(peopleDir, 0o555);
    try {
      const outcome = await surface.publish(prepared.prepared, {
        operationId: "op-p1b-readonly",
        commandIdentity: "fixture-wiki.fixture-block.put",
        signal: new AbortController().signal,
        resume: null,
        checkpoint: () => Promise.resolve(),
      });
      expect(outcome.kind).toBe("unconfirmed");
      if (outcome.kind === "unconfirmed") {
        expect(outcome.repair.length).toBeGreaterThan(0);
      }
      expect(readFileSync(noteFullPath, "utf8")).toBe(initialNote);
    } finally {
      chmodSync(peopleDir, 0o755);
    }
  });

  test("failing rename returns unconfirmed and leaves the note untouched", async () => {
    const initialNote = noteWithRawBody("## Fixture blocks");
    const wiki = ingestionWiki({
      notes: { [noteRelativePath]: initialNote },
    });
    const noteFullPath = join(wiki, noteRelativePath);
    const peopleDir = join(wiki, "wiki/people");

    const surface = createObsidianNoteSurface(
      { wikiRoot: wiki, families: ["person"] },
      {
        beforeRename() {
          for (const entry of readdirSync(peopleDir)) {
            if (entry.endsWith(".tmp")) {
              rmSync(join(peopleDir, entry), { force: true });
            }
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
            plain: "### Standing facts\n- Rename fails.",
            appearance: { kind: "command", writtenOn: "2026-12-01" },
          },
        },
      ],
      "p1b-rename-fail",
    );
    expect(published.kind).toBe("unconfirmed");
    if (published.kind === "unconfirmed") {
      expect(published.repair.length).toBeGreaterThan(0);
    }
    expect(readFileSync(noteFullPath, "utf8")).toBe(initialNote);
  });
});

describe("P1-C: CRLF line endings are preserved on keep-only and put writes", () => {
  const crlfBody = [
    "## Fixture blocks",
    "",
    "> [!info] Standing facts · written 30 Nov 2026",
    ">",
    "> - Kept fact.",
    "",
    "## My notes",
    "",
    "Untouched personal section.",
  ].join("\r\n");

  test("keep-only edit on a CRLF note reports changed: false and publishes unchanged without altering bytes", async () => {
    const initialBytes = noteWithRawBody(crlfBody, "\r\n");
    const wiki = ingestionWiki({
      notes: { [noteRelativePath]: initialBytes },
    });
    const noteFullPath = join(wiki, noteRelativePath);
    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });

    const base = await surface.read("person_ada_example", "Fixture blocks");
    expect(base.kind).toBe("read");
    if (base.kind !== "read") return;

    const { prepared, published } = await publishEdit(
      surface,
      base.note,
      base.note.blocks.map((block) => ({ kind: "keep", block }) as const),
      "p1c-keep-only",
    );
    expect(prepared.changed).toBe(false);
    expect(published.kind).toBe("unchanged");
    expect(readFileSync(noteFullPath, "utf8")).toBe(initialBytes);
  });

  test("put edit on a CRLF note writes the changed block with CRLF and preserves all other bytes", async () => {
    const initialBytes = noteWithRawBody(crlfBody, "\r\n");
    const wiki = ingestionWiki({
      notes: { [noteRelativePath]: initialBytes },
    });
    const noteFullPath = join(wiki, noteRelativePath);
    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });

    const base = await surface.read("person_ada_example", "Fixture blocks");
    expect(base.kind).toBe("read");
    if (base.kind !== "read") return;

    const { prepared, published } = await publishEdit(
      surface,
      base.note,
      [
        {
          kind: "put",
          block: {
            key: "Standing facts",
            plain: "### Standing facts\n- Updated fact.",
            appearance: { kind: "command", writtenOn: "2026-12-01" },
          },
        },
      ],
      "p1c-put",
    );
    expect(prepared.changed).toBe(true);
    expect(published.kind).toBe("written");

    const expectedBody = [
      "## Fixture blocks",
      "",
      "> [!info] Standing facts · written 1 Dec 2026",
      ">",
      "> - Updated fact.",
      "",
      "## My notes",
      "",
      "Untouched personal section.",
    ].join("\r\n");
    expect(readFileSync(noteFullPath, "utf8")).toBe(
      noteWithRawBody(expectedBody, "\r\n"),
    );
  });
});

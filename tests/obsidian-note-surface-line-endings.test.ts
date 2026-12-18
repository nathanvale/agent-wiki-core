import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import { endMarker, startMarker } from "./support/block-marker-notes.ts";
import { ingestionWiki } from "./support/ingestion-wiki.ts";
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

describe("P1-C: CRLF line endings are preserved on keep-only and put writes", () => {
  const crlfBody = [
    "## Fixture blocks",
    "",
    ...marked(
      "Standing facts",
      "> [!info] Standing facts · written 30 Nov 2026",
      ">",
      "> - Kept fact.",
    ),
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
      ...marked(
        "Standing facts",
        "> [!info] Standing facts · written 1 Dec 2026",
        ">",
        "> - Updated fact.",
      ),
      "",
      "## My notes",
      "",
      "Untouched personal section.",
    ].join("\r\n");
    expect(readFileSync(noteFullPath, "utf8")).toBe(
      noteWithRawBody(expectedBody, "\r\n"),
    );
  });

  test("a note with a leading UTF-8 byte order mark reports unchanged on a no-op edit and preserves the byte order mark on a real edit", async () => {
    const body = [
      "## Fixture blocks",
      "",
      ...marked(
        "Standing facts",
        "> [!info] Standing facts · written 30 Nov 2026",
        ">",
        "> - Original line.",
      ),
    ].join("\n");
    const initialBytes = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from(noteWithRawBody(body), "utf8"),
    ]);
    const wiki = ingestionWiki({
      notes: { [noteRelativePath]: noteWithRawBody(body) },
    });
    const noteFullPath = join(wiki, noteRelativePath);
    writeFileSync(noteFullPath, initialBytes);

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

    const noOpPrepared = surface.prepare({
      base: readBefore.note,
      edit: readBefore.note.blocks.map((block) => ({ kind: "keep", block })),
      headerFields: [],
      privacy: "normal",
      intentKey: "p1-bom-noop",
      commandIdentity: "fixture-wiki.fixture-block.put",
    });
    expect(noOpPrepared.kind).toBe("ok");
    if (noOpPrepared.kind !== "ok") return;
    expect(noOpPrepared.prepared.changed).toBe(false);

    const noOpPublished = await surface.publish(noOpPrepared.prepared, {
      operationId: "op-p1-bom-noop",
      commandIdentity: "fixture-wiki.fixture-block.put",
      signal: new AbortController().signal,
      resume: null,
      checkpoint: () => Promise.resolve(),
    });
    expect(noOpPublished.kind).toBe("unchanged");
    expect(readFileSync(noteFullPath)).toEqual(initialBytes);

    const { prepared: editPrepared, published: editPublished } =
      await publishEdit(
        surface,
        readBefore.note,
        [
          {
            kind: "put",
            block: {
              key: "Standing facts",
              plain: "### Standing facts\n- Updated line.",
              appearance: { kind: "command", writtenOn: "2026-12-01" },
            },
          },
        ],
        "p1-bom-edit",
      );
    expect(editPrepared.changed).toBe(true);
    expect(editPublished.kind).toBe("written");

    const expectedAfterEdit = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from(
        noteWithRawBody(
          [
            "## Fixture blocks",
            "",
            ...marked(
              "Standing facts",
              "> [!info] Standing facts · written 1 Dec 2026",
              ">",
              "> - Updated line.",
            ),
          ].join("\n"),
        ),
        "utf8",
      ),
    ]);
    expect(readFileSync(noteFullPath)).toEqual(expectedAfterEdit);
  });
});

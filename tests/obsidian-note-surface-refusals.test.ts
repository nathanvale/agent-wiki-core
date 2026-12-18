import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import type { RecordListEntry } from "agent-wiki-core/notes";
import { createObsidianNoteSurface } from "../src/note-surface/obsidian.ts";
import { ingestionWiki } from "./support/ingestion-wiki.ts";
import {
  noteWithRawBody,
  publishEdit,
} from "./support/obsidian-note-surface.ts";
import { faultAt } from "./support/obsidian-write-faults.ts";

const noteRelativePath = "wiki/people/ada-example.md";
const otherNoteRelativePath = "wiki/people/other-example.md";
const expectedInitialNoteBytes = Buffer.from(
  [
    "---",
    "family: person",
    "title: Ada Example",
    "summary: Example person note.",
    "created: 2026-01-01",
    "tags: [wiki]",
    "record_id: person_ada_example",
    "---",
    "",
    "## Fixture blocks",
    "",
  ].join("\n"),
  "utf8",
);

function tempFilesIn(directory: string): string[] {
  return readdirSync(directory).filter((name) => name.endsWith(".tmp"));
}

async function collectList(
  surface: ReturnType<typeof obsidianNoteSurface>,
): Promise<RecordListEntry[]> {
  const entries: RecordListEntry[] = [];
  for await (const entry of surface.list()) {
    entries.push(entry);
  }
  return entries;
}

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

    const surface = createObsidianNoteSurface(
      { wikiRoot: wiki, families: ["person"] },
      { fileSeam: faultAt("after-temp-file") },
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

describe("P1-B: broken family-table.json refuses cleanly across every surface entry point", () => {
  const brokenTableCases: readonly {
    readonly name: string;
    readonly breakTable: (wikiRoot: string, tablePath: string) => () => void;
  }[] = [
    {
      name: "unreadable file",
      breakTable(_wikiRoot, tablePath) {
        chmodSync(tablePath, 0o000);
        return () => {
          chmodSync(tablePath, 0o644);
        };
      },
    },
    {
      name: "symlink",
      breakTable(wikiRoot, tablePath) {
        const targetPath = join(wikiRoot, "family-table-target.json");
        writeFileSync(targetPath, readFileSync(tablePath));
        rmSync(tablePath, { force: true });
        symlinkSync(targetPath, tablePath);
        return () => {
          rmSync(tablePath, { force: true });
          rmSync(targetPath, { force: true });
        };
      },
    },
    {
      name: "folder",
      breakTable(_wikiRoot, tablePath) {
        rmSync(tablePath, { force: true });
        mkdirSync(tablePath);
        return () => {
          rmSync(tablePath, { recursive: true, force: true });
        };
      },
    },
    {
      name: "invalid UTF-8",
      breakTable(_wikiRoot, tablePath) {
        writeFileSync(tablePath, Buffer.from([0xff, 0xfe, 0x80]));
        return () => undefined;
      },
    },
    {
      name: "missing",
      breakTable(_wikiRoot, tablePath) {
        rmSync(tablePath, { force: true });
        return () => undefined;
      },
    },
    {
      name: "invalid JSON",
      breakTable(_wikiRoot, tablePath) {
        writeFileSync(tablePath, "{not-valid-json");
        return () => undefined;
      },
    },
  ];

  for (const item of brokenTableCases) {
    test(`family-table.json as ${item.name} never throws across list, read, prepare, preflight and publish and leaves the note unchanged`, async () => {
      const initialNote = noteWithRawBody("## Fixture blocks");
      const wiki = ingestionWiki({
        notes: { [noteRelativePath]: initialNote },
      });
      const noteFullPath = join(wiki, noteRelativePath);
      const peopleDir = join(wiki, "wiki/people");
      const tablePath = join(wiki, "family-table.json");
      const surface = obsidianNoteSurface({
        wikiRoot: wiki,
        families: ["person"],
      });

      const base = await surface.read("person_ada_example", "Fixture blocks");
      expect(base.kind).toBe("read");
      if (base.kind !== "read") return;

      const restore = item.breakTable(wiki, tablePath);
      try {
        const listed = await collectList(surface);
        expect(listed).toHaveLength(1);
        expect(listed[0]?.kind).toBe("refused");
        if (listed[0]?.kind === "refused") {
          expect(listed[0].recordId).toBeNull();
          expect(listed[0].fault.kind).toBe("unavailable");
          expect(listed[0].fault.repair.length).toBeGreaterThan(0);
        }

        const reread = await surface.read(
          "person_ada_example",
          "Fixture blocks",
        );
        expect(reread.kind).toBe("refused");
        if (reread.kind === "refused") {
          expect(reread.fault.kind).toBe("unavailable");
          expect(reread.fault.repair.length).toBeGreaterThan(0);
        }

        const prepared = surface.prepare({
          base: base.note,
          edit: [
            {
              kind: "put",
              block: {
                key: "Standing facts",
                plain: "### Standing facts\n- Must not throw.",
                appearance: { kind: "command", writtenOn: "2026-12-01" },
              },
            },
          ],
          headerFields: [],
          privacy: "normal",
          intentKey: `p1b-table-${item.name}`,
          commandIdentity: "fixture-wiki.fixture-block.put",
        });
        expect(prepared.kind).toBe("ok");
        if (prepared.kind !== "ok") return;

        const preflight = await surface.preflight(prepared.prepared);
        expect(preflight.kind).toBe("refused");
        if (preflight.kind === "refused") {
          expect(preflight.fault.kind).toBe("unavailable");
          expect(preflight.fault.repair.length).toBeGreaterThan(0);
        }

        const published = await surface.publish(prepared.prepared, {
          operationId: `op-p1b-table-${item.name}`,
          commandIdentity: "fixture-wiki.fixture-block.put",
          signal: new AbortController().signal,
          resume: null,
          checkpoint: () => Promise.resolve(),
        });
        expect(published.kind).toBe("unconfirmed");
        if (published.kind === "unconfirmed") {
          expect(published.repair.length).toBeGreaterThan(0);
        }
        expect(readFileSync(noteFullPath)).toEqual(expectedInitialNoteBytes);
        expect(tempFilesIn(peopleDir)).toEqual([]);
      } finally {
        restore();
      }
    });
  }
});

describe("P1: broken wiki note between prepare and publish returns unconfirmed without touching disk", () => {
  const brokenWikiNoteCases: readonly {
    readonly name: string;
    readonly breakNote: (wikiRoot: string, otherPath: string) => () => void;
  }[] = [
    {
      name: "symlink",
      breakNote(wikiRoot, otherPath) {
        const targetPath = join(wikiRoot, "other-note-target.md");
        writeFileSync(targetPath, readFileSync(otherPath));
        rmSync(otherPath, { force: true });
        symlinkSync(targetPath, otherPath);
        return () => {
          rmSync(otherPath, { force: true });
          rmSync(targetPath, { force: true });
        };
      },
    },
    {
      name: "invalid UTF-8",
      breakNote(_wikiRoot, otherPath) {
        writeFileSync(otherPath, Buffer.from([0xff, 0xfe, 0x80]));
        return () => undefined;
      },
    },
    {
      name: "unreadable",
      breakNote(_wikiRoot, otherPath) {
        chmodSync(otherPath, 0o000);
        return () => {
          chmodSync(otherPath, 0o644);
        };
      },
    },
  ];

  for (const item of brokenWikiNoteCases) {
    test(`broken wiki note (${item.name}) between prepare and publish leaves target note byte-for-byte unchanged and creates no temp file`, async () => {
      const initialNote = noteWithRawBody("## Fixture blocks");
      const otherNote = [
        "---",
        "family: person",
        "title: Other Example",
        "summary: Another person note.",
        "created: 2026-01-01",
        "tags: [wiki]",
        "record_id: person_other_example",
        "---",
        "",
        "## Fixture blocks",
        "",
      ].join("\n");
      const wiki = ingestionWiki({
        notes: {
          [noteRelativePath]: initialNote,
          [otherNoteRelativePath]: otherNote,
        },
      });
      const noteFullPath = join(wiki, noteRelativePath);
      const otherFullPath = join(wiki, otherNoteRelativePath);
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
              plain:
                "### Standing facts\n- Must not write when wiki is broken.",
              appearance: { kind: "command", writtenOn: "2026-12-01" },
            },
          },
        ],
        headerFields: [],
        privacy: "normal",
        intentKey: `p1-wiki-${item.name}`,
        commandIdentity: "fixture-wiki.fixture-block.put",
      });
      expect(prepared.kind).toBe("ok");
      if (prepared.kind !== "ok") return;

      const restore = item.breakNote(wiki, otherFullPath);
      try {
        const published = await surface.publish(prepared.prepared, {
          operationId: `op-p1-wiki-${item.name}`,
          commandIdentity: "fixture-wiki.fixture-block.put",
          signal: new AbortController().signal,
          resume: null,
          checkpoint: () => Promise.resolve(),
        });
        expect(published.kind).toBe("unconfirmed");
        if (published.kind === "unconfirmed") {
          expect(published.repair.length).toBeGreaterThan(0);
        }
        expect(readFileSync(noteFullPath)).toEqual(expectedInitialNoteBytes);
        expect(tempFilesIn(peopleDir)).toEqual([]);
      } finally {
        restore();
      }
    });
  }

  test("keep-only publish leaves a leftover temp file untouched when family-table.json is missing", async () => {
    const initialNote = noteWithRawBody("## Fixture blocks");
    const wiki = ingestionWiki({
      notes: { [noteRelativePath]: initialNote },
    });
    const noteFullPath = join(wiki, noteRelativePath);
    const peopleDir = join(wiki, "wiki/people");
    const leftoverTempPath = join(
      peopleDir,
      ".ada-example.md.obsidian-surface.tmp",
    );
    const tablePath = join(wiki, "family-table.json");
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
      headerFields: [],
      privacy: "normal",
      intentKey: "p1-keep-only-broken-table",
      commandIdentity: "fixture-wiki.fixture-block.put",
    });
    expect(prepared.kind).toBe("ok");
    if (prepared.kind !== "ok") return;

    writeFileSync(leftoverTempPath, "leftover-bytes", "utf8");
    rmSync(tablePath, { force: true });

    const published = await surface.publish(prepared.prepared, {
      operationId: "op-p1-keep-only-broken-table",
      commandIdentity: "fixture-wiki.fixture-block.put",
      signal: new AbortController().signal,
      resume: null,
      checkpoint: () => Promise.resolve(),
    });
    expect(published.kind).toBe("unconfirmed");
    if (published.kind === "unconfirmed") {
      expect(published.repair.length).toBeGreaterThan(0);
    }
    expect(readFileSync(noteFullPath)).toEqual(expectedInitialNoteBytes);
    expect(readFileSync(leftoverTempPath, "utf8")).toBe("leftover-bytes");
  });

  test("reading a target note with invalid UTF-8 bytes returns an unavailable refusal", async () => {
    const initialNote = noteWithRawBody("## Fixture blocks");
    const wiki = ingestionWiki({
      notes: { [noteRelativePath]: initialNote },
    });
    const noteFullPath = join(wiki, noteRelativePath);
    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });

    let readDuringList: Awaited<ReturnType<typeof surface.read>> | null = null;
    for await (const entry of surface.list()) {
      if (entry.kind === "record" && entry.recordId === "person_ada_example") {
        writeFileSync(noteFullPath, Buffer.from([0xff, 0xfe, 0x80]));
        readDuringList = await surface.read(
          "person_ada_example",
          "Fixture blocks",
        );
      }
    }

    expect(readDuringList).toEqual({
      kind: "refused",
      fault: {
        kind: "unavailable",
        repair: `Save "${noteRelativePath}" as valid UTF-8 text and rerun.`,
      },
    });
  });
});

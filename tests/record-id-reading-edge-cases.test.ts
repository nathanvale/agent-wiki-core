import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkRecordId } from "agent-wiki-core/note-name";
import { obsidianNoteSurface, parseNote } from "agent-wiki-core/notes";
import { writeHeaderFieldText } from "../src/note-contract/header-text/rules.ts";
import { parseHeaderOutcome } from "../src/shared/markdown-sections.ts";
import { filedRecords } from "../src/shared/record-resolution.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import {
  createNoteCli,
  createWikiTable,
  noteFileArgs,
  snapshotWikiFiles,
} from "./support/note-create.ts";
import {
  areaNoteWithRecordIdLines,
  areaWiki,
  canonicalPeerNote,
  createFolderTracker,
  noteWithHeader,
} from "./support/record-id-reading.ts";

const pinnedBunVersion = "1.4.5";
const independentReadCapBytes = 64 * 1024 * 1024;
const folders = createFolderTracker();

afterEach(() => {
  folders.cleanAll();
});

describe("C3: malformed record_id values read unclear, never absent", () => {
  const malformedCases: readonly {
    readonly name: string;
    readonly noteText: string;
    readonly candidates: readonly string[];
    readonly malformedValues: readonly string[];
  }[] = [
    {
      name: "spaced title case",
      noteText: areaNoteWithRecordIdLines("record_id: Area Example"),
      candidates: [],
      malformedValues: ["Area Example"],
    },
    {
      name: "hyphenated",
      noteText: areaNoteWithRecordIdLines("record_id: area-example"),
      candidates: [],
      malformedValues: ["area-example"],
    },
    {
      name: "uppercase",
      noteText: areaNoteWithRecordIdLines("record_id: AREA_EXAMPLE"),
      candidates: [],
      malformedValues: ["AREA_EXAMPLE"],
    },
    {
      name: "space-padded",
      noteText: areaNoteWithRecordIdLines('record_id: " area_example "'),
      candidates: [],
      malformedValues: [" area_example "],
    },
    {
      name: "empty list",
      noteText: areaNoteWithRecordIdLines("record_id: []"),
      candidates: [],
      malformedValues: [],
    },
    {
      name: "list with valid and invalid items",
      noteText: areaNoteWithRecordIdLines(
        "record_id:\n  - area_example\n  - bad-id\n  - area_second",
      ),
      candidates: ["area_example", "area_second"],
      malformedValues: ["bad-id"],
    },
    {
      name: "invalid header with malformed string",
      noteText: noteWithHeader(
        "family: area\nbroken: [unclosed\nrecord_id: area-example",
      ),
      candidates: [],
      malformedValues: ["area-example"],
    },
    {
      name: "duplicate keys with malformed and valid string",
      noteText: areaNoteWithRecordIdLines(
        "record_id: area-first\nrecord_id: area_second",
      ),
      candidates: ["area_second"],
      malformedValues: ["area-first"],
    },
  ];

  for (const entry of malformedCases) {
    test(`${entry.name} reads unclear, lists refused under every written string, and leaves peers readable`, async () => {
      const notePath = "wiki/areas/example.md";
      const parsed = parseNote(notePath, entry.noteText);
      expect(parsed.recordId).toBeNull();
      expect(parsed.recordIdReading).toEqual({
        kind: "unclear",
        candidates: entry.candidates,
        malformedValues: entry.malformedValues,
      });

      const wiki = areaWiki(
        {
          [notePath]: entry.noteText,
          "wiki/people/peer.md": canonicalPeerNote,
        },
        folders.track,
      );
      const surface = obsidianNoteSurface({
        wikiRoot: wiki,
        families: ["area", "person"],
      });
      const listed = await filedRecords(surface);
      expect(listed.ok).toBe(true);
      const expectedRefused = [...entry.candidates, ...entry.malformedValues];
      if (listed.ok) {
        expect(listed.filed.records.has("person_peer_example")).toBe(true);
        expect([...listed.filed.refused.keys()].toSorted()).toEqual(
          expectedRefused.toSorted(),
        );
        for (const key of expectedRefused) {
          const fault = listed.filed.refused.get(key);
          expect(fault?.kind, key).toBe("unsupported-content");
          expect(fault?.repair, key).toContain(notePath);
          expect(fault?.repair, key).toContain("record_id");
        }
      }
      for (const key of expectedRefused) {
        const readOutcome = await surface.read(key, "Overview");
        expect(readOutcome.kind, key).toBe("refused");
        if (readOutcome.kind === "refused") {
          expect(readOutcome.fault.kind, key).toBe("unsupported-content");
          expect(readOutcome.fault.repair, key).toContain(notePath);
          expect(readOutcome.fault.repair, key).toContain("record_id");
        }
        const checked = await checkRecordId({ wikiRoot: wiki, recordId: key });
        expect(checked.kind, key).toBe("refused");
      }
    });
  }
});

describe(`Pinned Bun ${pinnedBunVersion} YAML semantics (AC-14, C4, C19)`, () => {
  test(`Bun ${pinnedBunVersion}: Bun.YAML.parse is last-wins on duplicate keys and strips trailing comments`, () => {
    expect(Bun.version).toBe(pinnedBunVersion);
    const duplicate = Bun.YAML.parse(
      "record_id: area_first\nrecord_id: area_second",
    );
    expect(duplicate).toEqual({ record_id: "area_second" });

    const commented = Bun.YAML.parse("record_id: area_example # trailing note");
    expect(commented).toEqual({ record_id: "area_example" });

    const flowSequence = Bun.YAML.parse(
      "[record_id: area_first, record_id: area_second]",
    );
    expect(flowSequence).toEqual([
      { record_id: "area_first" },
      { record_id: "area_second" },
    ]);
  });

  test(`C4 (Bun ${pinnedBunVersion}): Bun.YAML.parse resolves merge keys into own record_id, own key wins, and parseNote plus checkRecordId hold the resolved ID`, async () => {
    expect(Bun.version).toBe(pinnedBunVersion);
    const mergeCases: readonly {
      readonly path: string;
      readonly title: string;
      readonly yaml: string;
      readonly expectedId: string;
    }[] = [
      {
        path: "wiki/areas/merged.md",
        title: "Merged Area",
        yaml: ["base: &b", "  record_id: area_example", "<<: *b"].join("\n"),
        expectedId: "area_example",
      },
      {
        path: "wiki/areas/list-merged.md",
        title: "List Merged Area",
        yaml: [
          "first: &c",
          "  record_id: area_first",
          "second: &a",
          "  record_id: area_second",
          "<<: [*c, *a]",
        ].join("\n"),
        expectedId: "area_first",
      },
      {
        path: "wiki/areas/own.md",
        title: "Own Area",
        yaml: [
          "base: &b",
          "  record_id: area_from_merge",
          "<<: *b",
          "record_id: area_own",
        ].join("\n"),
        expectedId: "area_own",
      },
    ];

    const notes: Record<string, string> = {};
    for (const entry of mergeCases) {
      const parsedYaml = Bun.YAML.parse(entry.yaml);
      expect(typeof parsedYaml, entry.path).toBe("object");
      expect(parsedYaml, entry.path).not.toBeNull();
      if (typeof parsedYaml === "object" && parsedYaml !== null) {
        expect(Object.hasOwn(parsedYaml, "record_id"), entry.path).toBe(true);
        expect(Reflect.get(parsedYaml, "record_id"), entry.path).toBe(
          entry.expectedId,
        );
      }

      const noteText = areaNoteWithRecordIdLines(entry.yaml, entry.title);
      notes[entry.path] = noteText;
      const parsedNote = parseNote(entry.path, noteText);
      expect(parsedNote.recordId, entry.path).toBe(entry.expectedId);
      expect(parsedNote.recordIdReading, entry.path).toEqual({
        kind: "id",
        recordId: entry.expectedId,
      });
    }

    const wiki = areaWiki(notes, folders.track);
    for (const entry of mergeCases) {
      expect(
        await checkRecordId({ wikiRoot: wiki, recordId: entry.expectedId }),
        entry.path,
      ).toEqual({ kind: "held", path: entry.path });
    }
    expect(
      await checkRecordId({ wikiRoot: wiki, recordId: "area_from_merge" }),
    ).toEqual({ kind: "free" });
  });

  test(`C19 (Bun ${pinnedBunVersion}): ten-level billion-laughs alias bomb throws Excessive aliasing and reads unclear within 2 seconds`, () => {
    expect(Bun.version).toBe(pinnedBunVersion);
    const bombLines = [
      'a: &a ["lol", "lol", "lol", "lol", "lol", "lol", "lol", "lol", "lol"]',
      "b: &b [*a, *a, *a, *a, *a, *a, *a, *a, *a]",
      "c: &c [*b, *b, *b, *b, *b, *b, *b, *b, *b]",
      "d: &d [*c, *c, *c, *c, *c, *c, *c, *c, *c]",
      "e: &e [*d, *d, *d, *d, *d, *d, *d, *d, *d]",
      "f: &f [*e, *e, *e, *e, *e, *e, *e, *e, *e]",
      "g: &g [*f, *f, *f, *f, *f, *f, *f, *f, *f]",
      "h: &h [*g, *g, *g, *g, *g, *g, *g, *g, *g]",
      "i: &i [*h, *h, *h, *h, *h, *h, *h, *h, *h]",
      "j: &j [*i, *i, *i, *i, *i, *i, *i, *i, *i]",
      "record_id: area_example",
    ].join("\n");

    const startedAt = performance.now();
    expect(() => Bun.YAML.parse(bombLines)).toThrow("Excessive aliasing");
    const outcome = parseHeaderOutcome(noteWithHeader(bombLines));
    const parsed = parseNote("wiki/areas/bomb.md", noteWithHeader(bombLines));
    const elapsedMs = performance.now() - startedAt;

    expect(elapsedMs).toBeLessThan(2000);
    expect(outcome.kind).toBe("invalid");
    expect(parsed.recordId).toBeNull();
    expect(parsed.recordIdReading).toEqual({
      kind: "unclear",
      candidates: ["area_example"],
      malformedValues: [],
    });
  });
});

describe("C5: unreadable family-folder note refuses the whole list naming the file", () => {
  test("invalid UTF-8 family-folder note refuses the whole listing with a repair naming the file", async () => {
    const badPath = "wiki/areas/invalid-utf8.md";
    const wiki = areaWiki(
      {
        "wiki/people/peer.md": canonicalPeerNote,
      },
      folders.track,
    );
    mkdirSync(join(wiki, "wiki/areas"), { recursive: true });
    writeFileSync(join(wiki, badPath), Buffer.from([0xff, 0xfe, 0x00, 0x80]));

    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["area", "person"],
    });
    const listed = await filedRecords(surface);
    expect(listed.ok).toBe(false);
    if (!listed.ok) {
      expect(listed.fault.kind).toBe("unavailable");
      expect(listed.fault.repair).toContain(badPath);
    }

    const checked = await checkRecordId({
      wikiRoot: wiki,
      recordId: "person_peer_example",
    });
    expect(checked.kind).toBe("refused");
    if (checked.kind === "refused") {
      expect(checked.fault.kind).toBe("unavailable");
      expect(checked.fault.repair).toContain(badPath);
    }
  });

  test("family-folder note over the read cap refuses the whole listing with a repair naming the file", async () => {
    const oversizedPath = "wiki/areas/oversized.md";
    const wiki = areaWiki(
      {
        "wiki/people/peer.md": canonicalPeerNote,
      },
      folders.track,
    );
    mkdirSync(join(wiki, "wiki/areas"), { recursive: true });
    const fullPath = join(wiki, oversizedPath);
    writeFileSync(fullPath, "");
    truncateSync(fullPath, independentReadCapBytes + 1);

    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["area", "person"],
    });
    const listed = await filedRecords(surface);
    expect(listed.ok).toBe(false);
    if (!listed.ok) {
      expect(listed.fault.kind).toBe("unavailable");
      expect(listed.fault.repair).toContain(oversizedPath);
    }

    const checked = await checkRecordId({
      wikiRoot: wiki,
      recordId: "person_peer_example",
    });
    expect(checked.kind).toBe("refused");
    if (checked.kind === "refused") {
      expect(checked.fault.kind).toBe("unavailable");
      expect(checked.fault.repair).toContain(oversizedPath);
    }
  });
});

describe("C1: shared key reader between header writer and record ID reader", () => {
  test("header writer detects an alias-valued duplicate key through the same key grammar as the record ID reader", () => {
    const text = noteWithHeader(
      [
        "family: area",
        'title: "Example Area"',
        'b: &b "Alias summary"',
        "summary: *b",
        'summary: "Direct summary"',
        'created: "2026-01-01"',
        "tags: [wiki]",
      ].join("\n"),
    );
    const outcome = writeHeaderFieldText(
      text,
      [{ name: "summary", value: "Updated summary" }],
      {
        family: "area",
        title: "Example Area",
        b: "Alias summary",
        summary: "Updated summary",
        created: "2026-01-01",
        tags: ["wiki"],
      },
    );
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.repair).toContain(
        'Header field "summary" appears 2 times',
      );
    }
  });
});

describe("AC-14: duplicate record_id with an alias value", () => {
  test("alias-valued first duplicate and direct second duplicate hold both candidates as unclear", async () => {
    const duplicatePath = "wiki/areas/alias-duplicate.md";
    const duplicateText = areaNoteWithRecordIdLines(
      ["b: &b area_second", "record_id: *b", "record_id: area_first"].join(
        "\n",
      ),
    );
    const parsed = parseNote(duplicatePath, duplicateText);
    expect(parsed.recordId).toBeNull();
    expect(parsed.recordIdReading).toEqual({
      kind: "unclear",
      candidates: ["area_second", "area_first"],
      malformedValues: [],
    });

    const wiki = areaWiki(
      {
        [duplicatePath]: duplicateText,
        "wiki/people/peer.md": canonicalPeerNote,
      },
      folders.track,
    );
    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["area", "person"],
    });
    const listed = await filedRecords(surface);
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.filed.records.has("person_peer_example")).toBe(true);
      expect(listed.filed.refused.get("area_second")?.kind).toBe(
        "unsupported-content",
      );
      expect(listed.filed.refused.get("area_first")?.kind).toBe(
        "unsupported-content",
      );
    }

    for (const candidate of ["area_second", "area_first"]) {
      const checked = await checkRecordId({
        wikiRoot: wiki,
        recordId: candidate,
      });
      expect(checked.kind, candidate).toBe("refused");
      if (checked.kind === "refused") {
        expect(checked.fault.kind).toBe("unsupported-content");
        expect(checked.fault.repair).toContain(duplicatePath);
      }
    }
  });
});

describe("note file uses recordIdReading without falling back to header fields", () => {
  test("refuses an unfiled note with duplicate record_id keys and writes nothing", async () => {
    const sourcePath = "wiki/inbox/duplicate-id.md";
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        [sourcePath]: [
          "---",
          'title: "Ada Lovelace"',
          "record_id: person_ada_first",
          "record_id: person_ada_second",
          "---",
          "",
          "## Context",
          "",
          "Duplicate record_id in unfiled note.",
          "",
        ].join("\n"),
      },
    });
    const before = snapshotWikiFiles(wiki);
    const cli = createNoteCli();

    const run = await cli.inProcess(noteFileArgs(wiki, sourcePath, "person"));

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toContain(sourcePath);
    expect(run.envelope.message).toContain("record_id");
    expect(snapshotWikiFiles(wiki)).toEqual(before);
  });
});

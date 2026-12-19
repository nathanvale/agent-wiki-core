import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkRecordId } from "agent-wiki-core/note-name";
import { obsidianNoteSurface, parseNote } from "agent-wiki-core/notes";
import { parseHeaderOutcome } from "../src/shared/markdown-sections.ts";
import { filedRecords } from "../src/shared/record-resolution.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";

const pinnedBunVersion = "1.4.5";
const readCapBytes = 64 * 1024 * 1024;
const createdFolders: string[] = [];

afterEach(() => {
  while (createdFolders.length > 0) {
    const folder = createdFolders.pop();
    if (folder !== undefined) {
      rmSync(folder, { recursive: true, force: true });
    }
  }
});

const areaTable = {
  baseTag: "example-wiki",
  discoveryTags: ["general"],
  tagLimit: 2,
  summaryMaxLength: 200,
  unfiledFolder: "wiki/inbox/",
  familyFreeFolders: ["wiki/notes/"],
  families: [
    {
      family: "area",
      folder: "wiki/areas/",
      familyFields: [],
      headings: [{ name: "Overview", optional: false }],
    },
    {
      family: "person",
      folder: "wiki/people/",
      familyFields: [],
      headings: [{ name: "Overview", optional: false }],
    },
  ],
};

function areaWiki(notes: Readonly<Record<string, string>>): string {
  const wiki = familyWikiFixture({
    table: areaTable,
    templates: {},
    notes,
  });
  createdFolders.push(wiki);
  return wiki;
}

function noteWithHeader(headerBody: string, title = "Example Area"): string {
  return [
    "---",
    headerBody,
    "---",
    "",
    `# ${title}`,
    "",
    "## Overview",
    "",
    "Fictional overview.",
    "",
  ].join("\n");
}

function areaNoteWithRecordIdLines(
  recordIdLines: string,
  title = "Example Area",
): string {
  return noteWithHeader(
    [
      "family: area",
      `title: "${title}"`,
      'summary: "Fictional area record."',
      'created: "2026-11-01"',
      "tags: [example-wiki]",
      recordIdLines,
    ].join("\n"),
    title,
  );
}

const canonicalPeerNote = noteWithHeader(
  [
    "family: person",
    'title: "Peer Example"',
    'summary: "Fictional person record."',
    'created: "2026-11-01"',
    "tags: [example-wiki]",
    "record_id: person_peer_example",
  ].join("\n"),
  "Peer Example",
);

describe("C3: malformed record_id values read unclear, never absent", () => {
  const malformedCases: readonly {
    readonly name: string;
    readonly lines: string;
    readonly candidates: readonly string[];
  }[] = [
    {
      name: "spaced title case",
      lines: "record_id: Area Example",
      candidates: [],
    },
    { name: "hyphenated", lines: "record_id: area-example", candidates: [] },
    { name: "uppercase", lines: "record_id: AREA_EXAMPLE", candidates: [] },
    {
      name: "space-padded",
      lines: 'record_id: " area_example "',
      candidates: [],
    },
    { name: "empty list", lines: "record_id: []", candidates: [] },
    {
      name: "list with valid and invalid items",
      lines: "record_id:\n  - area_example\n  - bad-id\n  - area_second",
      candidates: ["area_example", "area_second"],
    },
  ];

  for (const entry of malformedCases) {
    test(`${entry.name} reads unclear with its valid candidates`, async () => {
      const notePath = "wiki/areas/example.md";
      const noteText = areaNoteWithRecordIdLines(entry.lines);
      const parsed = parseNote(notePath, noteText);
      expect(parsed.recordId).toBeNull();
      expect(parsed.recordIdReading).toEqual({
        kind: "unclear",
        candidates: entry.candidates,
      });

      const wiki = areaWiki({
        [notePath]: noteText,
        "wiki/people/peer.md": canonicalPeerNote,
      });
      const surface = obsidianNoteSurface({
        wikiRoot: wiki,
        families: ["area", "person"],
      });
      const listed = await filedRecords(surface);
      expect(listed.ok).toBe(true);
      if (listed.ok) {
        expect(listed.filed.records.has("person_peer_example")).toBe(true);
        for (const candidate of entry.candidates) {
          const fault = listed.filed.refused.get(candidate);
          expect(fault?.kind, candidate).toBe("unsupported-content");
          expect(fault?.repair, candidate).toContain(notePath);
        }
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
  });

  test(`C4 (Bun ${pinnedBunVersion}): Bun.YAML.parse resolves merge keys into own record_id, own key wins, and parseNote plus checkRecordId hold the resolved ID`, async () => {
    expect(Bun.version).toBe(pinnedBunVersion);
    const singleMergeYaml = [
      "base: &b",
      "  record_id: area_example",
      "<<: *b",
    ].join("\n");
    const singleParsed = Bun.YAML.parse(singleMergeYaml);
    expect(typeof singleParsed).toBe("object");
    expect(singleParsed).not.toBeNull();
    if (typeof singleParsed === "object" && singleParsed !== null) {
      expect(Object.hasOwn(singleParsed, "record_id")).toBe(true);
      expect(Reflect.get(singleParsed, "record_id")).toBe("area_example");
    }

    const listMergeYaml = [
      "first: &c",
      "  record_id: area_first",
      "second: &a",
      "  record_id: area_second",
      "<<: [*c, *a]",
    ].join("\n");
    const listParsed = Bun.YAML.parse(listMergeYaml);
    expect(typeof listParsed).toBe("object");
    expect(listParsed).not.toBeNull();
    if (typeof listParsed === "object" && listParsed !== null) {
      expect(Object.hasOwn(listParsed, "record_id")).toBe(true);
      expect(Reflect.get(listParsed, "record_id")).toBe("area_first");
    }

    const ownWinsYaml = [
      "base: &b",
      "  record_id: area_from_merge",
      "<<: *b",
      "record_id: area_own",
    ].join("\n");
    const ownParsed = Bun.YAML.parse(ownWinsYaml);
    expect(typeof ownParsed).toBe("object");
    expect(ownParsed).not.toBeNull();
    if (typeof ownParsed === "object" && ownParsed !== null) {
      expect(Object.hasOwn(ownParsed, "record_id")).toBe(true);
      expect(Reflect.get(ownParsed, "record_id")).toBe("area_own");
    }

    const mergedPath = "wiki/areas/merged.md";
    const mergedText = areaNoteWithRecordIdLines(singleMergeYaml);
    const parsedMerged = parseNote(mergedPath, mergedText);
    expect(parsedMerged.recordId).toBe("area_example");
    expect(parsedMerged.recordIdReading).toEqual({
      kind: "id",
      recordId: "area_example",
    });

    const ownPath = "wiki/areas/own.md";
    const ownText = areaNoteWithRecordIdLines(ownWinsYaml, "Own Area");
    const parsedOwn = parseNote(ownPath, ownText);
    expect(parsedOwn.recordId).toBe("area_own");
    expect(parsedOwn.recordIdReading).toEqual({
      kind: "id",
      recordId: "area_own",
    });

    const wiki = areaWiki({
      [mergedPath]: mergedText,
      [ownPath]: ownText,
    });
    expect(
      await checkRecordId({ wikiRoot: wiki, recordId: "area_example" }),
    ).toEqual({ kind: "held", path: mergedPath });
    expect(
      await checkRecordId({ wikiRoot: wiki, recordId: "area_own" }),
    ).toEqual({ kind: "held", path: ownPath });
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
    });
  });
});

describe("C5: unreadable family-folder note refuses the whole list naming the file", () => {
  test("invalid UTF-8 family-folder note refuses the whole listing with a repair naming the file", async () => {
    const badPath = "wiki/areas/invalid-utf8.md";
    const wiki = areaWiki({
      "wiki/people/peer.md": canonicalPeerNote,
    });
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
    const wiki = areaWiki({
      "wiki/people/peer.md": canonicalPeerNote,
    });
    mkdirSync(join(wiki, "wiki/areas"), { recursive: true });
    const fullPath = join(wiki, oversizedPath);
    writeFileSync(fullPath, "");
    truncateSync(fullPath, readCapBytes + 1);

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

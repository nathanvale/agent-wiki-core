import { describe, expect, test } from "bun:test";
import {
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, join, relative } from "node:path";
import {
  checkRecordId,
  noteNameFromTitle,
  noteTitle,
  recordIdFromTitle,
} from "agent-wiki-core/note-name";
import { obsidianNoteSurface, parseNote } from "agent-wiki-core/notes";
import type {
  NoteSurfaceFactory,
  RecordListEntry,
  SurfaceMount,
} from "agent-wiki-core/notes";
import { parseJsonRecord } from "./support/json.ts";
import { personNoteWikiRoot } from "./support/person-note.ts";
import { testFolder } from "./support/test-folder.ts";

const fixturesRoot = join(import.meta.dir, "fixtures");

function collectMarkdownFiles(directory: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectMarkdownFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      results.push(fullPath);
    }
  }
  return results.toSorted();
}

function nextRandom(state: { value: number }): number {
  state.value = (Math.imul(state.value, 1664525) + 1013904223) >>> 0;
  return state.value;
}

function randomText(
  state: { value: number },
  alphabet: readonly string[],
  maxLength: number,
): string {
  const length = nextRandom(state) % maxLength;
  let text = "";
  for (let index = 0; index < length; index += 1) {
    text += alphabet[nextRandom(state) % alphabet.length] ?? "";
  }
  return text;
}

function surfaceFactoryFromEntries(
  entries: readonly RecordListEntry[],
): NoteSurfaceFactory {
  return (mount) => ({
    ...obsidianNoteSurface(mount),
    async *list() {
      await Promise.resolve();
      for (const entry of entries) {
        yield entry;
      }
    },
  });
}

describe("recordIdFromTitle", () => {
  test("forms literal record IDs across accents, punctuation, digits, spaces and family forms", () => {
    const cases: readonly (readonly [string, string, string, string])[] = [
      ["plain two-word name", "person", "Ada Mercer", "person_ada_mercer"],
      ["single-word name", "person", "Bea", "person_bea"],
      [
        "accents and punctuation",
        "project",
        "Café — 2026 Plan!",
        "project_cafe_2026_plan",
      ],
      [
        "composed and decomposed accents",
        "person",
        "Jose\u0301 Garc\u00eda",
        "person_jose_garcia",
      ],
      [
        "ampersand and straight apostrophe",
        "project",
        "Ada & Charles's Engine",
        "project_ada_charles_s_engine",
      ],
      [
        "hyphenated name with curly apostrophe",
        "person",
        "Anne-Marie O\u2019Connor",
        "person_anne_marie_o_connor",
      ],
      ["digits only title", "research", "2026 Q4", "research_2026_q4"],
      [
        "leading and trailing spaces and punctuation",
        "person",
        "   ...Sam Okafor!!!   ",
        "person_sam_okafor",
      ],
      [
        "consecutive separators collapse to one underscore",
        "project",
        "Alpha --- Beta___Gamma / Delta",
        "project_alpha_beta_gamma_delta",
      ],
      [
        "hyphenated family name normalises to snake case",
        "research-note",
        "API v2",
        "research_note_api_v2",
      ],
      [
        "plain family name collides with hyphenated family when tokens match",
        "research",
        "Note API v2",
        "research_note_api_v2",
      ],
      [
        "mixed-case accented family name with spaces normalises",
        "  Book Note (Café) ",
        "Deep Modules",
        "book_note_cafe_deep_modules",
      ],
    ];

    for (const [label, family, title, expected] of cases) {
      expect(recordIdFromTitle({ family, title }), label).toEqual({
        ok: true,
        recordId: expected,
      });
    }
  });

  test("refuses titles that hold no letter or digit after normalisation", () => {
    const emptyTitles = [
      "",
      "   ",
      "\t\n",
      "---",
      "!!! ???",
      "\u2014\u2019&",
      "\u0301\u0308",
    ];
    for (const title of emptyTitles) {
      const outcome = recordIdFromTitle({ family: "person", title });
      expect(outcome.ok, `title=${JSON.stringify(title)}`).toBe(false);
      if (!outcome.ok) {
        expect(outcome.kind).toBe("empty-title");
        expect(outcome.detail).toContain("Repair:");
      }
    }
  });

  test("refuses family names that hold no letter or digit after normalisation", () => {
    const emptyFamilies = ["", "   ", "---", "!!!", "\u0301"];
    for (const family of emptyFamilies) {
      const outcome = recordIdFromTitle({ family, title: "Ada Mercer" });
      expect(outcome.ok, `family=${JSON.stringify(family)}`).toBe(false);
      if (!outcome.ok) {
        expect(outcome.kind).toBe("empty-family");
        expect(outcome.detail).toContain("Repair:");
      }
    }
  });

  test("generated property test: every formed ID is valid snake_case and agrees with noteNameFromTitle", () => {
    const alphabet = [
      "a",
      "Z",
      "0",
      "9",
      "é",
      "e\u0301",
      "ñ",
      " ",
      "-",
      "_",
      "'",
      "\u2019",
      "&",
      "/",
      "!",
      "—",
    ];
    const state = { value: 2472026 };
    const snakePattern = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;
    let formedCount = 0;
    let refusedCount = 0;

    for (let trial = 0; trial < 200; trial += 1) {
      const family = randomText(state, alphabet, 10);
      const title = randomText(state, alphabet, 24);
      const expectedFamily = noteNameFromTitle(family).replaceAll("-", "_");
      const expectedTitle = noteNameFromTitle(title).replaceAll("-", "_");
      const outcome = recordIdFromTitle({ family, title });

      if (expectedFamily === "" || expectedTitle === "") {
        refusedCount += 1;
        expect(outcome.ok).toBe(false);
        if (!outcome.ok) {
          expect(outcome.kind).toBe(
            expectedFamily === "" ? "empty-family" : "empty-title",
          );
        }
        continue;
      }

      formedCount += 1;
      expect(outcome).toEqual({
        ok: true,
        recordId: `${expectedFamily}_${expectedTitle}`,
      });
      if (outcome.ok) {
        expect(outcome.recordId).toMatch(snakePattern);
      }
    }

    expect(formedCount).toBeGreaterThan(50);
    expect(refusedCount).toBeGreaterThan(10);
  });

  test("external proof: reproduces every committed record_id across tests/fixtures", () => {
    const fixtureFiles = collectMarkdownFiles(fixturesRoot);
    const checked: {
      readonly path: string;
      readonly expected: string;
      readonly actual: string;
    }[] = [];

    for (const fullPath of fixtureFiles) {
      const relativePath = relative(fixturesRoot, fullPath);
      const raw = readFileSync(fullPath, "utf8");
      const note = parseNote(relativePath, raw);
      if (note.recordId === null) continue;
      expect(note.family, relativePath).not.toBeNull();
      if (note.family === null) continue;

      const title =
        noteTitle(note) ?? basename(relativePath, ".md").replaceAll("-", " ");
      const formed = recordIdFromTitle({ family: note.family, title });
      expect(formed.ok, relativePath).toBe(true);
      if (!formed.ok) continue;
      checked.push({
        path: relativePath,
        expected: note.recordId,
        actual: formed.recordId,
      });
    }

    expect(checked.length).toBe(6);
    for (const row of checked) {
      expect(row.actual, row.path).toBe(row.expected);
    }
  });
});

describe("checkRecordId", () => {
  test("reports held with the holder path and free for an unused ID across the fixture wiki", async () => {
    const held: readonly {
      readonly recordId: string;
      readonly path: string;
    }[] = [
      { recordId: "person_ada_mercer", path: "wiki/people/ada-mercer.md" },
      {
        recordId: "person_clara_holloway",
        path: "wiki/people/clara-holloway.md",
      },
      { recordId: "person_sam_okafor", path: "wiki/people/sam-okafor.md" },
      { recordId: "person_bea", path: "wiki/people/bea.md" },
    ];
    for (const row of held) {
      expect(
        await checkRecordId({
          wikiRoot: personNoteWikiRoot,
          recordId: row.recordId,
        }),
      ).toEqual({ kind: "held", path: row.path });
    }
    expect(
      await checkRecordId({
        wikiRoot: personNoteWikiRoot,
        recordId: "person_grace_hopper",
      }),
    ).toEqual({ kind: "free" });
  });

  test("finds a record held in every family declared in family-table.json without a caller family list", async () => {
    const tempRoot = testFolder("wcore-247f.");
    try {
      const wikiCopy = join(tempRoot, "wiki");
      cpSync(personNoteWikiRoot, wikiCopy, { recursive: true });
      const tablePath = join(wikiCopy, "family-table.json");
      const rawTable = parseJsonRecord(
        readFileSync(tablePath, "utf8"),
        tablePath,
      );
      const rawFamilies = rawTable["families"];
      if (!Array.isArray(rawFamilies)) {
        throw new Error("Expected fixture family-table.json to have families.");
      }
      const existingFamilies: readonly unknown[] = rawFamilies;
      const extendedTable = {
        ...rawTable,
        families: [
          ...existingFamilies,
          {
            family: "project",
            folder: "wiki/projects/",
            recordIdRequired: true,
            familyFields: [],
            headings: [],
          },
        ],
      };
      writeFileSync(tablePath, `${JSON.stringify(extendedTable, null, 2)}\n`);
      mkdirSync(join(wikiCopy, "wiki/projects"), { recursive: true });
      writeFileSync(
        join(wikiCopy, "wiki/projects/engine.md"),
        [
          "---",
          "tags: [wiki]",
          "family: project",
          "record_id: project_engine",
          "summary: Engine project.",
          "created: 2026-01-01",
          "---",
          "",
          "# Engine",
          "",
        ].join("\n"),
      );

      const seenMounts: SurfaceMount[] = [];
      const trackingSurface: NoteSurfaceFactory = (mount) => {
        seenMounts.push(mount);
        return obsidianNoteSurface(mount);
      };

      expect(
        await checkRecordId({
          wikiRoot: wikiCopy,
          recordId: "project_engine",
          noteSurface: trackingSurface,
        }),
      ).toEqual({
        kind: "held",
        path: "wiki/projects/engine.md",
      });
      expect(
        await checkRecordId({
          wikiRoot: wikiCopy,
          recordId: "person_ada_mercer",
          noteSurface: trackingSurface,
        }),
      ).toEqual({
        kind: "held",
        path: "wiki/people/ada-mercer.md",
      });
      expect(
        await checkRecordId({
          wikiRoot: wikiCopy,
          recordId: "project_unused",
          noteSurface: trackingSurface,
        }),
      ).toEqual({
        kind: "free",
      });
      expect(seenMounts.map((mount) => mount.families)).toEqual([
        ["person", "project"],
        ["person", "project"],
        ["person", "project"],
      ]);
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  test("reports shared without paths when two notes in a wiki carry the same record_id", async () => {
    const tempRoot = testFolder("wcore-247f.");
    try {
      const wikiCopy = join(tempRoot, "wiki");
      cpSync(personNoteWikiRoot, wikiCopy, { recursive: true });
      const adaPath = join(wikiCopy, "wiki/people/ada-mercer.md");
      const duplicatePath = join(wikiCopy, "wiki/people/ada-duplicate.md");
      writeFileSync(duplicatePath, readFileSync(adaPath, "utf8"));

      expect(
        await checkRecordId({
          wikiRoot: wikiCopy,
          recordId: "person_ada_mercer",
        }),
      ).toEqual({
        kind: "shared",
      });
      expect(
        await checkRecordId({
          wikiRoot: wikiCopy,
          recordId: "person_bea",
        }),
      ).toEqual({
        kind: "held",
        path: "wiki/people/bea.md",
      });
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  test("refuses with a Repair sentence when family-table.json is missing or the signal is aborted", async () => {
    const tempRoot = testFolder("wcore-247f.");
    try {
      const missingTable = await checkRecordId({
        wikiRoot: tempRoot,
        recordId: "person_ada_mercer",
      });
      expect(missingTable.kind).toBe("refused");
      if (missingTable.kind === "refused") {
        expect(missingTable.fault.kind).toBe("unavailable");
        expect(missingTable.fault.repair).toContain("Repair:");
      }
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }

    const controller = new AbortController();
    controller.abort();
    const aborted = await checkRecordId({
      wikiRoot: personNoteWikiRoot,
      recordId: "person_ada_mercer",
      signal: controller.signal,
    });
    expect(aborted.kind).toBe("refused");
    if (aborted.kind === "refused") {
      expect(aborted.fault.kind).toBe("unavailable");
      expect(aborted.fault.repair).toContain("Repair:");
    }
  });

  test("surfaces a surface-wide fault and a per-record refusal fault", async () => {
    const surfaceFault = {
      kind: "unavailable" as const,
      repair: "Check the wiki root and try again.",
    };
    const unavailableSurface = surfaceFactoryFromEntries([
      { kind: "refused", recordId: null, fault: surfaceFault },
    ]);
    expect(
      await checkRecordId({
        wikiRoot: personNoteWikiRoot,
        recordId: "person_ada_mercer",
        noteSurface: unavailableSurface,
      }),
    ).toEqual({
      kind: "refused",
      fault: surfaceFault,
    });

    const recordFault = {
      kind: "privacy-refused" as const,
      repair: "Move the strictest note to locked storage.",
    };
    const perRecordRefusedSurface = surfaceFactoryFromEntries([
      { kind: "refused", recordId: "person_ada_mercer", fault: recordFault },
    ]);
    expect(
      await checkRecordId({
        wikiRoot: personNoteWikiRoot,
        recordId: "person_ada_mercer",
        noteSurface: perRecordRefusedSurface,
      }),
    ).toEqual({
      kind: "refused",
      fault: recordFault,
    });
  });
});

import { describe, expect, test } from "bun:test";
import {
  cpSync,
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
import type { NoteSurface, RecordListEntry } from "agent-wiki-core/notes";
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

function surfaceFromEntries(
  entries: readonly RecordListEntry[],
): Pick<NoteSurface, "list"> {
  return {
    async *list() {
      await Promise.resolve();
      for (const entry of entries) {
        yield entry;
      }
    },
  };
}

describe("recordIdFromTitle", () => {
  test("forms literal record IDs across accents, punctuation, digits, spaces and family forms", () => {
    const cases: readonly {
      readonly label: string;
      readonly family: string;
      readonly title: string;
      readonly expected: string;
    }[] = [
      {
        label: "plain two-word name",
        family: "person",
        title: "Ada Mercer",
        expected: "person_ada_mercer",
      },
      {
        label: "single-word name",
        family: "person",
        title: "Bea",
        expected: "person_bea",
      },
      {
        label: "accents and punctuation",
        family: "project",
        title: "Café — 2026 Plan!",
        expected: "project_cafe_2026_plan",
      },
      {
        label: "composed and decomposed accents",
        family: "person",
        title: "Jose\u0301 Garc\u00eda",
        expected: "person_jose_garcia",
      },
      {
        label: "ampersand and straight apostrophe",
        family: "project",
        title: "Ada & Charles's Engine",
        expected: "project_ada_charles_s_engine",
      },
      {
        label: "hyphenated name with curly apostrophe",
        family: "person",
        title: "Anne-Marie O\u2019Connor",
        expected: "person_anne_marie_o_connor",
      },
      {
        label: "digits only title",
        family: "research",
        title: "2026 Q4",
        expected: "research_2026_q4",
      },
      {
        label: "leading and trailing spaces and punctuation",
        family: "person",
        title: "   ...Sam Okafor!!!   ",
        expected: "person_sam_okafor",
      },
      {
        label: "consecutive separators collapse to one underscore",
        family: "project",
        title: "Alpha --- Beta___Gamma / Delta",
        expected: "project_alpha_beta_gamma_delta",
      },
      {
        label: "hyphenated family name normalises to snake case",
        family: "research-note",
        title: "API v2",
        expected: "research_note_api_v2",
      },
      {
        label: "mixed-case accented family name with spaces normalises",
        family: "  Book Note (Café) ",
        title: "Deep Modules",
        expected: "book_note_cafe_deep_modules",
      },
    ];

    for (const row of cases) {
      const outcome = recordIdFromTitle({
        family: row.family,
        title: row.title,
      });
      expect(outcome, row.label).toEqual({
        ok: true,
        recordId: row.expected,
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
  test("reports held with the holder path and free for an unused ID through the fixture wiki surface", async () => {
    const surface = obsidianNoteSurface({
      wikiRoot: personNoteWikiRoot,
      families: ["person"],
    });

    expect(await checkRecordId(surface, "person_ada_mercer")).toEqual({
      kind: "held",
      path: "wiki/people/ada-mercer.md",
    });
    expect(await checkRecordId(surface, "person_clara_holloway")).toEqual({
      kind: "held",
      path: "wiki/people/clara-holloway.md",
    });
    expect(await checkRecordId(surface, "person_sam_okafor")).toEqual({
      kind: "held",
      path: "wiki/people/sam-okafor.md",
    });
    expect(await checkRecordId(surface, "person_bea")).toEqual({
      kind: "held",
      path: "wiki/people/bea.md",
    });
    expect(await checkRecordId(surface, "person_grace_hopper")).toEqual({
      kind: "free",
    });
  });

  test("never reports free when a record is held in a family the caller did not list", async () => {
    const surface = obsidianNoteSurface({
      wikiRoot: personNoteWikiRoot,
      families: [],
    });

    expect(await checkRecordId(surface, "person_ada_mercer")).not.toEqual({
      kind: "free",
    });
  });

  test("reports shared when two notes in a wiki carry the same record_id through obsidianNoteSurface", async () => {
    const tempRoot = testFolder("wcore-247.");
    try {
      const wikiCopy = join(tempRoot, "wiki");
      cpSync(personNoteWikiRoot, wikiCopy, { recursive: true });
      const adaPath = join(wikiCopy, "wiki/people/ada-mercer.md");
      const duplicatePath = join(wikiCopy, "wiki/people/ada-duplicate.md");
      writeFileSync(duplicatePath, readFileSync(adaPath, "utf8"));

      const surface = obsidianNoteSurface({
        wikiRoot: wikiCopy,
        families: ["person"],
      });

      expect(await checkRecordId(surface, "person_ada_mercer")).toEqual({
        kind: "shared",
        paths: [],
      });
      expect(await checkRecordId(surface, "person_bea")).toEqual({
        kind: "held",
        path: "wiki/people/bea.md",
      });
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  test("reports shared with both paths sorted when the surface yields duplicate record entries", async () => {
    const surface = surfaceFromEntries([
      {
        kind: "record",
        recordId: "person_ada_mercer",
        family: "person",
        location: { label: "wiki/people/ada-second.md", href: null },
      },
      {
        kind: "record",
        recordId: "person_ada_mercer",
        family: "person",
        location: { label: "wiki/people/ada-first.md", href: null },
      },
    ]);

    expect(await checkRecordId(surface, "person_ada_mercer")).toEqual({
      kind: "shared",
      paths: ["wiki/people/ada-first.md", "wiki/people/ada-second.md"],
    });
  });

  test("surfaces a surface-wide fault and a per-record refusal fault", async () => {
    const surfaceFault = {
      kind: "unavailable" as const,
      repair: "Check the wiki root and try again.",
    };
    const unavailableSurface = surfaceFromEntries([
      { kind: "refused", recordId: null, fault: surfaceFault },
    ]);
    expect(
      await checkRecordId(unavailableSurface, "person_ada_mercer"),
    ).toEqual({
      kind: "refused",
      fault: surfaceFault,
    });

    const recordFault = {
      kind: "privacy-refused" as const,
      repair: "Move the strictest note to locked storage.",
    };
    const perRecordRefusedSurface = surfaceFromEntries([
      { kind: "refused", recordId: "person_ada_mercer", fault: recordFault },
    ]);
    expect(
      await checkRecordId(perRecordRefusedSurface, "person_ada_mercer"),
    ).toEqual({
      kind: "refused",
      fault: recordFault,
    });
  });
});

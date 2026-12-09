import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  parseJsonRecord,
  readObject,
  readString,
  readStringArray,
} from "./support/json.ts";
import {
  approvedChaptersWithRecalledIdeas,
  collectYamlStringsAndKeys,
  loadArchetypeTable,
  personNoteFiles,
  personNoteWikiRoot,
  readPersonNote,
  recalledIdeasInDraft,
  sampleArchetypeNames,
} from "./support/person-note.ts";

const expectedLensWordingOracle =
  "Use the lens of <BOOK> by <AUTHOR>. First state the book's three core ideas in one line each, then apply them.";

const expectedDashboardViewsOracle: readonly string[] = [
  "Seeing soon",
  "Chapters to close",
  "Quiet on record",
];

function allowedPersonPropertiesFromTable(): Set<string> {
  const familyTable = parseJsonRecord(
    readFileSync(join(personNoteWikiRoot, "family-table.json"), "utf8"),
    "family-table.json",
  );
  const families = familyTable["families"];
  expect(Array.isArray(families)).toBe(true);
  const personFamily = Array.isArray(families)
    ? readObject(families[0], "families[0]", (record) => record)
    : {};
  const rawFamilyFields = personFamily["familyFields"];
  const allowed = new Set<string>(["family"]);
  if (Array.isArray(rawFamilyFields)) {
    for (const field of rawFamilyFields) {
      const record = readObject(field, "familyField", (entry) => entry);
      allowed.add(readString(record["name"], "familyField.name"));
    }
  }
  const archetypeTable = loadArchetypeTable();
  for (const entry of Object.values(archetypeTable.archetypes)) {
    for (const field of entry.fields ?? []) {
      allowed.add(field.name);
    }
  }
  return allowed;
}

function isAllowedDashboardColumn(
  column: string,
  allowedNoteProperties: ReadonlySet<string>,
  allowedFormulaNames: ReadonlySet<string>,
  allowedFileProps: ReadonlySet<string>,
): boolean {
  if (column.startsWith("file.")) {
    return allowedFileProps.has(column.slice("file.".length));
  }
  if (column.startsWith("formula.")) {
    return allowedFormulaNames.has(column.slice("formula.".length));
  }
  if (column.startsWith("note.")) {
    return allowedNoteProperties.has(column.slice("note.".length));
  }
  return allowedNoteProperties.has(column);
}

function assertDashboardViews(
  rawViews: unknown,
  allowedNoteProperties: ReadonlySet<string>,
  allowedFormulaNames: ReadonlySet<string>,
  allowedFileProps: ReadonlySet<string>,
): void {
  expect(Array.isArray(rawViews)).toBe(true);
  if (!Array.isArray(rawViews)) return;
  const viewNames: string[] = [];
  for (const view of rawViews) {
    const record = readObject(view, "view", (entry) => entry);
    viewNames.push(readString(record["name"], "view.name"));
    for (const column of readStringArray(record["order"], "view.order")) {
      expect(
        isAllowedDashboardColumn(
          column,
          allowedNoteProperties,
          allowedFormulaNames,
          allowedFileProps,
        ),
      ).toBe(true);
    }
    const sort = record["sort"];
    if (!Array.isArray(sort)) continue;
    for (const entry of sort) {
      const sortRecord = readObject(entry, "view.sort", (item) => item);
      expect(
        isAllowedDashboardColumn(
          readString(sortRecord["property"], "view.sort.property"),
          allowedNoteProperties,
          allowedFormulaNames,
          allowedFileProps,
        ),
      ).toBe(true);
    }
  }
  expect(viewNames).toEqual([...expectedDashboardViewsOracle]);
}

function assertDashboardTokenReferences(
  parsedSavedView: Record<string, unknown>,
  allowedNoteProperties: ReadonlySet<string>,
  allowedFormulaNames: ReadonlySet<string>,
  allowedFileProps: ReadonlySet<string>,
): void {
  const tokens: string[] = [];
  collectYamlStringsAndKeys(parsedSavedView, tokens);
  const rules: readonly (readonly [RegExp, ReadonlySet<string>])[] = [
    [/\bnote\.([A-Za-z_][A-Za-z0-9_]*)\b/g, allowedNoteProperties],
    [
      /\bfile\.hasProperty\(\s*"([A-Za-z_][A-Za-z0-9_]*)"\s*\)/g,
      allowedNoteProperties,
    ],
    [/\bfile\.([A-Za-z_][A-Za-z0-9_]*)\b/g, allowedFileProps],
    [/\bformula\.([A-Za-z_][A-Za-z0-9_]*)\b/g, allowedFormulaNames],
  ];
  let checkedReferences = 0;
  for (const token of tokens) {
    for (const [pattern, allowedSet] of rules) {
      for (const match of token.matchAll(pattern)) {
        checkedReferences += 1;
        expect(allowedSet.has(match[1] ?? "")).toBe(true);
      }
    }
  }
  expect(checkedReferences).toBeGreaterThan(0);
}

describe("person-note lens table and People dashboard", () => {
  test("check 7: lens wording b appears once, lenses name book and author, recalled ideas only on draft", () => {
    const rawTable = readFileSync(
      join(personNoteWikiRoot, "archetypes.json"),
      "utf8",
    );
    expect(rawTable.split(expectedLensWordingOracle).length - 1).toBe(1);

    const archetypeTable = loadArchetypeTable();
    expect(archetypeTable.lensWording).toBe(expectedLensWordingOracle);
    expect(archetypeTable.relationshipDefaults).toEqual({
      mum: ["parent"],
      dad: ["parent"],
      partner: ["partner"],
      friend: ["friend"],
      colleague: ["work"],
    });
    expect(Object.keys(archetypeTable.archetypes)).toEqual([
      ...sampleArchetypeNames,
    ]);
    let lensCount = 0;
    for (const entry of Object.values(archetypeTable.archetypes)) {
      if (entry.lens !== undefined) {
        lensCount += 1;
        expect(entry.lens.book.trim().length).toBeGreaterThan(0);
        expect(entry.lens.author.trim().length).toBeGreaterThan(0);
      }
    }
    expect(lensCount).toBe(sampleArchetypeNames.length);

    const partnerText = readPersonNote(personNoteFiles.partner);
    expect(recalledIdeasInDraft(partnerText)).toHaveLength(3);

    for (const relativePath of Object.values(personNoteFiles)) {
      expect(
        approvedChaptersWithRecalledIdeas(readPersonNote(relativePath)),
      ).toEqual([]);
    }

    const plantedFault = partnerText.replace(
      "> [!success]- 2026-10 October · Keeping Friday nights quiet\n> 1 to 31 Oct 2026 · 21 written exchanges, 5 calendar items, 1 reflection · approved by owner on 2 Nov 2026.",
      "> [!success]- 2026-10 October · Keeping Friday nights quiet\n> 1 to 31 Oct 2026 · 21 written exchanges, 5 calendar items, 1 reflection · approved by owner on 2 Nov 2026.\n> Recalled ideas: One; two; three.",
    );
    expect(approvedChaptersWithRecalledIdeas(plantedFault)).toEqual([
      "2026-10 October · Keeping Friday nights quiet",
    ]);
  });

  test("check 8: People dashboard filters on person and people folder, has three views and allowed properties only", () => {
    const allowedNoteProperties = allowedPersonPropertiesFromTable();
    const rawSavedView = readFileSync(
      join(personNoteWikiRoot, "saved-views/people.base"),
      "utf8",
    );
    const parsedSavedView = readObject(
      Bun.YAML.parse(rawSavedView),
      "people.base",
      (record) => record,
    );
    const filters = readObject(
      parsedSavedView["filters"],
      "people.base.filters",
      (record) => record,
    );
    const andFilters = readStringArray(
      filters["and"],
      "people.base.filters.and",
    );
    expect(andFilters).toContain('file.inFolder("wiki/people")');
    expect(andFilters).toContain('note.family == "person"');

    const formulas = readObject(
      parsedSavedView["formulas"],
      "people.base.formulas",
      (record) => record,
    );
    const allowedFormulaNames = new Set(Object.keys(formulas));
    const allowedFileProps = new Set(["name", "inFolder", "hasProperty"]);

    assertDashboardViews(
      parsedSavedView["views"],
      allowedNoteProperties,
      allowedFormulaNames,
      allowedFileProps,
    );
    assertDashboardTokenReferences(
      parsedSavedView,
      allowedNoteProperties,
      allowedFormulaNames,
      allowedFileProps,
    );
  });
});

import { describe, expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { familyTableFrom } from "../src/family-table/rules.ts";
import { loadCoreExamples } from "../src/family/examples.ts";
import { readFamilyTable } from "../src/shared/family-table.ts";
import { testFolder } from "./support/test-folder.ts";

const validEmoji = "\uD83D\uDE00";
const validFingerprint = `sha256:${"a".repeat(64)}`;

type RawFamilyTable = {
  familyHeader: string;
  undeclaredFolders: string;
  baseTag: string | null;
  discoveryTags: string[] | null;
  tagLimit: number | null;
  summaryRequired: boolean;
  summaryMaxLength: number | null;
  createdRequired: boolean;
  noteNames: string;
  uniqueNoteNames: boolean;
  unfiledFolder: string | null;
  familyFreeFolders: string[];
  reservedFamilies: Record<string, string>;
  renames: { kind: string; from: string; to: string }[];
  families: {
    family: string;
    folder: string;
    noteNames: string;
    familyFields: {
      name: string;
      value: string;
      valueType: string;
      required: boolean;
      values: string[];
      pattern: string;
      writer: string;
    }[];
    headings: {
      name: string;
      hint: string;
      optional: boolean;
    }[];
    variants: {
      name: string;
      headings: {
        name: string;
        hint: string;
      }[];
    }[];
    example: {
      name: string;
      variants: string[];
      fingerprint: string;
    };
  }[];
};

function fullValidTable(): RawFamilyTable {
  return {
    familyHeader: "from-folder",
    undeclaredFolders: "family-free",
    baseTag: "example-wiki",
    discoveryTags: ["travel", "home"],
    tagLimit: 2,
    summaryRequired: false,
    summaryMaxLength: 200,
    createdRequired: false,
    noteNames: "dated-title",
    uniqueNoteNames: false,
    unfiledFolder: "wiki/inbox/",
    familyFreeFolders: ["wiki/archive/"],
    reservedFamilies: { "wiki/areas/": "area" },
    renames: [{ kind: "family", from: "trip", to: "project" }],
    families: [
      {
        family: "project",
        folder: "wiki/projects/",
        noteNames: "any",
        familyFields: [
          {
            name: "status",
            value: "seed",
            valueType: "text",
            required: true,
            values: ["seed", "active"],
            pattern: "^[a-z]+$",
            writer: "note create",
          },
        ],
        headings: [
          {
            name: "Purpose",
            hint: "Why this project matters.",
            optional: false,
          },
        ],
        variants: [
          {
            name: "personal",
            headings: [
              {
                name: "Notes",
                hint: "Personal notes.",
              },
            ],
          },
        ],
        example: {
          name: "project",
          variants: ["personal"],
          fingerprint: validFingerprint,
        },
      },
    ],
  };
}

type TableStringFieldCase = {
  readonly path: string;
  readonly inject: (table: RawFamilyTable, bad: string) => void;
};

const tableStringFieldCases: readonly TableStringFieldCase[] = [
  {
    path: "familyHeader",
    inject: (table, bad) => {
      table.familyHeader = bad;
    },
  },
  {
    path: "undeclaredFolders",
    inject: (table, bad) => {
      table.undeclaredFolders = bad;
    },
  },
  {
    path: "noteNames",
    inject: (table, bad) => {
      table.noteNames = bad;
    },
  },
  {
    path: "baseTag",
    inject: (table, bad) => {
      table.baseTag = bad;
    },
  },
  {
    path: "discoveryTags[0]",
    inject: (table, bad) => {
      table.discoveryTags = [bad, "home"];
    },
  },
  {
    path: "unfiledFolder",
    inject: (table, bad) => {
      table.unfiledFolder = bad;
    },
  },
  {
    path: "familyFreeFolders[0]",
    inject: (table, bad) => {
      table.familyFreeFolders = [bad];
    },
  },
  {
    path: "reservedFamilies",
    inject: (table, bad) => {
      table.reservedFamilies = { [bad]: "area" };
    },
  },
  {
    path: "reservedFamilies.wiki/areas/",
    inject: (table, bad) => {
      table.reservedFamilies = { "wiki/areas/": bad };
    },
  },
  {
    path: "renames[0].kind",
    inject: (table, bad) => {
      const rename = table.renames[0];
      if (rename !== undefined) rename.kind = bad;
    },
  },
  {
    path: "renames[0].from",
    inject: (table, bad) => {
      const rename = table.renames[0];
      if (rename !== undefined) rename.from = bad;
    },
  },
  {
    path: "renames[0].to",
    inject: (table, bad) => {
      const rename = table.renames[0];
      if (rename !== undefined) rename.to = bad;
    },
  },
  {
    path: "families[0].family",
    inject: (table, bad) => {
      const family = table.families[0];
      if (family !== undefined) family.family = bad;
    },
  },
  {
    path: "families[0].folder",
    inject: (table, bad) => {
      const family = table.families[0];
      if (family !== undefined) family.folder = bad;
    },
  },
  {
    path: "families[0].noteNames",
    inject: (table, bad) => {
      const family = table.families[0];
      if (family !== undefined) family.noteNames = bad;
    },
  },
  {
    path: "families[0].familyFields[0].name",
    inject: (table, bad) => {
      const field = table.families[0]?.familyFields[0];
      if (field !== undefined) field.name = bad;
    },
  },
  {
    path: "families[0].familyFields[0].value",
    inject: (table, bad) => {
      const field = table.families[0]?.familyFields[0];
      if (field !== undefined) field.value = bad;
    },
  },
  {
    path: "families[0].familyFields[0].valueType",
    inject: (table, bad) => {
      const field = table.families[0]?.familyFields[0];
      if (field !== undefined) field.valueType = bad;
    },
  },
  {
    path: "families[0].familyFields[0].values[0]",
    inject: (table, bad) => {
      const field = table.families[0]?.familyFields[0];
      if (field !== undefined) field.values = [bad, "active"];
    },
  },
  {
    path: "families[0].familyFields[0].pattern",
    inject: (table, bad) => {
      const field = table.families[0]?.familyFields[0];
      if (field !== undefined) field.pattern = bad;
    },
  },
  {
    path: "families[0].familyFields[0].writer",
    inject: (table, bad) => {
      const field = table.families[0]?.familyFields[0];
      if (field !== undefined) field.writer = bad;
    },
  },
  {
    path: "families[0].headings[0].name",
    inject: (table, bad) => {
      const heading = table.families[0]?.headings[0];
      if (heading !== undefined) heading.name = bad;
    },
  },
  {
    path: "families[0].headings[0].hint",
    inject: (table, bad) => {
      const heading = table.families[0]?.headings[0];
      if (heading !== undefined) heading.hint = bad;
    },
  },
  {
    path: "families[0].variants[0].name",
    inject: (table, bad) => {
      const variant = table.families[0]?.variants[0];
      if (variant !== undefined) variant.name = bad;
    },
  },
  {
    path: "families[0].variants[0].headings[0].name",
    inject: (table, bad) => {
      const heading = table.families[0]?.variants[0]?.headings[0];
      if (heading !== undefined) heading.name = bad;
    },
  },
  {
    path: "families[0].variants[0].headings[0].hint",
    inject: (table, bad) => {
      const heading = table.families[0]?.variants[0]?.headings[0];
      if (heading !== undefined) heading.hint = bad;
    },
  },
  {
    path: "families[0].example.name",
    inject: (table, bad) => {
      const example = table.families[0]?.example;
      if (example !== undefined) example.name = bad;
    },
  },
  {
    path: "families[0].example.variants[0]",
    inject: (table, bad) => {
      const example = table.families[0]?.example;
      if (example !== undefined) example.variants = [bad];
    },
  },
  {
    path: "families[0].example.fingerprint",
    inject: (table, bad) => {
      const example = table.families[0]?.example;
      if (example !== undefined) example.fingerprint = bad;
    },
  },
];

const loneSurrogateSamples: readonly (readonly [string, string])[] = [
  ["lone high surrogate at end", "bad\uD800"],
  ["lone high surrogate at start", "\uDBFFbad"],
  ["lone low surrogate in middle", "a\uDC00b"],
  ["lone low surrogate at end", "bad\uDFFF"],
  ["reversed surrogate pair", "\uDC00\uD800"],
  ["lone high before valid pair", `\uD800${validEmoji}`],
  ["valid pair before lone low", `${validEmoji}\uDC00`],
];

function assertLoneSurrogateRefusal(
  detail: string,
  expectedPath: string,
  badValue: string,
): void {
  expect(detail).toContain(expectedPath);
  expect(detail).toContain("lone surrogate");
  expect(detail).toContain("Repair:");
  expect(detail).not.toContain(badValue);
}

describe("family table lone surrogate refusal", () => {
  test("positive control: full base table and valid surrogate pair in heading name are accepted", () => {
    const base = fullValidTable();
    expect(familyTableFrom(base).ok).toBe(true);

    const withEmoji = fullValidTable();
    const heading = withEmoji.families[0]?.headings[0];
    if (heading !== undefined) {
      heading.name = `Notes ${validEmoji}`;
      heading.hint = `Context ${validEmoji}`;
    }

    const parsed = familyTableFrom(withEmoji);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.table.families[0]?.headings[0]?.name).toBe(
        `Notes ${validEmoji}`,
      );
    }

    const workspace = testFolder("family-table-surrogate-positive-");
    try {
      const rawJson = JSON.stringify(withEmoji);
      writeFileSync(join(workspace, "family-table.json"), rawJson, "utf8");
      const fromReader = readFamilyTable(workspace);
      expect(fromReader.ok).toBe(true);
      if (fromReader.ok) {
        expect(fromReader.table.families[0]?.headings[0]?.name).toBe(
          `Notes ${validEmoji}`,
        );
      }

      const examplesPath = join(workspace, "examples.json");
      writeFileSync(examplesPath, rawJson, "utf8");
      const fromExamples = loadCoreExamples(examplesPath);
      expect(fromExamples.ok).toBe(true);
      if (fromExamples.ok) {
        expect(fromExamples.families[0]?.headings[0]?.name).toBe(
          `Notes ${validEmoji}`,
        );
      }
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  test("generated class: every string field in the family table refuses a lone surrogate without echoing the value", () => {
    expect(tableStringFieldCases).toHaveLength(29);
    for (const [index, fieldCase] of tableStringFieldCases.entries()) {
      const sample =
        loneSurrogateSamples[index % loneSurrogateSamples.length]?.[1] ??
        "bad\uD800";
      const table = fullValidTable();
      fieldCase.inject(table, sample);
      const result = familyTableFrom(table);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        assertLoneSurrogateRefusal(result.detail, fieldCase.path, sample);
      }
    }
  });

  test.each(loneSurrogateSamples)(
    "refuses %s in readFamilyTable and loadCoreExamples without echoing the value",
    (_label, badValue) => {
      const table = fullValidTable();
      const heading = table.families[0]?.headings[0];
      if (heading !== undefined) {
        heading.name = badValue;
      }

      const workspace = testFolder("family-table-surrogate-readers-");
      try {
        const rawJson = JSON.stringify(table);
        writeFileSync(join(workspace, "family-table.json"), rawJson, "utf8");
        const fromReader = readFamilyTable(workspace);
        expect(fromReader.ok).toBe(false);
        if (!fromReader.ok) {
          assertLoneSurrogateRefusal(
            fromReader.detail,
            "families[0].headings[0].name",
            badValue,
          );
        }

        const examplesPath = join(workspace, "examples.json");
        writeFileSync(examplesPath, rawJson, "utf8");
        const fromExamples = loadCoreExamples(examplesPath);
        expect(fromExamples.ok).toBe(false);
        if (!fromExamples.ok) {
          expect(fromExamples.message).toContain(examplesPath);
          assertLoneSurrogateRefusal(
            fromExamples.message,
            "families[0].headings[0].name",
            badValue,
          );
        }
      } finally {
        rmSync(workspace, { recursive: true, force: true });
      }
    },
  );
});

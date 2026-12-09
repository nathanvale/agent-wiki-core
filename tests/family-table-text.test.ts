import { describe, expect, test } from "bun:test";
import {
  linkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { familyTableFrom } from "../src/family-table/rules.ts";
import { loadCoreExamples } from "../src/family/examples.ts";
import {
  readArchetypeTable,
  readFamilyTable,
} from "../src/shared/family-table.ts";
import { testFolder } from "./support/test-folder.ts";

const validEmoji = "\uD83D\uDE00";
const validFingerprint = `sha256:${"a".repeat(64)}`;

function fullValidTable() {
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

type PathSegment = string | number;

type WalkedTarget =
  | { readonly kind: "value"; readonly segment: PathSegment }
  | { readonly kind: "key"; readonly originalKey: string };

type WalkedCase = {
  readonly title: string;
  readonly expectedPath: string;
  readonly parentSegments: readonly PathSegment[];
  readonly target: WalkedTarget;
};

function formatPath(segments: readonly PathSegment[]): string {
  let formatted = "";
  for (const segment of segments) {
    if (typeof segment === "number") {
      formatted += `[${String(segment)}]`;
    } else {
      formatted = formatted === "" ? segment : `${formatted}.${segment}`;
    }
  }
  return formatted;
}

function collectArrayCases(
  items: readonly unknown[],
  segments: readonly PathSegment[],
): WalkedCase[] {
  const cases: WalkedCase[] = [];
  for (let index = 0; index < items.length; index += 1) {
    const item: unknown = items[index];
    const itemSegments = [...segments, index];
    if (typeof item === "string") {
      const path = formatPath(itemSegments);
      cases.push({
        title: `value at ${path}`,
        expectedPath: path,
        parentSegments: segments,
        target: { kind: "value", segment: index },
      });
    } else {
      cases.push(...collectWalkedCases(item, itemSegments));
    }
  }
  return cases;
}

function collectObjectCases(
  record: object,
  segments: readonly PathSegment[],
): WalkedCase[] {
  const cases: WalkedCase[] = [];
  const parentPath = formatPath(segments);
  const expectedKeyPath = parentPath === "" ? "family-table" : parentPath;
  for (const [key, value] of Object.entries(record)) {
    cases.push({
      title: `key "${key}" at ${expectedKeyPath}`,
      expectedPath: expectedKeyPath,
      parentSegments: segments,
      target: { kind: "key", originalKey: key },
    });
    const childSegments = [...segments, key];
    if (typeof value === "string") {
      const path = formatPath(childSegments);
      cases.push({
        title: `value at ${path}`,
        expectedPath: path,
        parentSegments: segments,
        target: { kind: "value", segment: key },
      });
    } else {
      cases.push(...collectWalkedCases(value, childSegments));
    }
  }
  return cases;
}

function collectWalkedCases(
  node: unknown,
  segments: readonly PathSegment[] = [],
): WalkedCase[] {
  if (Array.isArray(node)) return collectArrayCases(node, segments);
  const record = plainObjectOf(node);
  if (record !== null) return collectObjectCases(record, segments);
  return [];
}

function plainObjectOf(value: unknown): object | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value
    : null;
}

function updateAtPath(
  node: unknown,
  segments: readonly PathSegment[],
  updateLeaf: (leaf: unknown) => unknown,
): unknown {
  if (segments.length === 0) return updateLeaf(node);
  const [head, ...rest] = segments;
  if (typeof head === "number" && Array.isArray(node)) {
    return node.map((item: unknown, index) =>
      index === head ? updateAtPath(item, rest, updateLeaf) : item,
    );
  }
  const objectNode = plainObjectOf(node);
  if (typeof head === "string" && objectNode !== null) {
    return Object.fromEntries(
      Object.entries(objectNode).map(([key, value]) => [
        key,
        key === head ? updateAtPath(value, rest, updateLeaf) : value,
      ]),
    );
  }
  throw new Error(`Could not walk segment ${String(head)}.`);
}

function replaceAtPath(
  node: unknown,
  segments: readonly PathSegment[],
  target: WalkedTarget,
  badValue: string,
): unknown {
  return updateAtPath(node, segments, (leaf) => {
    const objectLeaf = plainObjectOf(leaf);
    if (target.kind === "value") {
      if (typeof target.segment === "number" && Array.isArray(leaf)) {
        return leaf.map((item: unknown, index) =>
          index === target.segment ? badValue : item,
        );
      }
      if (typeof target.segment === "string" && objectLeaf !== null) {
        return Object.fromEntries(
          Object.entries(objectLeaf).map(([key, value]) => [
            key,
            key === target.segment ? badValue : value,
          ]),
        );
      }
      throw new Error(
        `Could not replace value at segment ${String(target.segment)}.`,
      );
    }
    if (objectLeaf !== null) {
      return Object.fromEntries(
        Object.entries(objectLeaf).map(([key, value]) => [
          key === target.originalKey ? badValue : key,
          value,
        ]),
      );
    }
    throw new Error(`Could not replace key "${target.originalKey}".`);
  });
}

function addUnknownKeyAtPath(
  node: unknown,
  segments: readonly PathSegment[],
  unknownKey: string,
): unknown {
  return updateAtPath(node, segments, (leaf) => {
    const objectLeaf = plainObjectOf(leaf);
    if (objectLeaf === null) {
      throw new Error("Target node for unknown key must be an object.");
    }
    return {
      ...Object.fromEntries(Object.entries(objectLeaf)),
      [unknownKey]: "ignored",
    };
  });
}

const walkedCases = collectWalkedCases(fullValidTable());

const unknownKeyValue = "x\uD800";

const unknownKeyCases: readonly (readonly [
  string,
  string,
  readonly PathSegment[],
])[] = [
  ["root", "family-table", []],
  ["families[0]", "families[0]", ["families", 0]],
  ["heading", "families[0].headings[0]", ["families", 0, "headings", 0]],
  ["variant", "families[0].variants[0]", ["families", 0, "variants", 0]],
  ["example", "families[0].example", ["families", 0, "example"]],
  [
    "familyFields[0]",
    "families[0].familyFields[0]",
    ["families", 0, "familyFields", 0],
  ],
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
  expect(detail.isWellFormed()).toBe(true);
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

    const wikiRoot = testFolder("family-table-surrogate-positive-");
    try {
      const rawJson = JSON.stringify(withEmoji);
      writeFileSync(join(wikiRoot, "family-table.json"), rawJson, "utf8");
      const fromReader = readFamilyTable(wikiRoot);
      expect(fromReader.ok).toBe(true);
      if (fromReader.ok) {
        expect(fromReader.table.families[0]?.headings[0]?.name).toBe(
          `Notes ${validEmoji}`,
        );
      }

      const examplesPath = join(wikiRoot, "examples.json");
      writeFileSync(examplesPath, rawJson, "utf8");
      const fromExamples = loadCoreExamples(examplesPath);
      expect(fromExamples.ok).toBe(true);
      if (fromExamples.ok) {
        expect(fromExamples.families[0]?.headings[0]?.name).toBe(
          `Notes ${validEmoji}`,
        );
      }
    } finally {
      rmSync(wikiRoot, { recursive: true, force: true });
    }
  });

  test("walked family table derives at least 29 string value and key cases", () => {
    expect(walkedCases.length).toBeGreaterThanOrEqual(29);
  });

  test.each(
    walkedCases.map((entry, index) => [entry.title, entry, index] as const),
  )(
    "generated class: refuses lone surrogate in %s without echoing the value",
    (_title, entry, index) => {
      const sample =
        loneSurrogateSamples[index % loneSurrogateSamples.length]?.[1] ??
        "bad\uD800";
      const mutated = replaceAtPath(
        fullValidTable(),
        entry.parentSegments,
        entry.target,
        sample,
      );
      const result = familyTableFrom(mutated);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        assertLoneSurrogateRefusal(result.detail, entry.expectedPath, sample);
      }
    },
  );

  test.each(unknownKeyCases)(
    "refuses unknown key with lone surrogate in %s without echoing the key",
    (_label, expectedPath, segments) => {
      const mutated = addUnknownKeyAtPath(
        fullValidTable(),
        segments,
        unknownKeyValue,
      );
      const result = familyTableFrom(mutated);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        assertLoneSurrogateRefusal(
          result.detail,
          expectedPath,
          unknownKeyValue,
        );
      }
    },
  );

  test("refuses lone surrogate in archetype field value through readArchetypeTable without echo", () => {
    const wikiRoot = testFolder("archetype-fields-surrogate-");
    try {
      const rawArchetypes = `{"formatVersion":1,"relationshipDefaults":{"friend":["mentor"]},"archetypes":{"mentor":{"version":1,"about":"Guidance.","privacyLevel":"normal","sections":[],"kinds":[],"questions":[],"fields":[{"name":"context_note","means":${JSON.stringify(unknownKeyValue)},"valueType":"text","required":false,"writer":"owner"}]}}}`;
      writeFileSync(join(wikiRoot, "archetypes.json"), rawArchetypes, "utf8");
      const result = readArchetypeTable(wikiRoot);
      expect(result.kind).toBe("invalid");
      if (result.kind === "invalid") {
        expect(result.findings[0].path).toBe("archetypes.json");
        assertLoneSurrogateRefusal(
          result.findings[0].detail,
          "archetypes.mentor.fields[0].means",
          unknownKeyValue,
        );
      }
    } finally {
      rmSync(wikiRoot, { recursive: true, force: true });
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

      const wikiRoot = testFolder("family-table-surrogate-readers-");
      try {
        const rawJson = JSON.stringify(table);
        writeFileSync(join(wikiRoot, "family-table.json"), rawJson, "utf8");
        const fromReader = readFamilyTable(wikiRoot);
        expect(fromReader.ok).toBe(false);
        if (!fromReader.ok) {
          assertLoneSurrogateRefusal(
            fromReader.detail,
            "families[0].headings[0].name",
            badValue,
          );
        }

        const examplesPath = join(wikiRoot, "examples.json");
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
        rmSync(wikiRoot, { recursive: true, force: true });
      }
    },
  );

  test("loadCoreExamples reads hard-linked examples and refuses oversized or symlinked files with one Repair sentence", () => {
    const dir = testFolder("family-examples-hardlink-");
    try {
      const sourcePath = join(dir, "source.json");
      const hardLinkedPath = join(dir, "families.json");
      const oversizedPath = join(dir, "oversized.json");
      const symlinkPath = join(dir, "linked.json");
      writeFileSync(sourcePath, JSON.stringify(fullValidTable()), "utf8");
      linkSync(sourcePath, hardLinkedPath);
      expect(statSync(hardLinkedPath).nlink).toBeGreaterThanOrEqual(2);

      const fromHardLink = loadCoreExamples(hardLinkedPath);
      expect(fromHardLink.ok).toBe(true);
      if (fromHardLink.ok) {
        expect(fromHardLink.families[0]?.family).toBe("project");
      }

      writeFileSync(oversizedPath, " ".repeat(4 * 1024 * 1024 + 1), "utf8");
      const fromOversized = loadCoreExamples(oversizedPath);
      expect(fromOversized.ok).toBe(false);
      if (!fromOversized.ok) {
        expect(fromOversized.message).toContain("4194304");
        expect(fromOversized.message).toContain("Repair:");
        expect(fromOversized.message.split("Repair:")).toHaveLength(2);
      }

      symlinkSync(sourcePath, symlinkPath);
      const fromSymlink = loadCoreExamples(symlinkPath);
      expect(fromSymlink.ok).toBe(false);
      if (!fromSymlink.ok) {
        expect(fromSymlink.message).toContain("Repair:");
        expect(fromSymlink.message.split("Repair:")).toHaveLength(2);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

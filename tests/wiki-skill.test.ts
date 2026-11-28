import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { familyTableFrom } from "../src/family-table/rules.ts";
import { tableSettingKeys } from "../src/family-table/settings/rules.ts";

const root = join(import.meta.dir, "..");
const fullSkillPath = join(root, "skills", "wiki", "SKILL.md");
const notesAndFamiliesPath = join(
  root,
  "skills",
  "wiki",
  "references",
  "notes-and-families.md",
);
const tableSettingsPath = join(
  root,
  "skills",
  "wiki",
  "references",
  "table-settings.md",
);
const contributingPath = join(root, "docs", "contributing.md");
const shippedPointerPath = join(root, "skills", "wiki", "pointer", "SKILL.md");
const installedFullSkillPath =
  "node_modules/agent-wiki-core/skills/wiki/SKILL.md";
const structuralTableKeys = new Set([
  "unfiledFolder",
  "familyFreeFolders",
  "reservedFamilies",
  "renames",
  "families",
]);

const independentOracleTableSettingDefaults: Readonly<
  Record<string, string | number | boolean | null>
> = {
  familyHeader: "required",
  undeclaredFolders: "finding",
  baseTag: null,
  discoveryTags: null,
  tagLimit: 2,
  summaryRequired: true,
  summaryMaxLength: 200,
  createdRequired: true,
  noteNames: "title",
  uniqueNoteNames: true,
};

type MarkdownTable = {
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
};

function parseTableRow(line: string): readonly string[] {
  return line
    .trim()
    .slice(1, -1)
    .split("|")
    .map((cell) => cell.trim());
}

function sectionLinesUnder(markdown: string, heading: string): string[] {
  const lines = markdown.split("\n");
  const startIndex = lines.findIndex((line) => line.trim() === `## ${heading}`);
  if (startIndex === -1) {
    throw new Error(`Missing heading ## ${heading}`);
  }
  const rest = lines.slice(startIndex + 1);
  const nextHeadingIndex = rest.findIndex((line) => line.startsWith("## "));
  return nextHeadingIndex === -1 ? rest : rest.slice(0, nextHeadingIndex);
}

function markdownTableUnder(markdown: string, heading: string): MarkdownTable {
  const sectionLines = sectionLinesUnder(markdown, heading);
  const headerIndex = sectionLines.findIndex((line) =>
    line.trim().startsWith("|"),
  );
  if (headerIndex === -1) {
    throw new Error(`Missing Markdown table under ## ${heading}`);
  }
  const headers = parseTableRow(sectionLines[headerIndex] ?? "");
  const rows: (readonly string[])[] = [];
  for (const line of sectionLines.slice(headerIndex + 2)) {
    if (!line.trim().startsWith("|")) break;
    rows.push(parseTableRow(line));
  }
  return { headers, rows };
}

type SkillDocument = {
  readonly name: string;
  readonly description: string;
  readonly body: string;
  readonly raw: string;
};

function readSkill(filePath: string): SkillDocument {
  const raw = readFileSync(filePath, "utf8");
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(raw);
  if (match === null) {
    throw new Error(`Missing front matter in ${filePath}`);
  }
  const frontMatter = match[1] ?? "";
  const body = match[2] ?? "";
  const name = /^name:\s*(.+)$/m.exec(frontMatter)?.[1]?.trim() ?? "";
  const description =
    /^description:\s*(.+)$/m.exec(frontMatter)?.[1]?.trim() ?? "";
  return { name, description, body, raw };
}

function numberedSteps(body: string): string[] {
  return body.split("\n").filter((line) => /^\d+\.\s+/.test(line));
}

function namedRoutes(body: string): string[] {
  const found = new Set<string>();
  for (const match of body.matchAll(/`([^`\n]+)`/g)) {
    const token = match[1] ?? "";
    if (token !== "" && !token.startsWith("-")) {
      found.add(token);
    }
  }
  return [...found];
}

function referencedFiles(body: string): string[] {
  const found = new Set<string>();
  for (const match of body.matchAll(/\[[^\]]+\]\((references\/[^)\s]+)\)/g)) {
    const target = match[1] ?? "";
    if (target !== "") {
      found.add(target);
    }
  }
  return [...found];
}

test("the full wiki skill has three numbered steps, routes to notes-and-families and table-settings, and names only note check and family list --wiki", () => {
  const fullSkill = readSkill(fullSkillPath);
  const steps = numberedSteps(fullSkill.body);

  expect(fullSkill.name).toBe("wiki");
  expect(fullSkill.description.length).toBeGreaterThan(0);
  expect(steps.map((step) => step.slice(0, 2))).toEqual(["1.", "2.", "3."]);
  expect(steps[0]).toContain("--help");
  expect(steps[1]).toContain("route");
  expect(steps[1]).toMatch(/stop and report.*missing route/i);
  expect(steps[2]).toContain("note check");
  expect(namedRoutes(fullSkill.body).toSorted()).toEqual([
    "family list --wiki",
    "note check",
  ]);
  expect(referencedFiles(fullSkill.body)).toEqual([
    "references/notes-and-families.md",
    "references/table-settings.md",
  ]);
});

test("the notes-and-families reference covers base fields, required headings, table ownership, family list, tag limit and a worked example", () => {
  const reference = readFileSync(notesAndFamiliesPath, "utf8");

  expect(reference).toContain("family list --wiki");
  expect(reference).toMatch(/base fields?/i);
  expect(reference).toMatch(/required headings?/i);
  expect(reference).toContain("family-table.json");
  expect(reference).toMatch(/tag limit/i);
  for (const field of ["family", "title", "summary", "created", "tags"]) {
    expect(reference).toContain(`\`${field}\``);
  }
  expect(reference).toMatch(/```markdown[\s\S]*?^family:/m);
  expect(reference).toMatch(/```markdown[\s\S]*?^## /m);
});

test("the notes-and-families reference names Variant, afterVariants and variant-missing", () => {
  const reference = readFileSync(notesAndFamiliesPath, "utf8");

  expect(reference).toContain("Variant");
  expect(reference).toContain("afterVariants");
  expect(reference).toContain("variant-missing");
});

test("the table-settings reference names every family-table setting key with its default in the Default column", () => {
  const expectedKeys = Object.keys(independentOracleTableSettingDefaults);
  const parsed = familyTableFrom({ families: [] });
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) return;

  const codeTableSettingKeys = Object.keys(parsed.table).filter(
    (key) => !structuralTableKeys.has(key),
  );
  expect(codeTableSettingKeys.toSorted()).toEqual(expectedKeys.toSorted());
  for (const key of tableSettingKeys) {
    expect(expectedKeys).toContain(key);
  }
  const tableValues = Object.fromEntries(
    Object.entries(parsed.table).filter(
      ([key]) => !structuralTableKeys.has(key),
    ),
  );
  expect(tableValues).toEqual(independentOracleTableSettingDefaults);

  const reference = readFileSync(tableSettingsPath, "utf8");
  const table = markdownTableUnder(reference, "Table settings");
  const keyColumn = table.headers.indexOf("Key");
  const defaultColumn = table.headers.indexOf("Default");
  expect(keyColumn).toBe(0);
  expect(defaultColumn).toBeGreaterThan(keyColumn);
  expect(table.rows.length).toBe(expectedKeys.length);

  const documentedDefaults = new Map<string, string>();
  for (const row of table.rows) {
    const rawKey = row[keyColumn] ?? "";
    const key = rawKey.replace(/^`|`$/g, "");
    documentedDefaults.set(key, row[defaultColumn] ?? "");
  }

  expect([...documentedDefaults.keys()].toSorted()).toEqual(
    expectedKeys.toSorted(),
  );
  for (const [key, expectedDefault] of Object.entries(
    independentOracleTableSettingDefaults,
  )) {
    expect(documentedDefaults.get(key)).toBe(
      `\`${JSON.stringify(expectedDefault)}\``,
    );
  }
});

test("the table-settings reference lists every hard rule and the command it protects", () => {
  const reference = readFileSync(tableSettingsPath, "utf8");
  const table = markdownTableUnder(reference, "Hard rules");
  const hardRuleChecks: readonly {
    readonly rule: RegExp;
    readonly command: RegExp;
  }[] = [
    {
      rule: /wiki\/.*templates\//i,
      command: /note check.*family check.*family drift.*family render/i,
    },
    {
      rule: /symbolic link.*pipe.*device/i,
      command: /note check.*note-name apply/i,
    },
    {
      rule: /flat.*note-in-subfolder/i,
      command: /note-name plan.*note-name apply/i,
    },
    {
      rule: /outside-family-folder/i,
      command: /note-name plan/i,
    },
    {
      rule: /family.*agrees with its family folder/i,
      command: /family check.*note-name plan/i,
    },
    {
      rule: /replaced_by.*unique file name/i,
      command: /note-name apply/i,
    },
    {
      rule: /replaced_by.*not earlier.*created/i,
      command: /family check/i,
    },
    {
      rule: /consumer guard/i,
      command: /installFindings.*consumer guard/i,
    },
    {
      rule: /Markdown.*linter/i,
      command: /note check/i,
    },
  ];

  expect(table.rows.length).toBe(9);
  expect(hardRuleChecks.length).toBe(9);
  for (const [index, check] of hardRuleChecks.entries()) {
    const row = table.rows[index];
    expect(row).toBeDefined();
    expect(row?.[0]).toMatch(check.rule);
    expect(row?.[1]).toMatch(check.command);
  }
});

test("the hard-rules table in the table-settings reference matches docs/contributing.md word for word", () => {
  const contributing = readFileSync(contributingPath, "utf8");
  const reference = readFileSync(tableSettingsPath, "utf8");
  const contributingTable = markdownTableUnder(contributing, "Hard rules");
  const referenceTable = markdownTableUnder(reference, "Hard rules");

  expect(contributingTable.rows.length).toBe(9);
  expect(referenceTable.rows).toEqual(contributingTable.rows);
  expect(contributing).toContain("skills/wiki/references/table-settings.md");
  expect(reference).toContain("docs/contributing.md");
});

test("the shipped pointer matches the full wiki skill front matter and points in prose", () => {
  const fullSkill = readSkill(fullSkillPath);
  const shippedPointer = readSkill(shippedPointerPath);

  expect(shippedPointer.name).toBe("wiki");
  expect(shippedPointer.name).toBe(fullSkill.name);
  expect(shippedPointer.description).toBe(fullSkill.description);
  expect(shippedPointer.raw).not.toMatch(/^Full skill:/m);
  expect(shippedPointer.raw).not.toMatch(/^Pinned commit:/m);
  expect(shippedPointer.raw).not.toMatch(/\b[0-9a-f]{40}\b/);
  expect(shippedPointer.body).toContain(installedFullSkillPath);
});

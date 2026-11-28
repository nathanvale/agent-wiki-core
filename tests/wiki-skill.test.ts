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

test("the table-settings reference names every family-table setting key with its default", () => {
  const parsed = familyTableFrom({ families: [] });
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) return;

  const defaultEntries = Object.entries(parsed.table).filter(
    ([key]) => !structuralTableKeys.has(key),
  );
  const documentedKeys = defaultEntries.map(([key]) => key);
  for (const key of tableSettingKeys) {
    expect(documentedKeys).toContain(key);
  }
  expect(defaultEntries.length).toBeGreaterThanOrEqual(
    tableSettingKeys.length + 4,
  );

  const lines = readFileSync(tableSettingsPath, "utf8").split("\n");
  for (const [key, defaultValue] of defaultEntries) {
    const row = lines.find((line) => line.startsWith(`| \`${key}\` |`));
    expect(row).toBeDefined();
    expect(row).toContain(`\`${JSON.stringify(defaultValue)}\``);
  }
});

test("the table-settings reference lists every hard rule and the command it protects", () => {
  const reference = readFileSync(tableSettingsPath, "utf8");
  const hardRuleChecks: readonly RegExp[] = [
    /wiki\/.*templates\//i,
    /symbolic link.*pipe.*device/i,
    /flat.*note-in-subfolder.*note-name plan.*note-name apply/i,
    /outside-family-folder.*note-name plan/i,
    /family.*agrees with its folder.*family check.*note-name plan/i,
    /replaced_by.*unique file name.*note-name apply/i,
    /replaced_by.*not earlier.*created.*family check/i,
    /consumer guard/i,
    /Markdown.*linter.*note check/i,
  ];

  expect(hardRuleChecks.length).toBe(9);
  for (const pattern of hardRuleChecks) {
    expect(reference).toMatch(pattern);
  }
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

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { familyTableFrom } from "../src/family-table/rules.ts";
import { tableSettingKeys } from "../src/family-table/settings/rules.ts";
import {
  expectedObsidianFilesOracle,
  expectedObsidianIgnoredFilesOracle,
  expectedResearchVariantsOracle,
  expectedSavedViewNewNoteFindingsOracle,
  minimumObsidianVersionOracle,
} from "./support/example-oracles.ts";
import {
  markdownTableUnder,
  sectionLinesUnder,
} from "./support/wiki-skill-relationships.ts";
import {
  namedRoutes,
  numberedSteps,
  readSkill,
  referencedFiles,
  sectionLinesUnderHeading,
} from "./support/wiki-skill.ts";

const root = join(import.meta.dir, "..");
const fullSkillPath = join(root, "skills", "wiki", "SKILL.md");
const referencesDir = join(root, "skills", "wiki", "references");
const notesAndFamiliesPath = join(referencesDir, "notes-and-families.md");
const tableSettingsPath = join(referencesDir, "table-settings.md");
const obsidianAndViewsPath = join(referencesDir, "obsidian-and-views.md");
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

const expectedNamedRoutes = [
  "family check",
  "family list --wiki",
  "note check",
  "note create",
  "note file",
  "state report",
];

test("the full wiki skill has three numbered steps, routes to notes-and-families, table-settings, obsidian-and-views, relationships, ingestion-and-connectors and privacy-and-repair, and names only family check, note check, note create, note file, family list --wiki and state report", () => {
  const fullSkill = readSkill(fullSkillPath);
  const steps = numberedSteps(fullSkill.body);

  expect(fullSkill.name).toBe("wiki");
  expect(fullSkill.description.length).toBeGreaterThan(0);
  expect(steps.map((step) => step.slice(0, 2))).toEqual(["1.", "2.", "3."]);
  expect(steps[0]).toContain("--help");
  expect(steps[1]).toContain("route");
  expect(steps[1]).toContain("note create");
  expect(steps[1]).toContain("note file");
  expect(steps[1]).toMatch(/stop and report.*missing route/i);
  expect(steps[2]).toMatch(/`note check`.*Markdown.*`family check`.*contract/i);
  expect(steps[2]).toMatch(/Done when.*`note check`.*`family check`.*zero/i);
  expect(namedRoutes(fullSkill.body).toSorted()).toEqual(expectedNamedRoutes);
  expect(referencedFiles(fullSkill.body)).toEqual([
    "references/notes-and-families.md",
    "references/table-settings.md",
    "references/obsidian-and-views.md",
    "references/relationships.md",
    "references/ingestion-and-connectors.md",
    "references/rhythms.md",
    "references/privacy-and-repair.md",
  ]);
});

test("the notes-and-families reference covers base fields, required headings, table ownership, family list, tag limit and a worked example", () => {
  const reference = readFileSync(notesAndFamiliesPath, "utf8");

  expect(reference).toContain("family list --wiki");
  expect(reference).toContain(
    "note create --wiki <root> --family <name> [--variant <name>] --title <text>",
  );
  expect(reference).toContain(
    "note file --wiki <root> --record <unfiled note> --family <name> [--variant <name>]",
  );
  expect(reference).toMatch(/`updated`[^.\n]*family declares/i);
  expect(reference).toMatch(/base fields?/i);
  expect(reference).toMatch(/required headings?/i);
  expect(reference).toContain("family-table.json");
  expect(reference).toMatch(/tag limit/i);
  for (const field of ["family", "title", "summary", "created", "tags"]) {
    expect(reference).toContain(`\`${field}\``);
  }
  expect(reference).toMatch(/By default.*`family`.*`created`.*switch.*off/i);
  expect(reference).toMatch(/`tags` is not required.*`base-tag-missing`/i);
  expect(reference).not.toMatch(/`created`, and `tags` are required/i);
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
      command: /note check.*every shared command/i,
    },
    {
      rule: /flat.*note-in-subfolder/i,
      command:
        /note create.*note file.*family check.*note-in-subfolder.*no route moves nested notes yet/i,
    },
    {
      rule: /outside-family-folder/i,
      command: /family check.*no route moves a filed note between folders yet/i,
    },
    {
      rule: /family.*agrees with its family folder/i,
      command: /family check.*required headings/i,
    },
    {
      rule: /replaced_by.*unique file name/i,
      command: /family check.*shared-note-name.*replaced-by-unresolved/i,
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

test("notes-and-families covers guide checklist items G1, G2, G3, G4, G10, G11 and G13", () => {
  const reference = readFileSync(notesAndFamiliesPath, "utf8");

  expect(reference).toMatch(/snapshot.*one question.*created/i);
  expect(reference).toMatch(
    /note edit plan.*note edit apply.*refuse `replaced_by`.*by hand/i,
  );
  expect(reference).toMatch(
    /typos.*broken links.*setting `replaced_by` by hand/i,
  );

  expect(reference).toContain("family example");
  for (const variant of expectedResearchVariantsOracle) {
    expect(reference).toContain(variant);
  }
  expect(reference).toMatch(/owns its copy.*rename or replace/i);

  for (const heading of [
    "Question",
    "Answer",
    "Findings",
    "Evidence",
    "Open questions",
  ]) {
    expect(reference).toContain(heading);
  }
  expect(reference).toMatch(/example, not a core rule/i);

  expect(reference).toMatch(/no research tags/i);
  expect(reference).toMatch(/reviewed family-table change/i);

  expect(reference).toMatch(/directly in its family folder/i);
  expect(reference).toMatch(/no subfolders/i);
  expect(reference).toMatch(/links.*`variant`.*saved views/i);

  expect(reference).toMatch(/holiday.*worked example, not a rule/i);
  expect(reference).toMatch(/project record/i);
  expect(reference).toMatch(/bookable places as organizations/i);
  expect(reference).toMatch(/towns as places/i);

  expect(reference).toMatch(/one at a time.*unfiled folder.*`note file`/i);
  expect(reference).toMatch(/caller chooses and passes `--variant`/i);
  expect(reference).not.toMatch(/filing plan/i);
  expect(reference).not.toMatch(/proposes a variant/i);
});

test("obsidian-and-views covers guide checklist items G5, G6, G7, G8, G9, G12, G14 and G17", () => {
  const reference = readFileSync(obsidianAndViewsPath, "utf8");

  expect(reference).toMatch(/vault.*wiki root/i);
  expect(reference).toMatch(/properties.*header fields/i);
  expect(reference).toMatch(/Bases.*saved views/i);
  expect(reference).toMatch(/"base".*unqualified.*avoided/i);

  for (const file of [
    ...expectedObsidianFilesOracle,
    ...expectedObsidianIgnoredFilesOracle,
  ]) {
    expect(reference).toContain(file);
  }
  expect(reference).toMatch(/wiki root.*vault/i);
  expect(reference).toContain("userIgnoreFilters");

  expect(reference).toMatch(/Properties editor/i);
  expect(reference).toMatch(/block lists/i);
  expect(reference).toMatch(/unquoted `YYYY-MM-DD`/i);
  expect(reference).toMatch(
    /links inside header fields are not checked.*body/i,
  );

  expect(reference).toMatch(/relative Markdown links/i);
  expect(reference).toMatch(/wikilinks off/i);
  expect(reference).toMatch(/tool limit/i);
  expect(reference).toMatch(/gives up safe renames/i);

  expect(reference).toMatch(
    /no route renames or moves a filed note yet.*`note file` only files an unfiled note/i,
  );
  expect(reference).not.toMatch(/note-name (?:plan|apply)/);
  expect(reference).toMatch(/drag-to-move.*relative links stale/i);
  expect(reference).toMatch(/run `note check` after any move in Obsidian/i);

  expect(reference).toMatch(/template picker/i);
  expect(reference).toContain("family render");
  expect(reference).toContain("family drift");
  expect(reference).toMatch(/family render.*prints/i);
  expect(reference).not.toMatch(
    /family render(?:(?!\.\s|\n).)*\b(?:generates?|writes?)\b/i,
  );

  expect(reference).toContain("examples/saved-views/");
  expect(reference).toMatch(/`base` code block/i);

  expect(reference).toMatch(/1,000 notes/i);
  expect(reference).toContain("By month");
  expect(reference).toMatch(/About this note/i);
  expect(reference).toMatch(/`ls`.*`rg`/i);
  expect(reference).toMatch(/GitHub.*first 1,000 files/i);
});

test("the wiki skill and obsidian-and-views name the minimum Obsidian version from the oracle, the New button rule, the plus button rule, the drag rule, the file.folder rule and the run-checks rule", () => {
  const fullSkill = readSkill(fullSkillPath);
  const obsidianRouteLine = sectionLinesUnder(
    fullSkill.body,
    "References",
  ).find((line) => line.includes("references/obsidian-and-views.md"));
  expect(obsidianRouteLine).toBeDefined();
  expect(obsidianRouteLine).toContain(minimumObsidianVersionOracle);

  const reference = readFileSync(obsidianAndViewsPath, "utf8");
  const setupBullets = sectionLinesUnder(reference, "Obsidian setup").filter(
    (line) => line.trim().startsWith("- "),
  );
  expect(setupBullets.length).toBeGreaterThan(0);
  expect(setupBullets[0]).toContain(minimumObsidianVersionOracle);
  expect(setupBullets[0]).toMatch(/double-quoted filters/i);
  expect(setupBullets[0]).toMatch(/kanban.*1\.14/i);

  const savedViewsBullets = sectionLinesUnder(reference, "Saved views").filter(
    (line) => line.trim().startsWith("- "),
  );
  const savedViewsSection = savedViewsBullets.join("\n");
  const newButtonBullet = savedViewsBullets.find((line) =>
    line.includes("**New** button writes `Untitled.md`"),
  );
  const plusButtonBullet = savedViewsBullets.find((line) =>
    line.startsWith("- A kanban column's plus button"),
  );
  const repairBullet = savedViewsBullets.find((line) =>
    line.startsWith("- To repair a note"),
  );
  const dragBullet = savedViewsBullets.find((line) =>
    line.startsWith("- Dragging a card"),
  );
  const expectBullet = (
    bullet: string | undefined,
    patterns: readonly RegExp[],
  ): void => {
    expect(bullet).toBeDefined();
    for (const pattern of patterns) {
      expect(bullet).toMatch(pattern);
    }
  };
  expectBullet(newButtonBullet, [
    /no equality filter.*Recorded this week.*1\.15\.1/i,
    /folder filter rather than the new-note folder/i,
    /empty key per note column/i,
    /nothing else: no `family`, `variant`, base tag, `title`, or body/,
    /without a `created` value/,
    /sets a field to one value.*`base:create`/i,
  ]);
  expect(newButtonBullet).not.toMatch(/created date/i);
  expect(newButtonBullet).not.toMatch(/on the shipped research view/i);
  expectBullet(plusButtonBullet, [
    /not a way to create records/i,
    /one empty key per note field among the card fields, in order \(a formula field gets none\), then the grouped field set to the column's value/i,
    /`summary:`, `updated:`, `status: archived`/,
    /nothing else: no `family`, base tag, `title`, or body/,
    /without a `created` value/,
  ]);
  expect(plusButtonBullet).not.toMatch(/created date/i);
  expectBullet(repairBullet, [
    /\*\*New\*\* button or a kanban column's plus button/i,
    /`family check`/,
    /reports the note to the wiki's owner.*cannot repair.*does not edit or remove it/i,
    /fills the family's base fields and required sections by hand in Obsidian.*renaming the file to its note name/i,
    /deletes.*records it again with `note create`/i,
  ]);
  const uniqueKinds = [
    ...new Set(expectedSavedViewNewNoteFindingsOracle.map((f) => f.kind)),
  ];
  for (const kind of uniqueKinds) {
    expect(repairBullet).toContain(`\`${kind}\``);
  }
  expectBullet(dragBullet, [
    /is an allowed way to edit a record's grouped header value/i,
    /drag changes the grouped header value only/i,
    /Obsidian may rewrite the header's quoting/i,
    /`updated` does not change/i,
    /`family check` stays clean/i,
  ]);
  expect(savedViewsSection).toMatch(
    /create records through family templates, not through a saved view's \*\*New\*\* button or a kanban column's plus button/i,
  );
  expect(savedViewsSection).toMatch(
    /never group a kanban view by `file\.folder`/i,
  );
  expect(savedViewsSection).toMatch(
    /run `family check` and `note check` after creating or moving notes in Obsidian/i,
  );
  expect(savedViewsSection).not.toMatch(/exactly one line/i);
  expect(savedViewsSection).not.toMatch(/rewrites only the grouped field/i);
  expect(savedViewsSection).not.toMatch(/\[[A-Z][^\]]*\](?!\()/);
});

test("worked examples in notes-and-families declare and use no research tag", () => {
  const reference = readFileSync(notesAndFamiliesPath, "utf8");
  const workedExampleSections = [
    "### Variant worked example",
    "## Worked example",
  ].map((heading) => sectionLinesUnderHeading(reference, heading).join("\n"));
  const jsonBlocks = workedExampleSections.flatMap((section) =>
    [...section.matchAll(/```json\n([\s\S]*?)\n```/g)].map(
      (match) => match[1] ?? "",
    ),
  );
  const discoveryTagLists: (readonly string[])[] = [];
  for (const block of jsonBlocks) {
    const parsed = familyTableFrom(JSON.parse(block));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    if (parsed.table.discoveryTags !== null) {
      discoveryTagLists.push(parsed.table.discoveryTags);
    }
  }
  expect(discoveryTagLists.length).toBe(2);
  for (const tags of discoveryTagLists) {
    expect(tags).not.toContain("research");
  }

  const markdownTagLines = [
    ...reference.matchAll(/```markdown\n([\s\S]*?)\n```/g),
  ]
    .map((match) => match[1] ?? "")
    .flatMap((block) =>
      block.split("\n").filter((line) => line.startsWith("tags:")),
    );
  expect(markdownTagLines.length).toBe(2);
  for (const line of markdownTagLines) {
    expect(line).not.toMatch(/\bresearch\b/i);
  }
});

describe("spec O check 1: wiki skill", () => {
  test("step 2 carries the two plain-prose sentences forbidding direct note edits even to fix a finding and directing to run the repair the finding names", () => {
    const fullSkill = readSkill(fullSkillPath);
    const steps = numberedSteps(fullSkill.body);
    const step2 = steps[1] ?? "";

    expect(step2).toMatch(/never edit a note[^.\n]*even to fix a finding/i);
    expect(step2).toMatch(/run the repair the finding names/i);
    expect(namedRoutes(fullSkill.body).toSorted()).toEqual(expectedNamedRoutes);
  });
});

import { expect } from "bun:test";
import { rmSync } from "node:fs";
import { testFolder } from "./test-folder.ts";
import { writeWikiFiles } from "./wiki.ts";

export const expectedAgentGuardRefusalMessageOracle =
  "Refused by agent guard: this file is a wiki note or the weekly log and is written only through the wiki's command-line tool. Run the tool with --help and use the route for this change. If no route fits, stop and report the missing route. Do not write the file another way.";

export const expectedAgentGuardUnreadableRequestMessageOracle =
  "Refused by agent guard: the guard could not read the request. Check the hook input and retry.";

export const expectedAgentGuardMissingWikiRootMessageOracle =
  "Refused by agent guard: the hook was not given a wiki root. Pass the wiki root as the hook's first argument, as the example settings do.";

export const fixtureNoteContent = [
  "---",
  "family: person",
  'title: "Ada Lovelace"',
  'summary: "Mathematician."',
  'created: "2026-11-01"',
  "tags: [example-wiki]",
  "---",
  "",
  "# Ada Lovelace",
  "",
  "Unique fixture sentence: analytical engine sentinel 918273.",
  "",
].join("\n");

export const fixtureFamilyTable = JSON.stringify(
  {
    baseTag: "example-wiki",
    tagLimit: 5,
    discoveryTags: [],
    familyFreeFolders: ["inbox"],
    reservedFamilies: {},
    renames: [],
    families: {},
  },
  null,
  2,
);

export function withTempFolder(
  prefix: string,
  run: (folder: string) => void,
): void {
  const folder = testFolder(prefix);
  try {
    run(folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

export function createLocalWiki(folder: string): void {
  writeWikiFiles(folder, {
    "family-table.json": fixtureFamilyTable,
    "people-list.json": "[]\n",
    "archetypes.json": "{}\n",
    "templates/person.md": "# Person template\n",
    "wiki/people/ada.md": fixtureNoteContent,
    "wiki/inbox/waiting.md": "# Waiting note\n",
    "wiki/attachments/diagram.png": "png-bytes",
    "weekly-log/2026.md": "# 2026\n",
    "src/index.ts": "export const ok = true;\n",
    "README.md": "# Example wiki\n",
  });
}

export function expectFixedRefusalMessage(text: string): void {
  expect(text).toBe(expectedAgentGuardRefusalMessageOracle);
  expect(text).toContain("wiki note");
  expect(text).toContain("weekly log");
  expect(text).toContain("--help");
  expect(text).toContain("stop and report");
  expect(text).toContain("Do not write the file another way");
  expect(text).not.toContain("analytical engine sentinel");
}

import { readFileSync } from "node:fs";
import { join } from "node:path";
import "../../examples/obsidian/snippets/hide-non-wiki-folders.css" with {
  type: "text",
};
import { baseFields } from "../../src/shared/rules.ts";
import { parseJsonRecord } from "./json.ts";
import { root } from "./wiki.ts";

export const obsidianExamplesDir = join(root, "examples", "obsidian");

export const expectedAppearanceSettingsOracle = {
  showRibbon: true,
  enabledCssSnippets: ["hide-non-wiki-folders"],
} as const;

export function readObsidianExampleJson(
  fileName: string,
): Record<string, unknown> {
  return parseJsonRecord(
    readFileSync(join(obsidianExamplesDir, fileName), "utf8"),
    `examples/obsidian/${fileName}`,
  );
}

export function expectedObsidianPropertyTypes(): Record<string, string> {
  const types: Record<string, string> = {};
  for (const field of Object.keys(baseFields)) {
    types[field] =
      field === "tags" || field === "aliases"
        ? field
        : field === "created"
          ? "date"
          : "text";
  }
  types["status"] = "text";
  types["updated"] = "date";
  return types;
}

const exactRootFolderRulePattern =
  /^\.nav-folder:has\(> \.nav-folder-title\[data-path="([^"]+)"\]\)\s*\{\s*display:\s*none;\s*\}$/;

export function expectedSnippetFoldersFrom(
  userIgnoreFilters: readonly string[],
): readonly string[] {
  return userIgnoreFilters.map((entry) => entry.replace(/\/$/, ""));
}

export function snippetRuleFor(folder: string): string {
  return `.nav-folder:has(> .nav-folder-title[data-path="${folder}"]) {\n  display: none;\n}`;
}

function parseSnippetRules(snippetText: string): {
  readonly folders: readonly string[];
  readonly findings: readonly string[];
} {
  const findings: string[] = [];
  const folders: string[] = [];
  const normalized = snippetText.replace(/\r\n/g, "\n").trim();
  const blocks =
    normalized === ""
      ? []
      : normalized
          .split(/(?<=\})/)
          .map((block) => block.trim())
          .filter((block) => block !== "");

  for (const [index, block] of blocks.entries()) {
    const ruleNumber = String(index + 1);
    const match = exactRootFolderRulePattern.exec(block);
    if (match === null) {
      findings.push(
        `rule ${ruleNumber}: expected exact root-folder rule .nav-folder:has(> .nav-folder-title[data-path="<folder>"]) { display: none; }`,
      );
      continue;
    }
    const folderPath = match[1] ?? "";
    if (folderPath.includes("/")) {
      findings.push(
        `rule ${ruleNumber}: data-path "${folderPath}" must be a root folder with no "/"`,
      );
      continue;
    }
    folders.push(folderPath);
  }

  return { folders, findings };
}

function compareSnippetFolders(
  extractedFolders: readonly string[],
  expectedFolders: readonly string[],
  hasSyntaxFindings: boolean,
): readonly string[] {
  const findings: string[] = [];
  const extractedSet = new Set(extractedFolders);
  const expectedSet = new Set(expectedFolders);

  for (const expectedFolder of expectedFolders) {
    if (!extractedSet.has(expectedFolder)) {
      findings.push(`missing folder in snippet: ${expectedFolder}`);
    }
  }
  for (const extractedFolder of extractedFolders) {
    if (!expectedSet.has(extractedFolder)) {
      findings.push(`extra folder in snippet: ${extractedFolder}`);
    }
  }
  if (hasSyntaxFindings || findings.length > 0) {
    return findings;
  }
  const orderMatches =
    extractedFolders.length === expectedFolders.length &&
    extractedFolders.every(
      (folder, index) => folder === expectedFolders[index],
    );
  if (!orderMatches) {
    findings.push(
      `folder order differs from userIgnoreFilters: expected [${expectedFolders.join(", ")}], got [${extractedFolders.join(", ")}]`,
    );
  }
  return findings;
}

export function hideNonWikiFoldersSnippetFindingsFor(
  snippetText: string,
  userIgnoreFilters: readonly string[],
): readonly string[] {
  const parsed = parseSnippetRules(snippetText);
  const expectedFolders = expectedSnippetFoldersFrom(userIgnoreFilters);
  return [
    ...parsed.findings,
    ...compareSnippetFolders(
      parsed.folders,
      expectedFolders,
      parsed.findings.length > 0,
    ),
  ];
}

import { readFileSync } from "node:fs";

export const structuralTableKeys: ReadonlySet<string> = new Set([
  "unfiledFolder",
  "familyFreeFolders",
  "reservedFamilies",
  "renames",
  "families",
]);

export const independentOracleTableSettingDefaults: Readonly<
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

export const hardRuleChecksOracle: readonly {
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

type SkillFile = {
  readonly name: string;
  readonly description: string;
  readonly body: string;
  readonly raw: string;
};

export function readSkill(filePath: string): SkillFile {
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

export function numberedSteps(body: string): string[] {
  return body.split("\n").filter((line) => /^\d+\.\s+/.test(line));
}

export function namedRoutes(body: string): string[] {
  const found = new Set<string>();
  for (const match of body.matchAll(/`([^`\n]+)`/g)) {
    const token = match[1] ?? "";
    if (token !== "" && !token.startsWith("-")) {
      found.add(token);
    }
  }
  return [...found];
}

export function referencedFiles(body: string): string[] {
  const found = new Set<string>();
  for (const match of body.matchAll(/\[[^\]]+\]\((references\/[^)\s]+)\)/g)) {
    const target = match[1] ?? "";
    if (target !== "") {
      found.add(target);
    }
  }
  return [...found];
}

export function sectionLinesUnderHeading(
  markdown: string,
  headingLine: string,
): string[] {
  const lines = markdown.split("\n");
  const startIndex = lines.findIndex((line) => line.trim() === headingLine);
  if (startIndex === -1) {
    throw new Error(`Missing heading ${headingLine}`);
  }
  const levelMatch = /^(#+)\s/.exec(headingLine);
  const headingLevel = levelMatch?.[1]?.length ?? 2;
  const rest = lines.slice(startIndex + 1);
  const nextHeadingIndex = rest.findIndex((line) => {
    const match = /^(#+)\s/.exec(line);
    return match !== null && (match[1]?.length ?? 0) <= headingLevel;
  });
  return nextHeadingIndex === -1 ? rest : rest.slice(0, nextHeadingIndex);
}

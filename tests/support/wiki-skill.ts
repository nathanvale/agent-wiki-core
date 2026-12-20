import { readFileSync } from "node:fs";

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

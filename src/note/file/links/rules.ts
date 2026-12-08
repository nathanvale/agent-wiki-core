import { posix } from "node:path";
import { nextFence } from "../../../shared/rules.ts";

const schemePattern = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const referenceDefinitionPattern =
  /^( {0,3}\[(?:\\.|[^\]])+\]:[ \t]*)(<[^>\r\n]+>|\S+)(.*)$/;

function pathSegments(pathValue: string): readonly string[] {
  return pathValue
    .split("/")
    .filter((segment) => segment !== "" && segment !== ".");
}

function folderSegments(filePath: string): readonly string[] {
  const dir = posix.dirname(filePath);
  return dir === "." || dir === "" ? [] : pathSegments(dir);
}

function normalizeRelativeTarget(
  sourceDir: readonly string[],
  rawPath: string,
): readonly string[] {
  const stack = [...sourceDir];
  for (const segment of rawPath.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (stack.length > 0 && stack.at(-1) !== "..") {
        stack.pop();
      } else {
        stack.push("..");
      }
      continue;
    }
    stack.push(segment);
  }
  return stack;
}

function relativeBetweenSegments(
  targetDir: readonly string[],
  resolved: readonly string[],
): string {
  if (resolved[0] === "..") {
    return [
      ...Array.from({ length: targetDir.length }, () => ".."),
      ...resolved,
    ].join("/");
  }
  let common = 0;
  while (
    common < targetDir.length &&
    common < resolved.length &&
    targetDir[common] === resolved[common]
  ) {
    common += 1;
  }
  const up = Array.from({ length: targetDir.length - common }, () => "..");
  const joined = [...up, ...resolved.slice(common)].join("/");
  return joined === "" ? "." : joined;
}

function splitDestinationSuffix(destination: string): {
  readonly pathPart: string;
  readonly suffix: string;
} {
  const queryIndex = destination.indexOf("?");
  const hashIndex = destination.indexOf("#");
  const cut =
    queryIndex === -1
      ? hashIndex
      : hashIndex === -1
        ? queryIndex
        : Math.min(queryIndex, hashIndex);
  if (cut === -1) return { pathPart: destination, suffix: "" };
  return {
    pathPart: destination.slice(0, cut),
    suffix: destination.slice(cut),
  };
}

function isRelativeLinkPath(pathPart: string): boolean {
  if (pathPart === "" || pathPart.startsWith("/")) return false;
  return !schemePattern.test(pathPart);
}

function rebaseLinkDestination(
  destination: string,
  sourceDir: readonly string[],
  targetDir: readonly string[],
): string {
  const { pathPart, suffix } = splitDestinationSuffix(destination);
  if (!isRelativeLinkPath(pathPart)) return destination;
  const hadTrailingSlash = pathPart.endsWith("/");
  const resolved = normalizeRelativeTarget(sourceDir, pathPart);
  const rebased = relativeBetweenSegments(targetDir, resolved);
  const withSlash =
    hadTrailingSlash && !rebased.endsWith("/") ? `${rebased}/` : rebased;
  return `${withSlash}${suffix}`;
}

function formatRebasedToken(
  rawToken: string,
  sourceDir: readonly string[],
  targetDir: readonly string[],
): string {
  if (rawToken.startsWith("<") && rawToken.endsWith(">")) {
    const inner = rawToken.slice(1, -1);
    return `<${rebaseLinkDestination(inner, sourceDir, targetDir)}>`;
  }
  const rebased = rebaseLinkDestination(rawToken, sourceDir, targetDir);
  return /\s/.test(rebased) ? `<${rebased}>` : rebased;
}

function rebaseReferenceDefinitionLine(
  line: string,
  sourceDir: readonly string[],
  targetDir: readonly string[],
): string | null {
  const matched = referenceDefinitionPattern.exec(line);
  if (matched === null) return null;
  const prefix = matched[1] ?? "";
  const rawToken = matched[2] ?? "";
  const rest = matched[3] ?? "";
  return `${prefix}${formatRebasedToken(rawToken, sourceDir, targetDir)}${rest}`;
}

function countBackticks(line: string, start: number): number {
  let index = start;
  while (index < line.length && line[index] === "`") {
    index += 1;
  }
  return index - start;
}

function findCodeSpanEnd(
  line: string,
  afterOpen: number,
  tickCount: number,
): number | null {
  let index = afterOpen;
  while (index < line.length) {
    if (line[index] !== "`") {
      index += 1;
      continue;
    }
    const run = countBackticks(line, index);
    if (run === tickCount) return index + run;
    index += run;
  }
  return null;
}

function skipHorizontalSpace(line: string, start: number): number {
  let index = start;
  while (index < line.length && (line[index] === " " || line[index] === "\t")) {
    index += 1;
  }
  return index;
}

function titleCloserFor(opener: string | undefined): string | null {
  if (opener === '"') return '"';
  if (opener === "'") return "'";
  if (opener === "(") return ")";
  return null;
}

function findTitleClose(
  line: string,
  start: number,
  closer: string,
): number | null {
  let index = start;
  while (index < line.length) {
    if (line[index] === "\\" && index + 1 < line.length) {
      index += 2;
      continue;
    }
    if (line[index] === closer) return index;
    index += 1;
  }
  return null;
}

function findLinkClose(line: string, start: number): number | null {
  const pos = skipHorizontalSpace(line, start);
  if (line[pos] === ")") return pos;
  if (pos === start) return null;
  const closer = titleCloserFor(line[pos]);
  if (closer === null) return null;
  const titleEnd = findTitleClose(line, pos + 1, closer);
  if (titleEnd === null) return null;
  const afterTitle = skipHorizontalSpace(line, titleEnd + 1);
  return line[afterTitle] === ")" ? afterTitle : null;
}

function parseAngleDestinationEnd(line: string, start: number): number | null {
  let index = start + 1;
  while (index < line.length) {
    if (line[index] === "\\" && index + 1 < line.length) {
      index += 2;
      continue;
    }
    if (line[index] === ">") return index + 1;
    if (line[index] === "<") return null;
    index += 1;
  }
  return null;
}

type BareStep =
  | { readonly done: true; readonly parenDepth: number }
  | {
      readonly done: false;
      readonly nextIndex: number;
      readonly parenDepth: number;
    };

function stepBareDestination(
  line: string,
  index: number,
  parenDepth: number,
): BareStep {
  const ch = line[index];
  if (ch === "\\" && index + 1 < line.length) {
    return { done: false, nextIndex: index + 2, parenDepth };
  }
  if (ch === " " || ch === "\t") {
    return { done: true, parenDepth };
  }
  if (ch === "(") {
    return { done: false, nextIndex: index + 1, parenDepth: parenDepth + 1 };
  }
  if (ch === ")") {
    return parenDepth === 0
      ? { done: true, parenDepth }
      : { done: false, nextIndex: index + 1, parenDepth: parenDepth - 1 };
  }
  return { done: false, nextIndex: index + 1, parenDepth };
}

function parseBareDestinationEnd(line: string, start: number): number | null {
  let index = start;
  let parenDepth = 0;
  while (index < line.length) {
    const step = stepBareDestination(line, index, parenDepth);
    if (step.done) break;
    index = step.nextIndex;
    parenDepth = step.parenDepth;
  }
  return index > start && parenDepth === 0 ? index : null;
}

type InlineLinkSpan = {
  readonly destStart: number;
  readonly destEnd: number;
  readonly closeParen: number;
};

function parseInlineDestination(
  line: string,
  openParen: number,
): InlineLinkSpan | null {
  const destStart = skipHorizontalSpace(line, openParen + 1);
  if (destStart >= line.length) return null;
  const destEnd =
    line[destStart] === "<"
      ? parseAngleDestinationEnd(line, destStart)
      : parseBareDestinationEnd(line, destStart);
  if (destEnd === null) return null;
  const closeParen = findLinkClose(line, destEnd);
  if (closeParen === null) return null;
  return { destStart, destEnd, closeParen };
}

function consumeCodeSpan(
  line: string,
  index: number,
): { readonly text: string; readonly nextIndex: number } {
  const tickCount = countBackticks(line, index);
  const codeEnd = findCodeSpanEnd(line, index + tickCount, tickCount);
  const nextIndex = codeEnd ?? index + tickCount;
  return { text: line.slice(index, nextIndex), nextIndex };
}

function tryRebaseInlineAtBracket(
  line: string,
  index: number,
  sourceDir: readonly string[],
  targetDir: readonly string[],
): { readonly text: string; readonly nextIndex: number } | null {
  if (line[index + 1] !== "(") return null;
  const parsed = parseInlineDestination(line, index + 1);
  if (parsed === null) return null;
  const rawToken = line.slice(parsed.destStart, parsed.destEnd);
  const rebased = formatRebasedToken(rawToken, sourceDir, targetDir);
  return {
    text: `${line.slice(index, parsed.destStart)}${rebased}${line.slice(parsed.destEnd, parsed.closeParen + 1)}`,
    nextIndex: parsed.closeParen + 1,
  };
}

function rebaseInlineLinksOnLine(
  line: string,
  sourceDir: readonly string[],
  targetDir: readonly string[],
): string {
  let output = "";
  let index = 0;
  let bracketDepth = 0;
  while (index < line.length) {
    const ch = line[index];
    if (ch === "\\" && index + 1 < line.length) {
      output += line.slice(index, index + 2);
      index += 2;
      continue;
    }
    if (ch === "`") {
      const span = consumeCodeSpan(line, index);
      output += span.text;
      index = span.nextIndex;
      continue;
    }
    if (ch === "[") {
      bracketDepth += 1;
      output += ch;
      index += 1;
      continue;
    }
    if (ch === "]" && bracketDepth > 0) {
      bracketDepth -= 1;
      const rebased = tryRebaseInlineAtBracket(
        line,
        index,
        sourceDir,
        targetDir,
      );
      if (rebased !== null) {
        output += rebased.text;
        index = rebased.nextIndex;
        continue;
      }
    }
    output += ch ?? "";
    index += 1;
  }
  return output;
}

export function updateRelativeMarkdownLinks(
  body: string,
  sourcePath: string,
  targetPath: string,
): string {
  const sourceDir = folderSegments(sourcePath);
  const targetDir = folderSegments(targetPath);
  if (sourceDir.join("/") === targetDir.join("/")) return body;
  const lines = body.split("\n");
  const result: string[] = [];
  let fence: string | null = null;
  for (const line of lines) {
    const clean = line.replace(/\r$/, "");
    const updatedFence = nextFence(fence, clean);
    const inFence = fence !== null || updatedFence !== null;
    fence = updatedFence;
    if (inFence) {
      result.push(line);
      continue;
    }
    result.push(
      rebaseReferenceDefinitionLine(line, sourceDir, targetDir) ??
        rebaseInlineLinksOnLine(line, sourceDir, targetDir),
    );
  }
  return result.join("\n");
}

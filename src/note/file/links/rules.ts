import { posix } from "node:path";
import { nextFence } from "../../../shared/rules.ts";

const schemePattern = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const referenceDefinitionPattern =
  /^( {0,3}\[(?!\^)(?:\\.|[^\]])+\]:[ \t]*)(<[^>\r\n]+>|\S+)(.*)$/;

type RebaseContext = {
  readonly sourceFile: readonly string[];
  readonly targetFile: readonly string[];
  readonly sourceDir: readonly string[];
  readonly targetDir: readonly string[];
  readonly sameDir: boolean;
};

function segmentsEqual(
  left: readonly string[],
  right: readonly string[],
): boolean {
  return (
    left.length === right.length &&
    left.every((segment, index) => segment === right[index])
  );
}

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
  context: RebaseContext,
): string {
  const { pathPart, suffix } = splitDestinationSuffix(destination);
  if (!isRelativeLinkPath(pathPart)) return destination;
  const hadTrailingSlash = pathPart.endsWith("/");
  const resolved = normalizeRelativeTarget(context.sourceDir, pathPart);
  const isSelf =
    !hadTrailingSlash && segmentsEqual(resolved, context.sourceFile);
  if (context.sameDir && !isSelf) return destination;
  const effectiveTarget = isSelf ? context.targetFile : resolved;
  const rebased = relativeBetweenSegments(context.targetDir, effectiveTarget);
  const withDotSlash =
    pathPart.startsWith("./") && !rebased.startsWith(".")
      ? `./${rebased}`
      : rebased;
  const withSlash =
    hadTrailingSlash && !withDotSlash.endsWith("/")
      ? `${withDotSlash}/`
      : withDotSlash;
  return `${withSlash}${suffix}`;
}

function formatRebasedToken(rawToken: string, context: RebaseContext): string {
  if (rawToken.startsWith("<") && rawToken.endsWith(">")) {
    const inner = rawToken.slice(1, -1);
    return `<${rebaseLinkDestination(inner, context)}>`;
  }
  const rebased = rebaseLinkDestination(rawToken, context);
  return /\s/.test(rebased) ? `<${rebased}>` : rebased;
}

function isValidReferenceTitleTail(rest: string): boolean {
  const pos = skipHorizontalSpace(rest, 0);
  if (pos === rest.length) return true;
  if (pos === 0) return false;
  const closer = titleCloserFor(rest[pos]);
  if (closer === null) return false;
  const titleEnd = findTitleClose(rest, pos + 1, closer);
  if (titleEnd === null) return false;
  return skipHorizontalSpace(rest, titleEnd + 1) === rest.length;
}

function rebaseReferenceDefinitionLine(
  cleanLine: string,
  context: RebaseContext,
): string | null {
  const matched = referenceDefinitionPattern.exec(cleanLine);
  if (matched === null) return null;
  const prefix = matched[1] ?? "";
  const rawToken = matched[2] ?? "";
  const rest = matched[3] ?? "";
  if (!isValidReferenceTitleTail(rest)) return null;
  return `${prefix}${formatRebasedToken(rawToken, context)}${rest}`;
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
  context: RebaseContext,
): { readonly text: string; readonly nextIndex: number } | null {
  if (line[index + 1] !== "(") return null;
  const parsed = parseInlineDestination(line, index + 1);
  if (parsed === null) return null;
  const rawToken = line.slice(parsed.destStart, parsed.destEnd);
  const rebased = formatRebasedToken(rawToken, context);
  return {
    text: `${line.slice(index, parsed.destStart)}${rebased}${line.slice(parsed.destEnd, parsed.closeParen + 1)}`,
    nextIndex: parsed.closeParen + 1,
  };
}

type InlineLineResult = {
  readonly line: string;
  readonly bracketDepth: number;
};

function rebaseInlineLinksOnLine(
  line: string,
  initialBracketDepth: number,
  context: RebaseContext,
): InlineLineResult {
  let output = "";
  let index = 0;
  let bracketDepth = initialBracketDepth;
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
      const rebased = tryRebaseInlineAtBracket(line, index, context);
      if (rebased !== null) {
        output += rebased.text;
        index = rebased.nextIndex;
        continue;
      }
    }
    output += ch ?? "";
    index += 1;
  }
  return { line: output, bracketDepth };
}

export function updateRelativeMarkdownLinks(
  body: string,
  sourcePath: string,
  targetPath: string,
): string {
  const sourceFile = pathSegments(sourcePath);
  const targetFile = pathSegments(targetPath);
  if (segmentsEqual(sourceFile, targetFile)) return body;
  const sourceDir = folderSegments(sourcePath);
  const targetDir = folderSegments(targetPath);
  const context: RebaseContext = {
    sourceFile,
    targetFile,
    sourceDir,
    targetDir,
    sameDir: segmentsEqual(sourceDir, targetDir),
  };
  const lines = body.split("\n");
  const result: string[] = [];
  let fence: string | null = null;
  let bracketDepth = 0;
  for (const line of lines) {
    const clean = line.replace(/\r$/, "");
    const carriageReturn = line.endsWith("\r") ? "\r" : "";
    const updatedFence = nextFence(fence, clean);
    const inFence = fence !== null || updatedFence !== null;
    fence = updatedFence;
    if (inFence || clean.trim() === "") {
      bracketDepth = 0;
      result.push(line);
      continue;
    }
    const rebasedRef = rebaseReferenceDefinitionLine(clean, context);
    if (rebasedRef !== null) {
      bracketDepth = 0;
      result.push(`${rebasedRef}${carriageReturn}`);
      continue;
    }
    const inlineResult = rebaseInlineLinksOnLine(clean, bracketDepth, context);
    bracketDepth = inlineResult.bracketDepth;
    result.push(`${inlineResult.line}${carriageReturn}`);
  }
  return result.join("\n");
}

import { posix } from "node:path";
import { decodeEntities } from "../../../../shared/rules.ts";

const schemePattern = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const commonMarkEscapePattern = /\\([!"#$%&'()*+,-./:;<=>?@[\\\]^_`{|}~])/g;
const percentBytePattern = /%([0-9a-fA-F]{2})/g;
const percentEncodedDotPattern = /%2[eE]/g;

export type RelativeLinkContext = {
  readonly sourceFile: readonly string[];
  readonly targetFile: readonly string[];
  readonly sourceDir: readonly string[];
  readonly targetDir: readonly string[];
  readonly sameDir: boolean;
  readonly sameFile: boolean;
};

type LinkPathOutcome =
  | { readonly kind: "ok"; readonly destination: string }
  | { readonly kind: "refused"; readonly destination: string };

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

export function relativeLinkContext(input: {
  readonly sourcePath: string;
  readonly targetPath: string;
}): RelativeLinkContext {
  const sourceFile = pathSegments(input.sourcePath);
  const targetFile = pathSegments(input.targetPath);
  const sourceDir = folderSegments(input.sourcePath);
  const targetDir = folderSegments(input.targetPath);
  return {
    sourceFile,
    targetFile,
    sourceDir,
    targetDir,
    sameDir: segmentsEqual(sourceDir, targetDir),
    sameFile: segmentsEqual(sourceFile, targetFile),
  };
}

function canonicalDotSegment(segment: string): string {
  const decoded = segment.replace(percentEncodedDotPattern, ".");
  return decoded === "." || decoded === ".." ? decoded : segment;
}

function normalizeRelativeTarget(
  sourceDir: readonly string[],
  rawPath: string,
): readonly string[] {
  const stack = [...sourceDir];
  for (const rawSegment of rawPath.split("/")) {
    const segment = canonicalDotSegment(rawSegment);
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

function isDecodedRelativeLinkPath(destination: string): boolean {
  const htmlDecoded = decodeEntities(destination);
  const htmlPath = splitDestinationSuffix(htmlDecoded).pathPart;
  if (!isRelativeLinkPath(htmlPath)) return false;
  const unescaped = htmlDecoded.replace(commonMarkEscapePattern, "$1");
  const unescapedPath = splitDestinationSuffix(unescaped).pathPart;
  return isRelativeLinkPath(unescapedPath);
}

function decodePercentOnce(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch (error) {
    if (!(error instanceof URIError)) throw error;
    return value.replace(percentBytePattern, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    );
  }
}

function decodePathForEscapeCheck(
  destination: string,
  unescapeBackslashes: boolean,
): string | null {
  const htmlDecoded = decodeEntities(destination);
  const { pathPart } = splitDestinationSuffix(htmlDecoded);
  if (!isRelativeLinkPath(pathPart)) return null;
  const step1 = unescapeBackslashes
    ? pathPart.replace(commonMarkEscapePattern, "$1")
    : pathPart.replace(/\\/g, "/");
  const step2 = decodePercentOnce(decodePercentOnce(step1));
  return step2.replace(/\\/g, "/");
}

function escapesWikiRoot(
  sourceDir: readonly string[],
  destination: string,
): boolean {
  const unescaped = decodePathForEscapeCheck(destination, true);
  if (
    unescaped !== null &&
    normalizeRelativeTarget(sourceDir, unescaped)[0] === ".."
  ) {
    return true;
  }
  const slashNormalized = decodePathForEscapeCheck(destination, false);
  return (
    slashNormalized !== null &&
    normalizeRelativeTarget(sourceDir, slashNormalized)[0] === ".."
  );
}

export function updateRelativeLinkPath(input: {
  readonly destination: string;
  readonly context: RelativeLinkContext;
}): LinkPathOutcome {
  const { destination, context } = input;
  if (escapesWikiRoot(context.sourceDir, destination)) {
    return { kind: "refused", destination };
  }
  const { pathPart, suffix } = splitDestinationSuffix(destination);
  if (
    !isRelativeLinkPath(pathPart) ||
    !isDecodedRelativeLinkPath(destination)
  ) {
    return { kind: "ok", destination };
  }
  const hadTrailingSlash = pathPart.endsWith("/");
  const resolved = normalizeRelativeTarget(context.sourceDir, pathPart);
  if (resolved[0] === "..") {
    return { kind: "refused", destination };
  }
  const isSelf =
    !hadTrailingSlash && segmentsEqual(resolved, context.sourceFile);
  if (context.sameDir && (!isSelf || context.sameFile)) {
    return { kind: "ok", destination };
  }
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
  return { kind: "ok", destination: `${withSlash}${suffix}` };
}

export function formatRelativeLinkPath(input: {
  readonly rawToken: string;
  readonly context: RelativeLinkContext;
}): LinkPathOutcome {
  const { rawToken, context } = input;
  if (rawToken.startsWith("<") && rawToken.endsWith(">")) {
    const outcome = updateRelativeLinkPath({
      destination: rawToken.slice(1, -1),
      context,
    });
    if (outcome.kind === "refused") return outcome;
    return { kind: "ok", destination: `<${outcome.destination}>` };
  }
  const outcome = updateRelativeLinkPath({ destination: rawToken, context });
  if (outcome.kind === "refused") return outcome;
  return {
    kind: "ok",
    destination: /\s/.test(outcome.destination)
      ? `<${outcome.destination}>`
      : outcome.destination,
  };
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

export function hasValidLinkTitle(rest: string): boolean {
  const pos = skipHorizontalSpace(rest, 0);
  if (pos === rest.length) return true;
  if (pos === 0) return false;
  const closer = titleCloserFor(rest[pos]);
  if (closer === null) return false;
  const titleEnd = findTitleClose(rest, pos + 1, closer);
  if (titleEnd === null) return false;
  return skipHorizontalSpace(rest, titleEnd + 1) === rest.length;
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

export function parseLinkPathSpan(
  line: string,
  openParen: number,
): {
  readonly destStart: number;
  readonly destEnd: number;
  readonly closeParen: number;
} | null {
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

import { lstatSync, readdirSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { bodyLinesWithoutCode } from "../shared/markdown-sections.ts";
import {
  WikiReadRefusal,
  readRootedTextOptional,
} from "../shared/wiki-read.ts";
import { statIfPresent } from "../shared/wiki-walk.ts";
import { wikilinkRuleCode } from "./rules.ts";
import type { RawRumdlFinding } from "./rules.ts";

type WikiFileIndex = {
  readonly relativePaths: ReadonlySet<string>;
  readonly fileNames: ReadonlySet<string>;
};

type ResolvedWikilinkTarget =
  | {
      readonly kind: "path";
      readonly target: string;
      readonly lookup: string;
    }
  | {
      readonly kind: "name";
      readonly target: string;
      readonly lookup: string;
    };

type ParsedWikilinkTarget = { readonly kind: "self" } | ResolvedWikilinkTarget;

type WikilinkOccurrence = {
  readonly column: number;
  readonly embed: boolean;
  readonly rawInner: string;
};

const skippedIndexDirectories = new Set(["node_modules"]);

function addIndexedFile(
  relativePaths: Set<string>,
  fileNames: Set<string>,
  wikiRelativePath: string,
): void {
  const lowerPath = wikiRelativePath.toLowerCase();
  relativePaths.add(lowerPath);
  if (lowerPath.endsWith(".md")) {
    relativePaths.add(lowerPath.slice(0, -3));
  }
  const lowerName = basename(wikiRelativePath).toLowerCase();
  fileNames.add(lowerName);
  if (lowerName.endsWith(".md")) {
    fileNames.add(lowerName.slice(0, -3));
  }
}

function walkIndexFolder(
  wikiRoot: string,
  folder: string,
  relativePaths: Set<string>,
  fileNames: Set<string>,
): void {
  const names = readdirSync(folder);
  for (const name of names) {
    if (name.startsWith(".") || skippedIndexDirectories.has(name)) continue;
    const fullPath = join(folder, name);
    const info = statIfPresent(() =>
      lstatSync(fullPath, { throwIfNoEntry: false }),
    );
    if (info === undefined || info.isSymbolicLink()) continue;
    if (info.isDirectory()) {
      walkIndexFolder(wikiRoot, fullPath, relativePaths, fileNames);
      continue;
    }
    if (info.isFile()) {
      const wikiRelativePath = relative(wikiRoot, fullPath).replaceAll(
        "\\",
        "/",
      );
      addIndexedFile(relativePaths, fileNames, wikiRelativePath);
    }
  }
}

function indexWikiFiles(wikiRoot: string): WikiFileIndex {
  const relativePaths = new Set<string>();
  const fileNames = new Set<string>();
  walkIndexFolder(wikiRoot, wikiRoot, relativePaths, fileNames);
  return { relativePaths, fileNames };
}

function stripAlias(rawInner: string): string {
  const pipeIndex = rawInner.indexOf("|");
  if (pipeIndex === -1) return rawInner;
  if (pipeIndex > 0 && rawInner[pipeIndex - 1] === "\\") {
    return rawInner.slice(0, pipeIndex - 1);
  }
  return rawInner.slice(0, pipeIndex);
}

function parseWikilinkTarget(rawInner: string): ParsedWikilinkTarget {
  const withoutAlias = stripAlias(rawInner);
  const hashIndex = withoutAlias.indexOf("#");
  const withoutFragment =
    hashIndex === -1 ? withoutAlias : withoutAlias.slice(0, hashIndex);
  const target = withoutFragment.trim();
  if (target === "") return { kind: "self" };
  if (target.includes("/")) {
    const normalizedPath = target.startsWith("/") ? target.slice(1) : target;
    return {
      kind: "path",
      target,
      lookup: normalizedPath.toLowerCase(),
    };
  }
  return {
    kind: "name",
    target,
    lookup: target.toLowerCase(),
  };
}

function resolvesInWiki(
  parsed: ResolvedWikilinkTarget,
  index: WikiFileIndex,
): boolean {
  switch (parsed.kind) {
    case "path":
      return index.relativePaths.has(parsed.lookup);
    case "name":
      return index.fileNames.has(parsed.lookup);
    default: {
      const unhandled: never = parsed;
      return unhandled;
    }
  }
}

function scanLineWikilinks(line: string): readonly WikilinkOccurrence[] {
  const occurrences: WikilinkOccurrence[] = [];
  let cursor = 0;
  while (cursor < line.length) {
    const open = line.indexOf("[[", cursor);
    if (open === -1) break;
    const close = line.indexOf("]]", open + 2);
    if (close === -1) break;
    const nextOpen = line.indexOf("[[", open + 2);
    if (nextOpen !== -1 && nextOpen < close) {
      cursor = nextOpen;
      continue;
    }
    const embed = open > 0 && line[open - 1] === "!";
    occurrences.push({
      column: embed ? open : open + 1,
      embed,
      rawInner: line.slice(open + 2, close),
    });
    cursor = close + 2;
  }
  return occurrences;
}

function readCheckedText(
  wikiRoot: string,
  relativePath: string,
): string | null {
  try {
    return readRootedTextOptional(wikiRoot, relativePath);
  } catch (error) {
    if (error instanceof WikiReadRefusal && error.reason === "not-utf8") {
      return null;
    }
    throw error;
  }
}

function collectLineFindings(input: {
  readonly filePath: string;
  readonly line: number;
  readonly bodyText: string;
  readonly index: WikiFileIndex;
  readonly findings: RawRumdlFinding[];
}): void {
  const { filePath, line, bodyText, index, findings } = input;
  for (const occurrence of scanLineWikilinks(bodyText)) {
    const parsed = parseWikilinkTarget(occurrence.rawInner);
    if (parsed.kind === "self" || resolvesInWiki(parsed, index)) continue;
    findings.push({
      file: filePath,
      line,
      column: occurrence.column,
      rule: wikilinkRuleCode,
      message: occurrence.embed
        ? `Wikilink embed '${parsed.target}' leads to no file in this wiki.`
        : `Wikilink '${parsed.target}' leads to no file in this wiki.`,
      severity: "warning",
      fixable: false,
    });
  }
}

export function deadWikilinkFindings(
  wikiRoot: string,
  files: readonly string[],
): readonly RawRumdlFinding[] {
  if (files.length === 0) return [];
  const index = indexWikiFiles(wikiRoot);
  const findings: RawRumdlFinding[] = [];
  for (const filePath of files) {
    const relativePath = relative(wikiRoot, filePath).replaceAll("\\", "/");
    const text = readCheckedText(wikiRoot, relativePath);
    if (text === null) continue;
    for (const bodyLine of bodyLinesWithoutCode(text)) {
      collectLineFindings({
        filePath,
        line: bodyLine.line,
        bodyText: bodyLine.text,
        index,
        findings,
      });
    }
  }
  return findings;
}

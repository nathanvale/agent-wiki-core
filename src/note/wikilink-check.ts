import { basename, posix } from "node:path";
import { bodyLinesWithoutCode } from "../shared/markdown-sections.ts";
import { wikilinkRuleCode } from "./rules.ts";
import type { RawRumdlFinding } from "./rules.ts";

type WikiFileIndex = {
  readonly relativePaths: ReadonlySet<string>;
  readonly pathSuffixes: ReadonlySet<string>;
  readonly fileNames: ReadonlySet<string>;
};

type ResolvedWikilinkTarget =
  | {
      readonly kind: "relative-path";
      readonly target: string;
      readonly lookup: string;
    }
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

type CheckedFileText = {
  readonly filePath: string;
  readonly relativePath: string;
  readonly text: string;
};

function addPathAndStem(set: Set<string>, value: string): void {
  set.add(value);
  if (value.endsWith(".md")) {
    set.add(value.slice(0, -3));
  }
}

function indexWikiFilePaths(wikiFilePaths: readonly string[]): WikiFileIndex {
  const relativePaths = new Set<string>();
  const pathSuffixes = new Set<string>();
  const fileNames = new Set<string>();
  for (const wikiRelativePath of wikiFilePaths) {
    const lowerPath = wikiRelativePath.toLowerCase();
    addPathAndStem(relativePaths, lowerPath);
    const segments = lowerPath.split("/");
    for (let start = 0; start < segments.length; start += 1) {
      addPathAndStem(pathSuffixes, segments.slice(start).join("/"));
    }
    const lowerName = basename(wikiRelativePath).toLowerCase();
    addPathAndStem(fileNames, lowerName);
  }
  return { relativePaths, pathSuffixes, fileNames };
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
  if (target.startsWith("./") || target.startsWith("../")) {
    return {
      kind: "relative-path",
      target,
      lookup: target.toLowerCase(),
    };
  }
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

function resolveRelativePathInWiki(
  noteRelativePath: string,
  lookup: string,
  index: WikiFileIndex,
): boolean {
  const noteFolder = posix.dirname(noteRelativePath.toLowerCase());
  const resolved = posix.normalize(posix.join(noteFolder, lookup));
  if (
    resolved === "." ||
    resolved === ".." ||
    resolved.startsWith("../") ||
    resolved.startsWith("/")
  ) {
    return false;
  }
  return index.relativePaths.has(resolved);
}

function resolvesInWiki(
  parsed: ResolvedWikilinkTarget,
  noteRelativePath: string,
  index: WikiFileIndex,
): boolean {
  switch (parsed.kind) {
    case "relative-path":
      return resolveRelativePathInWiki(noteRelativePath, parsed.lookup, index);
    case "path":
      return index.pathSuffixes.has(parsed.lookup);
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

function collectLineFindings(input: {
  readonly filePath: string;
  readonly noteRelativePath: string;
  readonly line: number;
  readonly bodyText: string;
  readonly index: WikiFileIndex;
  readonly findings: RawRumdlFinding[];
}): void {
  const { filePath, noteRelativePath, line, bodyText, index, findings } = input;
  for (const occurrence of scanLineWikilinks(bodyText)) {
    const parsed = parseWikilinkTarget(occurrence.rawInner);
    if (
      parsed.kind === "self" ||
      resolvesInWiki(parsed, noteRelativePath, index)
    ) {
      continue;
    }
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

export function deadWikilinkFindings(input: {
  readonly wikiFilePaths: readonly string[];
  readonly checkedFiles: readonly CheckedFileText[];
}): readonly RawRumdlFinding[] {
  if (input.checkedFiles.length === 0) return [];
  const index = indexWikiFilePaths(input.wikiFilePaths);
  const findings: RawRumdlFinding[] = [];
  for (const checkedFile of input.checkedFiles) {
    for (const bodyLine of bodyLinesWithoutCode(checkedFile.text)) {
      collectLineFindings({
        filePath: checkedFile.filePath,
        noteRelativePath: checkedFile.relativePath,
        line: bodyLine.line,
        bodyText: bodyLine.text,
        index,
        findings,
      });
    }
  }
  return findings;
}

import { existsSync, readFileSync, realpathSync } from "node:fs";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
} from "node:path";
import {
  type DocPointerFailure,
  type RecordedDocPointerEntry,
  reconcileRecordedDocPointers,
} from "./recorded-doc-pointers.ts";

const agentDocGlobs = [
  "AGENTS.md",
  "CODING_STANDARDS.md",
  "GLOSSARY.md",
  "GLOSSARY-MAP.md",
  "docs/**/*.md",
  ".agents/skills/maintain-agent-wiki-core/**/*.md",
] as const;

const consumerWikiPrefixes = ["wiki/", "templates/"] as const;

const imageLinkPattern = /!\[[^\]]*\](?:\([^)\n]*\)|\[[^\]]*\])/g;
const bracketCodeSpanPattern = /`[^`\n]*[[\]][^`\n]*`/g;
const inlineLinkPattern =
  /(?<!!)\[[^\]]*\]\(\s*(?:<([^>\n]+)>|([^)\s]+))(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?\s*\)/g;
const referenceDefPattern =
  /^ {0,3}\[([^\]]+)\]:\s*(?:<([^>\n]+)>|(\S+))(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?\s*$/;
const referenceLinkPattern = /(?<![![])\[([^\]]*)\](?:\[([^\]]*)\]|(?![([:]))/g;
const backtickPattern = /`([^`\n]+)`/g;
const pathShape = /^[\w.@-]+(?:\/[\w.@-]+)+\/?(?:#[\w-]+)?$/;
const rootAnchorShape = /^[\w.-]+\.md#[\w-]+$/;
const rootFileShape = /^[\w.-]+\.(?:md|json|toml|mjs|cjs|js|ts|ya?ml|lock)$/;
const knownPathExtension =
  /\.(?:ts|tsx|js|mjs|cjs|json|md|toml|ya?ml|sh|base|sql)$/;
const beginBlockPattern = /^<!--\s*BEGIN:([^\s>]+)\s*-->$/;
const endBlockPattern = /^<!--\s*END:([^\s>]+)\s*-->$/;
const fenceOpenPattern = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const fenceClosePattern = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

type FenceState = {
  readonly char: "`" | "~";
  readonly length: number;
};

type FenceStep = {
  readonly fence: FenceState | undefined;
  readonly isFenceLine: boolean;
};

type UnfencedLine = {
  readonly index: number;
  readonly text: string;
};

type DocPointer = {
  readonly file: string;
  readonly line: number;
  readonly kind: "link" | "path";
  readonly target: string;
};

export function listAgentDocs(repoRoot: string): readonly string[] {
  const found = new Set<string>();
  for (const pattern of agentDocGlobs) {
    for (const match of new Bun.Glob(pattern).scanSync({ cwd: repoRoot })) {
      found.add(match);
    }
  }
  return [...found].sort();
}

export type TrackedRepoIndex = {
  readonly rootFiles: ReadonlySet<string>;
  readonly nestedBaseNames: ReadonlySet<string>;
  readonly topLevelFolders: ReadonlySet<string>;
};

export function createTrackedRepoIndex(
  tracked: readonly string[],
): TrackedRepoIndex {
  const rootFiles = new Set<string>();
  const nestedBaseNames = new Set<string>();
  const topLevelFolders = new Set<string>();
  for (const file of tracked) {
    const slashIndex = file.indexOf("/");
    if (slashIndex === -1) {
      rootFiles.add(file);
    } else {
      topLevelFolders.add(file.slice(0, slashIndex));
      nestedBaseNames.add(basename(file));
    }
  }
  return { rootFiles, nestedBaseNames, topLevelFolders };
}

function editDistance(first: string, second: string): number {
  let previous = Array.from({ length: second.length + 1 }, (_, i) => i);
  for (let row = 1; row <= first.length; row += 1) {
    const current: number[] = [row];
    for (let col = 1; col <= second.length; col += 1) {
      const cost = first[row - 1] === second[col - 1] ? 0 : 1;
      current[col] = Math.min(
        (previous[col] ?? 0) + 1,
        (current[col - 1] ?? 0) + 1,
        (previous[col - 1] ?? 0) + cost,
      );
    }
    previous = current;
  }
  return previous[second.length] ?? 0;
}

function isNearName(
  target: string,
  candidates: ReadonlySet<string>,
  maxDistance: number,
): boolean {
  const lower = target.toLowerCase();
  for (const candidate of candidates) {
    if (Math.abs(candidate.length - lower.length) > maxDistance) continue;
    if (editDistance(lower, candidate.toLowerCase()) <= maxDistance) {
      return true;
    }
  }
  return false;
}

export function isRootFilePointer(
  target: string,
  trackedIndex: TrackedRepoIndex,
): boolean {
  if (!rootFileShape.test(target)) return false;
  if (trackedIndex.rootFiles.has(target)) return true;
  if (trackedIndex.nestedBaseNames.has(target)) return false;
  return isNearName(target, trackedIndex.rootFiles, 2);
}

function slugOf(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/`/g, "")
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

function openFenceFrom(line: string): FenceState | undefined {
  const match = fenceOpenPattern.exec(line);
  const marker = match?.[1];
  const info = match?.[2] ?? "";
  if (marker === undefined) return undefined;
  const char: "`" | "~" = marker[0] === "`" ? "`" : "~";
  if (char === "`" && info.includes("`")) return undefined;
  return { char, length: marker.length };
}

function closesFence(open: FenceState, line: string): boolean {
  const match = fenceClosePattern.exec(line);
  const marker = match?.[1];
  if (marker === undefined) return false;
  return marker[0] === open.char && marker.length >= open.length;
}

function stepFence(open: FenceState | undefined, line: string): FenceStep {
  if (open === undefined) {
    const next = openFenceFrom(line);
    return next === undefined
      ? { fence: undefined, isFenceLine: false }
      : { fence: next, isFenceLine: true };
  }
  if (closesFence(open, line)) {
    return { fence: undefined, isFenceLine: true };
  }
  return { fence: open, isFenceLine: false };
}

function unfencedLines(lines: readonly string[]): readonly UnfencedLine[] {
  const result: UnfencedLine[] = [];
  let fence: FenceState | undefined;
  for (const [index, text] of lines.entries()) {
    const step = stepFence(fence, text);
    fence = step.fence;
    if (step.isFenceLine || fence !== undefined) continue;
    result.push({ index, text });
  }
  return result;
}

function headingSlugsOf(text: string): ReadonlySet<string> {
  const slugs = new Set<string>();
  const counts = new Map<string, number>();
  for (const { text: line } of unfencedLines(text.split(/\r?\n/))) {
    const heading = /^#{1,6}\s+(.*?)\s*#*$/.exec(line);
    if (heading?.[1] === undefined) continue;
    const base = slugOf(heading[1]);
    let candidate = base;
    let count = counts.get(base) ?? 0;
    while (slugs.has(candidate)) {
      count += 1;
      candidate = `${base}-${String(count)}`;
    }
    counts.set(base, count);
    slugs.add(candidate);
  }
  return slugs;
}

function normalizeRefLabel(label: string): string {
  return label.trim().replace(/\s+/g, " ").toLowerCase();
}

function referenceDefinitionsOf(
  lines: readonly string[],
): ReadonlyMap<string, string> {
  const definitions = new Map<string, string>();
  for (const { text: line } of unfencedLines(lines)) {
    const match = referenceDefPattern.exec(line);
    const label = match?.[1];
    const target = match?.[2] ?? match?.[3];
    if (label === undefined || target === undefined) continue;
    const normalized = normalizeRefLabel(label);
    if (normalized.startsWith("^")) continue;
    if (!definitions.has(normalized)) definitions.set(normalized, target);
  }
  return definitions;
}

function isLocalLinkTarget(target: string): boolean {
  return target !== "" && !/^(?:[a-z]+:|\/\/|#\^)/i.test(target);
}

function linkTargets(
  text: string,
  refDefs: ReadonlyMap<string, string>,
): readonly string[] {
  if (referenceDefPattern.test(text)) return [];
  const inline = [...text.matchAll(inlineLinkPattern)]
    .map((match) => match[1] ?? match[2] ?? "")
    .filter(isLocalLinkTarget);
  const withoutInline = text
    .replace(bracketCodeSpanPattern, "")
    .replace(imageLinkPattern, "")
    .replace(inlineLinkPattern, "");
  const reference: string[] = [];
  for (const match of withoutInline.matchAll(referenceLinkPattern)) {
    const label =
      match[2] !== undefined && match[2] !== "" ? match[2] : (match[1] ?? "");
    const resolved = refDefs.get(normalizeRefLabel(label));
    if (resolved !== undefined && isLocalLinkTarget(resolved)) {
      reference.push(resolved);
    }
  }
  return [...inline, ...reference];
}

function isConsumerWikiPath(target: string): boolean {
  return consumerWikiPrefixes.some((prefix) => target.startsWith(prefix));
}

function looksLikeRepositoryPath(target: string): boolean {
  const [pathOnly = "", anchor] = target.split("#");
  if (
    anchor !== undefined ||
    pathOnly.endsWith("/") ||
    knownPathExtension.test(pathOnly)
  ) {
    return true;
  }
  return pathOnly.split("/").filter(Boolean).length >= 3;
}

function isMisspeltTopLevelFolder(
  firstSegment: string,
  topLevelFolders: ReadonlySet<string>,
): boolean {
  if (topLevelFolders.has(firstSegment)) return false;
  return isNearName(firstSegment, topLevelFolders, 2);
}

function isRepositoryPath(
  repoRoot: string,
  target: string,
  trackedIndex: TrackedRepoIndex,
): boolean {
  if (isConsumerWikiPath(target)) return false;
  if (
    target.startsWith("@") ||
    target.startsWith("./") ||
    target.startsWith("../")
  ) {
    return false;
  }
  if (rootAnchorShape.test(target) || isRootFilePointer(target, trackedIndex)) {
    return true;
  }
  if (!pathShape.test(target)) return false;
  const firstSegment = target.split("/")[0] ?? "";
  if (firstSegment === "." || firstSegment === "..") return false;
  if (existsSync(join(repoRoot, firstSegment))) return true;
  return (
    isMisspeltTopLevelFolder(firstSegment, trackedIndex.topLevelFolders) &&
    looksLikeRepositoryPath(target)
  );
}

function pathTargets(
  repoRoot: string,
  text: string,
  trackedIndex: TrackedRepoIndex,
): readonly string[] {
  return [...text.replace(inlineLinkPattern, "").matchAll(backtickPattern)]
    .map((match) => match[1] ?? "")
    .filter((target) => isRepositoryPath(repoRoot, target, trackedIndex));
}

function isSkippedBlockName(name: string): boolean {
  return (
    name.startsWith("agent-repo-template-") || name === "turborepo-agent-rules"
  );
}

function skippedBlockLines(lines: readonly string[]): ReadonlySet<number> {
  const skipped = new Set<number>();
  let index = 0;
  while (index < lines.length) {
    const match = beginBlockPattern.exec((lines[index] ?? "").trim());
    const name = match?.[1];
    if (name !== undefined && isSkippedBlockName(name)) {
      const endIndex = lines.findIndex((line, candidate) => {
        if (candidate <= index) return false;
        const close = endBlockPattern.exec(line.trim());
        return close?.[1] === name;
      });
      if (endIndex !== -1) {
        for (let lineIndex = index; lineIndex <= endIndex; lineIndex += 1) {
          skipped.add(lineIndex);
        }
        index = endIndex + 1;
        continue;
      }
    }
    index += 1;
  }
  return skipped;
}

function linePointers(options: {
  readonly repoRoot: string;
  readonly file: string;
  readonly line: number;
  readonly text: string;
  readonly inOwnedBlock: boolean;
  readonly refDefs: ReadonlyMap<string, string>;
  readonly trackedIndex: TrackedRepoIndex;
}): readonly DocPointer[] {
  const links: DocPointer[] = linkTargets(options.text, options.refDefs).map(
    (target) => ({
      file: options.file,
      line: options.line,
      kind: "link",
      target,
    }),
  );
  if (options.inOwnedBlock) return links;
  const paths: DocPointer[] = pathTargets(
    options.repoRoot,
    options.text,
    options.trackedIndex,
  ).map((target) => ({
    file: options.file,
    line: options.line,
    kind: "path",
    target,
  }));
  return [...links, ...paths];
}

export function pointersInText(
  repoRoot: string,
  file: string,
  content: string,
  trackedIndex: TrackedRepoIndex,
): readonly DocPointer[] {
  const lines = content.split(/\r?\n/);
  const ownedLines = skippedBlockLines(lines);
  const refDefs = referenceDefinitionsOf(lines);
  const pointers: DocPointer[] = [];
  for (const { index, text } of unfencedLines(lines)) {
    pointers.push(
      ...linePointers({
        repoRoot,
        file,
        line: index + 1,
        text,
        inOwnedBlock: ownedLines.has(index),
        refDefs,
        trackedIndex,
      }),
    );
  }
  return pointers;
}

export function insideRoot(
  realRoot: string,
  candidate: string,
): string | undefined {
  if (!existsSync(candidate)) return undefined;
  const realTarget = realpathSync(candidate);
  const rel = relative(realRoot, realTarget);
  if (rel.startsWith("..") || isAbsolute(rel)) return undefined;
  return realTarget;
}

function candidatesFor(
  realRoot: string,
  pointer: DocPointer,
  pathPart: string,
): readonly string[] {
  const from = dirname(join(realRoot, pointer.file));
  if (pointer.kind === "link") {
    if (pathPart === "") return [resolve(realRoot, pointer.file)];
    if (pathPart.startsWith("/")) {
      return [resolve(realRoot, pathPart.slice(1))];
    }
    return [resolve(from, pathPart)];
  }
  return [resolve(realRoot, pathPart), resolve(from, pathPart)];
}

function problemWith(
  realRoot: string,
  pointer: DocPointer,
  slugCache: Map<string, ReadonlySet<string>>,
): DocPointerFailure | undefined {
  const [pathPart = "", anchor] = pointer.target.split("#");
  const target = candidatesFor(realRoot, pointer, pathPart)
    .map((candidate) => insideRoot(realRoot, candidate))
    .find((resolved) => resolved !== undefined);
  if (target === undefined) {
    return {
      file: pointer.file,
      line: pointer.line,
      target: pointer.target,
      message: `${pointer.file}:${String(pointer.line)} ${pointer.target} does not exist. Repair: fix the path or remove the pointer.`,
    };
  }
  if (anchor !== undefined && target.endsWith(".md")) {
    const rel = relative(realRoot, target);
    let slugs = slugCache.get(rel);
    if (slugs === undefined) {
      slugs = headingSlugsOf(readFileSync(target, "utf8"));
      slugCache.set(rel, slugs);
    }
    if (!slugs.has(anchor)) {
      return {
        file: pointer.file,
        line: pointer.line,
        target: pointer.target,
        message: `${pointer.file}:${String(pointer.line)} ${pointer.target} has no heading anchor #${anchor}. Repair: use a heading that exists in ${rel}.`,
      };
    }
  }
  return undefined;
}

export function evaluatePointers(options: {
  readonly repoRoot: string;
  readonly pointers: readonly DocPointer[];
  readonly recorded: readonly RecordedDocPointerEntry[];
}): readonly string[] {
  const realRoot = realpathSync(options.repoRoot);
  const slugCache = new Map<string, ReadonlySet<string>>();
  const findings = options.pointers.flatMap((pointer) => {
    const finding = problemWith(realRoot, pointer, slugCache);
    return finding === undefined ? [] : [finding];
  });
  return reconcileRecordedDocPointers({
    scope: "agent-doc-pointers",
    findings,
    recorded: options.recorded,
  });
}

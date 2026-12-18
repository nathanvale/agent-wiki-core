import {
  closeSync,
  constants,
  lstatSync,
  openSync,
  readdirSync,
  readlinkSync,
  realpathSync,
} from "node:fs";
import type { BigIntStats } from "node:fs";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  parse,
  relative,
  resolve,
  sep,
} from "node:path";
import { familyTableFileName } from "../shared/family-table.ts";
import { errorCode, isRumdlMarkdownName } from "../shared/rumdl-config.ts";
import {
  ownedFolders,
  statIfPresent,
  wikiRootRefusal,
} from "../shared/wiki-walk.ts";
import {
  agentGuardMissingWikiRootMessage,
  agentGuardRefusalMessage,
  agentGuardUnreadableFolderRefusal,
  agentGuardUnreadableRequestMessage,
  agentHarnessMarkers,
  weeklyLogFolderName,
  wikiCommandMarker,
} from "./rules.ts";
import type { EditDecision, EditRefusalReason } from "./rules.ts";

export {
  agentGuardMissingWikiRootMessage,
  agentGuardRefusalMessage,
  agentGuardUnreadableRequestMessage,
  agentHarnessMarkers,
  wikiCommandMarker,
};
export type { EditDecision, EditRefusalReason };

const notesFolderName = ownedFolders[0];
const maxSymlinkHops = 40;
const caseInsensitiveFilesystem =
  process.platform === "darwin" || process.platform === "win32";
const normalizationInsensitiveFilesystem = process.platform === "darwin";
const segmentSeparator = process.platform === "win32" ? /[\\/]+/ : /\/+/;

type GuardedRoots = {
  readonly realRoot: string;
  readonly notesFolder: string | null;
  readonly weeklyLogFolder: string;
};

type ResolvedTarget =
  | { readonly kind: "resolved"; readonly path: string }
  | { readonly kind: "link" };

type FileIdentity = {
  readonly dev: bigint;
  readonly ino: bigint;
};

type FolderMatchScope = "markdown-only" | "all-files";

type HardLinkCheck =
  | { readonly kind: "none" }
  | { readonly kind: "match"; readonly reason: "note" | "weekly-log" }
  | { readonly kind: "link" }
  | { readonly kind: "unreadable-folder"; readonly folder: string };

function normalizeForComparison(pathText: string): string {
  const composed = normalizationInsensitiveFilesystem
    ? pathText.normalize("NFC")
    : pathText;
  return caseInsensitiveFilesystem ? composed.toLowerCase() : composed;
}

function isInsideFolder(candidate: string, folder: string): boolean {
  const rel = relative(
    normalizeForComparison(folder),
    normalizeForComparison(candidate),
  );
  return (
    rel !== "" &&
    rel !== ".." &&
    !rel.startsWith(`..${sep}`) &&
    !isAbsolute(rel)
  );
}

function isInsideGuardedFolder(
  candidate: string,
  roots: GuardedRoots,
): boolean {
  if (
    roots.notesFolder !== null &&
    isInsideFolder(candidate, roots.notesFolder)
  ) {
    return true;
  }
  return (
    normalizeForComparison(candidate) ===
      normalizeForComparison(roots.weeklyLogFolder) ||
    isInsideFolder(candidate, roots.weeklyLogFolder)
  );
}

function canOpenFamilyTable(wikiRoot: string): boolean {
  const tablePath = join(wikiRoot, familyTableFileName);
  const info = statIfPresent(() =>
    lstatSync(tablePath, { throwIfNoEntry: false }),
  );
  if (info === undefined || !info.isFile()) return false;
  let descriptor: number | undefined;
  try {
    descriptor = openSync(tablePath, constants.O_RDONLY);
    return true;
  } catch (error) {
    if (errorCode(error) !== undefined) return false;
    throw error;
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

function lstatForWalk(
  pathText: string,
):
  | { readonly kind: "missing" }
  | { readonly kind: "error" }
  | { readonly kind: "entry"; readonly isSymbolicLink: boolean } {
  try {
    const info = statIfPresent(() =>
      lstatSync(pathText, { throwIfNoEntry: false }),
    );
    if (info === undefined) return { kind: "missing" };
    return { kind: "entry", isSymbolicLink: info.isSymbolicLink() };
  } catch (error) {
    if (errorCode(error) !== undefined) return { kind: "error" };
    throw error;
  }
}

function isRemoteWikiRoot(wikiRoot: string): boolean {
  const entry = lstatForWalk(join(wikiRoot, notesFolderName));
  if (entry.kind !== "missing") return false;
  return canOpenFamilyTable(wikiRoot);
}

function segmentsOf(pathText: string): string[] {
  const rootPrefix = parse(pathText).root;
  const remainder = pathText.slice(rootPrefix.length);
  return remainder
    .split(segmentSeparator)
    .filter((segment) => segment !== "" && segment !== ".");
}

type WalkState = {
  current: string;
  readonly queue: string[];
  hops: number;
};

function expandSymlink(
  state: WalkState,
  linkPath: string,
  roots: GuardedRoots,
): "link" | "continue" {
  if (isInsideGuardedFolder(linkPath, roots)) {
    return "link";
  }
  state.hops += 1;
  if (state.hops > maxSymlinkHops) {
    return "link";
  }
  let linkTarget: string;
  try {
    linkTarget = readlinkSync(linkPath);
  } catch (error) {
    if (errorCode(error) !== undefined) return "link";
    throw error;
  }
  if (isAbsolute(linkTarget)) {
    state.current = parse(linkTarget).root;
  }
  state.queue.unshift(...segmentsOf(linkTarget));
  return "continue";
}

function resolveRealPath(pathText: string): string | null {
  try {
    return realpathSync.native(pathText);
  } catch (error) {
    if (errorCode(error) !== undefined) return null;
    throw error;
  }
}

function stepInto(
  state: WalkState,
  next: string,
  roots: GuardedRoots,
): "link" | "continue" {
  const entry = lstatForWalk(next);
  if (entry.kind === "error") return "link";
  if (entry.kind === "missing") {
    state.current = next;
    return "continue";
  }
  if (entry.isSymbolicLink) return expandSymlink(state, next, roots);
  const realNext = resolveRealPath(next);
  if (realNext === null) return "link";
  state.current = realNext;
  return "continue";
}

function resolveTarget(
  targetPath: string,
  roots: GuardedRoots,
): ResolvedTarget {
  const state: WalkState = {
    current: isAbsolute(targetPath) ? parse(targetPath).root : roots.realRoot,
    queue: segmentsOf(targetPath),
    hops: 0,
  };

  while (state.queue.length > 0) {
    const segment = state.queue.shift();
    if (segment === undefined) break;
    if (segment === "..") {
      state.current = dirname(state.current);
      continue;
    }
    if (stepInto(state, join(state.current, segment), roots) === "link") {
      return { kind: "link" };
    }
  }

  return { kind: "resolved", path: state.current };
}

type BigIntStatResult =
  | { readonly kind: "missing" }
  | { readonly kind: "error" }
  | { readonly kind: "entry"; readonly info: BigIntStats };

function lstatBigInt(pathText: string): BigIntStatResult {
  try {
    const info = lstatSync(pathText, { bigint: true, throwIfNoEntry: false });
    if (info === undefined) return { kind: "missing" };
    return { kind: "entry", info };
  } catch (error) {
    if (errorCode(error) === "ENOTDIR") return { kind: "missing" };
    return { kind: "error" };
  }
}

type FolderMatchOutcome =
  | { readonly kind: "none" }
  | { readonly kind: "match" }
  | { readonly kind: "link" }
  | { readonly kind: "unreadable-folder"; readonly folder: string };

function guardedFolderLabel(realRoot: string, folder: string): string {
  const rel = relative(realRoot, folder);
  if (rel === "" || rel === "." || rel.startsWith("..") || isAbsolute(rel)) {
    return basename(folder);
  }
  return rel.split(sep).join("/");
}

function entryHardLinkMatch(
  folder: string,
  name: string,
  target: FileIdentity,
  scope: FolderMatchScope,
): FolderMatchOutcome {
  const entryPath = join(folder, name);
  const entry = lstatBigInt(entryPath);
  if (entry.kind === "error") {
    return { kind: "unreadable-folder", folder };
  }
  if (entry.kind === "missing" || entry.info.isSymbolicLink()) {
    return { kind: "none" };
  }
  if (entry.info.isDirectory()) {
    return folderHasHardLinkMatch(entryPath, target, scope);
  }
  if (!entry.info.isFile()) return { kind: "none" };
  if (scope === "markdown-only" && !isRumdlMarkdownName(name)) {
    return { kind: "none" };
  }
  return entry.info.dev === target.dev && entry.info.ino === target.ino
    ? { kind: "match" }
    : { kind: "none" };
}

function folderHasHardLinkMatch(
  folder: string,
  target: FileIdentity,
  scope: FolderMatchScope,
): FolderMatchOutcome {
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return { kind: "none" };
    return { kind: "unreadable-folder", folder };
  }

  for (const name of names) {
    const outcome = entryHardLinkMatch(folder, name, target, scope);
    if (outcome.kind !== "none") return outcome;
  }

  return { kind: "none" };
}

function checkGuardedFolderForHardLink(
  folder: string,
  target: FileIdentity,
  scope: FolderMatchScope,
): FolderMatchOutcome {
  const rootEntry = lstatBigInt(folder);
  if (rootEntry.kind === "error") {
    return { kind: "unreadable-folder", folder };
  }
  if (rootEntry.kind === "missing") return { kind: "none" };
  if (rootEntry.info.isSymbolicLink()) return { kind: "link" };
  if (!rootEntry.info.isDirectory()) return { kind: "none" };
  return folderHasHardLinkMatch(folder, target, scope);
}

function checkHardLink(
  resolvedPath: string,
  roots: GuardedRoots,
): HardLinkCheck {
  const targetEntry = lstatBigInt(resolvedPath);
  if (targetEntry.kind === "error") {
    return { kind: "link" };
  }
  if (
    targetEntry.kind === "missing" ||
    !targetEntry.info.isFile() ||
    targetEntry.info.nlink <= 1n
  ) {
    return { kind: "none" };
  }

  const target: FileIdentity = {
    dev: targetEntry.info.dev,
    ino: targetEntry.info.ino,
  };
  if (roots.notesFolder !== null) {
    const noteMatch = checkGuardedFolderForHardLink(
      roots.notesFolder,
      target,
      "markdown-only",
    );
    if (noteMatch.kind === "match") return { kind: "match", reason: "note" };
    if (noteMatch.kind === "link") return { kind: "link" };
    if (noteMatch.kind === "unreadable-folder") return noteMatch;
  }

  const logMatch = checkGuardedFolderForHardLink(
    roots.weeklyLogFolder,
    target,
    "all-files",
  );
  if (logMatch.kind === "match") return { kind: "match", reason: "weekly-log" };
  if (logMatch.kind === "link") return { kind: "link" };
  if (logMatch.kind === "unreadable-folder") return logMatch;

  return { kind: "none" };
}

function candidateTargetPaths(
  wikiRoot: string,
  targetPath: string,
  realRoot: string,
): readonly string[] {
  const candidates = [targetPath];
  if (!segmentsOf(targetPath).includes("..")) {
    return candidates;
  }
  const lexicalFromReal = resolve(realRoot, targetPath);
  if (!candidates.includes(lexicalFromReal)) {
    candidates.push(lexicalFromReal);
  }
  const lexicalFromInput = resolve(resolve(wikiRoot), targetPath);
  if (!candidates.includes(lexicalFromInput)) {
    candidates.push(lexicalFromInput);
  }
  return candidates;
}

function decideForTargetPath(
  targetPath: string,
  roots: GuardedRoots,
): EditDecision {
  const resolved = resolveTarget(targetPath, roots);
  if (resolved.kind === "link") {
    return refused("link");
  }
  if (
    roots.notesFolder !== null &&
    isInsideFolder(resolved.path, roots.notesFolder) &&
    isRumdlMarkdownName(basename(resolved.path))
  ) {
    return refused("note");
  }
  if (isInsideFolder(resolved.path, roots.weeklyLogFolder)) {
    return refused("weekly-log");
  }
  const hardLink = checkHardLink(resolved.path, roots);
  switch (hardLink.kind) {
    case "none":
      return { kind: "allowed" };
    case "link":
      return refused("link");
    case "match":
      return refused(hardLink.reason);
    case "unreadable-folder":
      return refused(
        "unreadable-folder",
        agentGuardUnreadableFolderRefusal(
          guardedFolderLabel(roots.realRoot, hardLink.folder),
        ),
      );
    default: {
      const unhandled: never = hardLink;
      return unhandled;
    }
  }
}

function refused(
  reason: EditRefusalReason,
  message = agentGuardRefusalMessage,
): EditDecision {
  return { kind: "refused", reason, message };
}

export function editDecision(
  wikiRoot: string,
  targetPath: string,
): EditDecision {
  const rootRefusal = wikiRootRefusal(wikiRoot);
  const remoteRoot = rootRefusal !== null && isRemoteWikiRoot(wikiRoot);
  if (rootRefusal !== null && !remoteRoot) {
    return refused("wiki-root", rootRefusal);
  }

  const realRoot = resolveRealPath(resolve(wikiRoot));
  if (realRoot === null) {
    return refused("wiki-root", "Wiki root path could not be resolved.");
  }
  const roots: GuardedRoots = {
    realRoot,
    notesFolder: remoteRoot ? null : join(realRoot, notesFolderName),
    weeklyLogFolder: join(realRoot, weeklyLogFolderName),
  };

  for (const candidate of candidateTargetPaths(
    wikiRoot,
    targetPath,
    realRoot,
  )) {
    const decision = decideForTargetPath(candidate, roots);
    if (decision.kind === "refused") {
      return decision;
    }
  }
  return { kind: "allowed" };
}

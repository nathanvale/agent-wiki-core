import {
  closeSync,
  constants,
  lstatSync,
  openSync,
  readlinkSync,
  realpathSync,
} from "node:fs";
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
import { isRumdlMarkdownName } from "../shared/rumdl-config.ts";
import {
  ownedFolders,
  statIfPresent,
  wikiRootRefusal,
} from "../shared/wiki-walk.ts";
import {
  agentGuardRefusalMessage,
  agentGuardUnreadableRequestMessage,
  agentHarnessMarkers,
  weeklyLogFolderName,
  wikiCommandMarker,
} from "./rules.ts";
import type { EditDecision, EditRefusalReason } from "./rules.ts";

export {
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
const segmentSeparator = process.platform === "win32" ? /[\\/]+/ : /\/+/;

type GuardedRoots = {
  readonly realRoot: string;
  readonly notesFolder: string | null;
  readonly weeklyLogFolder: string;
};

type ResolvedTarget =
  | { readonly kind: "resolved"; readonly path: string }
  | { readonly kind: "link" };

function normalizeForComparison(pathText: string): string {
  return caseInsensitiveFilesystem ? pathText.toLowerCase() : pathText;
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
  } catch {
    return false;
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
  } catch {
    return { kind: "error" };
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
  } catch {
    return "link";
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
  } catch {
    return null;
  }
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
    const next = join(state.current, segment);
    const entry = lstatForWalk(next);
    if (entry.kind === "error") return { kind: "link" };
    if (entry.kind === "missing") {
      state.current = next;
      continue;
    }
    if (!entry.isSymbolicLink) {
      state.current = next;
      continue;
    }
    if (expandSymlink(state, next, roots) === "link") {
      return { kind: "link" };
    }
  }

  return { kind: "resolved", path: state.current };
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
  return { kind: "allowed" };
}

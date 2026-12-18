import {
  closeSync,
  constants,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  rmdirSync,
  unlinkSync,
} from "node:fs";
import type { Stats } from "node:fs";
import { isAbsolute, join, resolve, sep } from "node:path";
import type { RootedRefusal } from "agent-cli-kernel/rooted-file";
import {
  readEntryInfoOptional,
  relativeInsideRoot,
  resolveRootPair,
} from "./rooted-paths.ts";
import type { RootPair } from "./rooted-paths.ts";
import { errorCode } from "./rumdl-config.ts";
import { textOrder } from "./text/rules.ts";
import { refusalLine } from "./refusal-line.ts";

export type WikiWriteSeam = {
  readonly fsyncFile?: (fd: number, path: string) => void;
  readonly rename?: (fromPath: string, toPath: string) => void;
  readonly unlink?: (path: string) => void;
  readonly fsyncFolder?: (folderPath: string) => void;
};

export type WikiWriteRefusalReason =
  | RootedRefusal["reason"]
  | "missing-root"
  | "missing-file"
  | "read-back-mismatch"
  | "target-changed";

export class WikiWriteRefusal extends Error {
  readonly path: string;
  readonly reason: WikiWriteRefusalReason;

  constructor(path: string, reason: WikiWriteRefusalReason, message: string) {
    super(message);
    this.name = "WikiWriteRefusal";
    this.path = path;
    this.reason = reason;
  }
}

function writeRefusal(
  path: string,
  reason: WikiWriteRefusalReason,
  problem: string,
  repair: string,
): WikiWriteRefusal {
  return new WikiWriteRefusal(path, reason, refusalLine({ problem, repair }));
}

export function requireWriteRootPair(wikiRoot: string): RootPair {
  const resolved = resolveRootPair(wikiRoot);
  if (resolved.kind === "missing") {
    throw writeRefusal(
      wikiRoot,
      "missing-root",
      `${wikiRoot} does not exist.`,
      "pass an existing wiki root folder.",
    );
  }
  if (resolved.kind === "not-folder") {
    throw writeRefusal(
      wikiRoot,
      "not-regular",
      `${wikiRoot} is not a folder.`,
      "pass an existing folder as the wiki root.",
    );
  }
  return resolved.root;
}

export function pathStepsInsideRoot(
  root: { readonly resolvedRoot: string; readonly realRoot: string },
  relativePath: string,
): readonly string[] {
  const { resolvedRoot, realRoot } = root;
  const normalized = relativePath.replaceAll("\\", "/");
  if (normalized.split("/").includes("..")) {
    throw writeRefusal(
      relativePath,
      "parent-step",
      `${relativePath} contains a ".." segment.`,
      `pass a path inside ${realRoot} without "..".`,
    );
  }
  const rel = isAbsolute(relativePath)
    ? (relativeInsideRoot(resolvedRoot, resolve(relativePath)) ??
      relativeInsideRoot(realRoot, resolve(relativePath)))
    : relativeInsideRoot(realRoot, resolve(realRoot, relativePath));
  if (rel === undefined) {
    throw writeRefusal(
      relativePath,
      "outside-root",
      `${relativePath} is outside root ${realRoot}.`,
      `pass a path inside ${realRoot}.`,
    );
  }
  if (rel === "") {
    throw writeRefusal(
      relativePath,
      "not-regular",
      `${relativePath} is the root folder, not a file.`,
      `pass a file path inside ${realRoot}.`,
    );
  }
  return rel.split(sep);
}

export function commitFolderOnDisk(
  folderPath: string,
  fileSeam?: WikiWriteSeam,
): void {
  if (fileSeam?.fsyncFolder !== undefined) {
    fileSeam.fsyncFolder(folderPath);
    return;
  }
  const fd = openSync(
    folderPath,
    constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
  );
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function ensureMissingAncestor(
  parent: string,
  current: string,
  realRoot: string,
  originalPath: string,
  mode: "require" | "allow-missing" | "create",
  fileSeam?: WikiWriteSeam,
): void {
  if (mode === "allow-missing") return;
  if (mode === "require") {
    throw writeRefusal(
      originalPath,
      "not-regular",
      `${originalPath} parent folder ${current} is missing.`,
      `create the folder inside ${realRoot} and retry.`,
    );
  }
  mkdirSync(current);
  const created = readEntryInfoOptional(current);
  if (
    created === undefined ||
    created.isSymbolicLink() ||
    !created.isDirectory()
  ) {
    throw writeRefusal(
      originalPath,
      "linked-folder",
      `${originalPath} parent folder ${current} is not a real folder.`,
      `replace it with a real folder inside ${realRoot}.`,
    );
  }
  commitFolderOnDisk(parent, fileSeam);
}

export function walkParentFolders(
  realRoot: string,
  parentSegments: readonly string[],
  originalPath: string,
  mode: "require" | "allow-missing" | "create",
  fileSeam?: WikiWriteSeam,
): string {
  let current = realRoot;
  for (const segment of parentSegments) {
    const parent = current;
    current = join(current, segment);
    const entry = readEntryInfoOptional(current);
    if (entry === undefined) {
      ensureMissingAncestor(
        parent,
        current,
        realRoot,
        originalPath,
        mode,
        fileSeam,
      );
      continue;
    }
    if (entry.isSymbolicLink()) {
      throw writeRefusal(
        originalPath,
        "linked-folder",
        `${originalPath} crosses linked folder ${current}.`,
        `replace the symbolic link with a real folder inside ${realRoot}.`,
      );
    }
    if (!entry.isDirectory()) {
      throw writeRefusal(
        originalPath,
        "not-regular",
        `${originalPath} has non-folder ancestor ${current}.`,
        "pass a file path whose parent levels are folders.",
      );
    }
  }
  return current;
}

export function assertPlainFileEntry(
  fullPath: string,
  realRoot: string,
  originalPath: string,
): Stats | undefined {
  const entry = readEntryInfoOptional(fullPath);
  if (entry === undefined) return undefined;
  if (entry.isSymbolicLink()) {
    throw writeRefusal(
      originalPath,
      "symbolic-link",
      `${originalPath} is a symbolic link.`,
      `replace or remove the link inside ${realRoot}.`,
    );
  }
  if (!entry.isFile()) {
    throw writeRefusal(
      originalPath,
      "not-regular",
      `${originalPath} is not a regular file.`,
      `replace it with a regular file inside ${realRoot}.`,
    );
  }
  if (entry.nlink !== 1) {
    throw writeRefusal(
      originalPath,
      "hard-link",
      `${originalPath} is a hard link (link count ${String(entry.nlink)}).`,
      "replace it with a copy, or remove the other link.",
    );
  }
  return entry;
}

export function hasRootedEntry(
  wikiRoot: string,
  relativePath: string,
): boolean | null {
  try {
    const root = requireWriteRootPair(wikiRoot);
    const segments = pathStepsInsideRoot(root, relativePath);
    walkParentFolders(
      root.realRoot,
      segments.slice(0, -1),
      relativePath,
      "allow-missing",
    );
    const entry = readEntryInfoOptional(join(root.realRoot, ...segments));
    return entry !== undefined;
  } catch (error) {
    if (error instanceof WikiWriteRefusal || errorCode(error) !== undefined) {
      return null;
    }
    throw error;
  }
}

export type FolderIdentity = {
  readonly dev: number;
  readonly ino: number;
};

export function readFolderIdentity(
  realRoot: string,
  folderSegments: readonly string[],
  originalPath: string,
): FolderIdentity {
  const folderPath = walkParentFolders(
    realRoot,
    folderSegments,
    originalPath,
    "require",
  );
  const entry = readEntryInfoOptional(folderPath);
  if (entry === undefined || entry.isSymbolicLink() || !entry.isDirectory()) {
    throw writeRefusal(
      originalPath,
      "linked-folder",
      `${originalPath} folder ${folderPath} is not a real folder.`,
      `replace it with a real folder inside ${realRoot}.`,
    );
  }
  return { dev: entry.dev, ino: entry.ino };
}

export function assertFolderIdentity(
  realRoot: string,
  folderSegments: readonly string[],
  originalPath: string,
  expected: FolderIdentity,
): string {
  const actual = readFolderIdentity(realRoot, folderSegments, originalPath);
  const folderPath = join(realRoot, ...folderSegments);
  if (actual.dev !== expected.dev || actual.ino !== expected.ino) {
    throw writeRefusal(
      originalPath,
      "outside-root",
      `${originalPath} folder ${folderPath} changed during operation.`,
      "retry once nothing is replacing the path.",
    );
  }
  return folderPath;
}

function readCheckedChildEntry(
  realRoot: string,
  childPath: string,
  originalPath: string,
): Stats | undefined {
  const entry = readEntryInfoOptional(childPath);
  if (entry === undefined) return undefined;
  if (entry.isSymbolicLink()) {
    throw writeRefusal(
      originalPath,
      "symbolic-link",
      `${childPath} is a symbolic link.`,
      `remove the symbolic link inside ${realRoot} directly and retry.`,
    );
  }
  if (!entry.isDirectory() && !entry.isFile()) {
    throw writeRefusal(
      originalPath,
      "not-regular",
      `${childPath} is not a regular file.`,
      "remove it and retry.",
    );
  }
  return entry;
}

function verifyTreeForRemoval(
  realRoot: string,
  folderPath: string,
  originalPath: string,
  verifiedFolders: Map<string, FolderIdentity>,
): void {
  for (const name of readdirSync(folderPath)) {
    const childPath = join(folderPath, name);
    const entry = readCheckedChildEntry(realRoot, childPath, originalPath);
    if (entry === undefined) continue;
    if (entry.isDirectory()) {
      verifiedFolders.set(childPath, { dev: entry.dev, ino: entry.ino });
      verifyTreeForRemoval(realRoot, childPath, originalPath, verifiedFolders);
    }
  }
}

function removeVerifiedTree(
  realRoot: string,
  folderSegments: readonly string[],
  originalPath: string,
  verifiedFolders: ReadonlyMap<string, FolderIdentity>,
): void {
  const folderPath = join(realRoot, ...folderSegments);
  const expected = verifiedFolders.get(folderPath);
  if (expected === undefined) {
    throw writeRefusal(
      originalPath,
      "outside-root",
      `${folderPath} appeared after verification.`,
      "retry once nothing is changing the folder.",
    );
  }
  assertFolderIdentity(realRoot, folderSegments, originalPath, expected);
  for (const name of readdirSync(folderPath)) {
    assertFolderIdentity(realRoot, folderSegments, originalPath, expected);
    const childSegments = [...folderSegments, name];
    const childPath = join(folderPath, name);
    const entry = readCheckedChildEntry(realRoot, childPath, originalPath);
    if (entry === undefined) continue;
    if (entry.isDirectory()) {
      removeVerifiedTree(
        realRoot,
        childSegments,
        originalPath,
        verifiedFolders,
      );
    } else {
      assertFolderIdentity(realRoot, folderSegments, originalPath, expected);
      unlinkSync(childPath);
    }
  }
  assertFolderIdentity(realRoot, folderSegments, originalPath, expected);
  rmdirSync(folderPath);
}

export function removeRootedPath(
  wikiRoot: string,
  relativePath: string,
  fileSeam?: WikiWriteSeam,
): void {
  const root = requireWriteRootPair(wikiRoot);
  const { realRoot } = root;
  const segments = pathStepsInsideRoot(root, relativePath);
  const parentPath = walkParentFolders(
    realRoot,
    segments.slice(0, -1),
    relativePath,
    "allow-missing",
  );
  const targetPath = join(realRoot, ...segments);
  const entry = readEntryInfoOptional(targetPath);
  if (entry === undefined) return;
  if (entry.isSymbolicLink()) {
    throw writeRefusal(
      relativePath,
      "symbolic-link",
      `${relativePath} is a symbolic link.`,
      "remove the symbolic link directly instead of through removeInWiki.",
    );
  }
  if (entry.isFile()) {
    unlinkSync(targetPath);
    commitFolderOnDisk(parentPath, fileSeam);
    return;
  }
  if (entry.isDirectory()) {
    const verifiedFolders = new Map<string, FolderIdentity>([
      [targetPath, { dev: entry.dev, ino: entry.ino }],
    ]);
    verifyTreeForRemoval(realRoot, targetPath, relativePath, verifiedFolders);
    removeVerifiedTree(realRoot, segments, relativePath, verifiedFolders);
    commitFolderOnDisk(parentPath, fileSeam);
    return;
  }
  throw writeRefusal(
    relativePath,
    "not-regular",
    `${relativePath} is not a regular file or folder.`,
    "remove it manually and retry.",
  );
}

export function removePlainRootedFile(
  root: { readonly resolvedRoot: string; readonly realRoot: string },
  relativePath: string,
): void {
  const segments = pathStepsInsideRoot(root, relativePath);
  walkParentFolders(
    root.realRoot,
    segments.slice(0, -1),
    relativePath,
    "require",
  );
  const fullPath = join(root.realRoot, ...segments);
  const entry = assertPlainFileEntry(fullPath, root.realRoot, relativePath);
  if (entry !== undefined) unlinkSync(fullPath);
}

export function removeRootedFile(
  root: { readonly resolvedRoot: string; readonly realRoot: string },
  relativePath: string,
): void {
  try {
    removePlainRootedFile(root, relativePath);
  } catch (error) {
    if (error instanceof WikiWriteRefusal || errorCode(error) !== undefined)
      return;
    throw error;
  }
}

export function listRootedFolderFiles(
  wikiRoot: string,
  folderPath: string,
): readonly string[] {
  const root = requireWriteRootPair(wikiRoot);
  const segments = pathStepsInsideRoot(root, folderPath);
  const targetFolder = walkParentFolders(
    root.realRoot,
    segments,
    folderPath,
    "allow-missing",
  );
  const info = readEntryInfoOptional(targetFolder);
  if (info === undefined) return [];
  const files: string[] = [];
  for (const name of readdirSync(targetFolder).toSorted(textOrder)) {
    const entryPath = join(targetFolder, name);
    const entry = readEntryInfoOptional(entryPath);
    if (entry === undefined || entry.isDirectory()) continue;
    const entryRelativePath = [...segments, name].join("/");
    if (assertPlainFileEntry(entryPath, root.realRoot, entryRelativePath))
      files.push(name);
  }
  return files;
}

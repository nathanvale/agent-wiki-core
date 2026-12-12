import { AsyncLocalStorage } from "node:async_hooks";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
} from "node:fs";
import type { Stats } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { readRootedFile } from "agent-cli-kernel/rooted-file";
import type { RootedRefusal } from "agent-cli-kernel/rooted-file";
import {
  readEntryInfoOptional,
  relativeInsideRoot,
  resolveRootPair,
} from "./rooted-paths.ts";
import type { RootPair } from "./rooted-paths.ts";
import { errorCode } from "./rumdl-config.ts";
import { walkWikiFiles } from "./wiki-walk.ts";
import type { WalkWikiFilesOptions } from "./wiki-walk.ts";

type WikiReadRefusalReason =
  | RootedRefusal["reason"]
  | "not-a-regular-file"
  | "not-utf8";

export const wikiReadRepairText =
  "remove or replace the named entry, then run the command again.";

export class WikiReadRefusal extends Error {
  readonly path: string;
  readonly reason: WikiReadRefusalReason;

  constructor(path: string, reason: WikiReadRefusalReason, message?: string) {
    super(
      message ??
        `${path} cannot be read (${reason}). Repair: ${wikiReadRepairText}`,
    );
    this.name = "WikiReadRefusal";
    this.path = path;
    this.reason = reason;
  }
}

const maxWikiReadBytes = 64 * 1024 * 1024;
const strictUtf8Decoder = new TextDecoder("utf-8", { fatal: true });

function hasParentStep(path: string): boolean {
  return path.replaceAll("\\", "/").split("/").includes("..");
}

function readLimitBytes(
  wikiRoot: string,
  relativePath: string,
  maxBytes = maxWikiReadBytes,
): number {
  if (hasParentStep(relativePath)) {
    return 0;
  }
  try {
    const info = lstatSync(join(wikiRoot, relativePath), {
      throwIfNoEntry: false,
    });
    if (info === undefined || !info.isFile()) return 0;
    return Math.min(maxBytes, info.size + 1);
  } catch {
    return 0;
  }
}

function decodeUtf8Strict(relativePath: string, bytes: Uint8Array): string {
  try {
    return strictUtf8Decoder.decode(bytes);
  } catch {
    throw new WikiReadRefusal(
      relativePath,
      "not-utf8",
      `${relativePath} is not valid UTF-8. Repair: ${wikiReadRepairText}`,
    );
  }
}

type RunFileRead =
  | { readonly kind: "read"; readonly bytes: Uint8Array | null }
  | { readonly kind: "refused"; readonly refusal: WikiReadRefusal };

const filesReadThisRun = new AsyncLocalStorage<Map<string, RunFileRead>>();

export function readWikiFilesOnce<T>(run: () => Promise<T>): Promise<T> {
  return filesReadThisRun.run(new Map(), run);
}

function runFileReadOf(read: () => Uint8Array | null): RunFileRead {
  try {
    return { kind: "read", bytes: read() };
  } catch (error) {
    if (error instanceof WikiReadRefusal)
      return { kind: "refused", refusal: error };
    throw error;
  }
}

function readRootedRawBytes(
  wikiRoot: string,
  relativePath: string,
  maxBytes = maxWikiReadBytes,
): Uint8Array | null {
  const reads = filesReadThisRun.getStore();
  if (reads === undefined) {
    return readRootedRawBytesNow(wikiRoot, relativePath, maxBytes);
  }
  const key = JSON.stringify([wikiRoot, relativePath, maxBytes]);
  const known = reads.get(key);
  const read =
    known ??
    runFileReadOf(() =>
      readRootedRawBytesNow(wikiRoot, relativePath, maxBytes),
    );
  if (known === undefined) reads.set(key, read);
  if (read.kind === "refused") throw read.refusal;
  return read.bytes;
}

function readRootedRawBytesNow(
  wikiRoot: string,
  relativePath: string,
  maxBytes: number,
): Uint8Array | null {
  const result = readRootedFile(
    wikiRoot,
    relativePath,
    readLimitBytes(wikiRoot, relativePath, maxBytes),
  );
  if (result.kind === "missing") return null;
  if (result.kind === "refused") {
    throw new WikiReadRefusal(result.path, result.reason, result.message);
  }
  return result.bytes;
}

export function readRootedBytesOptional(
  wikiRoot: string,
  relativePath: string,
): Buffer | null {
  const bytes = readRootedRawBytes(wikiRoot, relativePath);
  return bytes === null ? null : Buffer.from(bytes);
}

export function readRootedTextOptional(
  wikiRoot: string,
  relativePath: string,
  maxBytes = maxWikiReadBytes,
): string | null {
  const bytes = readRootedRawBytes(wikiRoot, relativePath, maxBytes);
  return bytes === null ? null : decodeUtf8Strict(relativePath, bytes);
}

function resolveRealRoot(wikiRoot: string): RootPair | null {
  const resolved = resolveRootPair(wikiRoot);
  if (resolved.kind === "missing") return null;
  if (resolved.kind === "not-folder") {
    throw new WikiReadRefusal(
      wikiRoot,
      "not-regular",
      `${wikiRoot} is not a folder. Repair: pass an existing folder as the root.`,
    );
  }
  return resolved.root;
}

function requireRelativeInsideRoot(
  root: RootPair,
  relativePath: string,
): string {
  const rel = isAbsolute(relativePath)
    ? (relativeInsideRoot(root.resolvedRoot, resolve(relativePath)) ??
      relativeInsideRoot(root.realRoot, resolve(relativePath)))
    : relativeInsideRoot(root.realRoot, resolve(root.realRoot, relativePath));
  if (rel === undefined) {
    throw new WikiReadRefusal(
      relativePath,
      "outside-root",
      `${relativePath} is outside root ${root.realRoot}. Repair: pass a path inside ${root.realRoot}.`,
    );
  }
  if (rel === "") {
    throw new WikiReadRefusal(
      relativePath,
      "not-regular",
      `${relativePath} is the root folder, not a regular file. Repair: pass a file path inside ${root.realRoot}.`,
    );
  }
  return rel;
}

function walkAncestors(
  realRoot: string,
  parentSegments: readonly string[],
  originalPath: string,
): boolean {
  const rootEntry = readEntryInfoOptional(realRoot);
  if (rootEntry === undefined) return false;
  if (rootEntry.isSymbolicLink()) {
    throw new WikiReadRefusal(
      originalPath,
      "linked-folder",
      `${originalPath} crosses linked folder ${realRoot}. Repair: replace the symbolic link with a real folder inside ${realRoot}.`,
    );
  }
  if (!rootEntry.isDirectory()) {
    throw new WikiReadRefusal(
      realRoot,
      "not-regular",
      `${realRoot} is not a folder. Repair: pass an existing folder as the root.`,
    );
  }
  let current = realRoot;
  for (const segment of parentSegments) {
    current = join(current, segment);
    const entry = readEntryInfoOptional(current);
    if (entry === undefined) return false;
    if (entry.isSymbolicLink()) {
      throw new WikiReadRefusal(
        originalPath,
        "linked-folder",
        `${originalPath} crosses linked folder ${current}. Repair: replace the symbolic link with a real folder inside ${realRoot}.`,
      );
    }
    if (!entry.isDirectory()) {
      throw new WikiReadRefusal(
        originalPath,
        "not-regular",
        `${originalPath} has non-folder ancestor ${current}. Repair: pass a file path whose parent levels are folders.`,
      );
    }
  }
  return true;
}

function openNoFollow(
  targetPath: string,
  realRoot: string,
  originalPath: string,
): number | null {
  try {
    return openSync(
      targetPath,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
  } catch (error) {
    const code = errorCode(error);
    if (code === "ENOENT") return null;
    if (code === "ELOOP" || code === "EMLINK") {
      throw new WikiReadRefusal(
        originalPath,
        "symbolic-link",
        `${originalPath} is a symbolic link. Repair: replace the link with a regular file inside ${realRoot}.`,
      );
    }
    if (code === "EISDIR") {
      throw new WikiReadRefusal(
        originalPath,
        "not-regular",
        `${originalPath} is not a regular file. Repair: replace it with a regular file inside ${realRoot}.`,
      );
    }
    throw error;
  }
}

function recheckOpenedPackageFile(
  status: Stats,
  targetPath: string,
  parentSegments: readonly string[],
  realRoot: string,
  originalPath: string,
): boolean {
  if (!walkAncestors(realRoot, parentSegments, originalPath)) return false;
  const entry = readEntryInfoOptional(targetPath);
  if (entry === undefined) return false;
  if (entry.isSymbolicLink()) {
    throw new WikiReadRefusal(
      originalPath,
      "symbolic-link",
      `${originalPath} is a symbolic link. Repair: replace the link with a regular file inside ${realRoot}.`,
    );
  }
  if (entry.dev !== status.dev || entry.ino !== status.ino) {
    throw new WikiReadRefusal(
      originalPath,
      "outside-root",
      `${originalPath} changed between open and verification. Repair: retry once nothing is replacing the path.`,
    );
  }
  return true;
}

function readBoundedDescriptor(
  fd: number,
  originalPath: string,
  limitBytes: number,
): Uint8Array {
  const buffer = new Uint8Array(limitBytes + 1);
  let length = 0;
  for (;;) {
    const bytesRead = readSync(
      fd,
      buffer,
      length,
      buffer.length - length,
      null,
    );
    if (bytesRead === 0) break;
    length += bytesRead;
    if (length > limitBytes) {
      throw new WikiReadRefusal(
        originalPath,
        "over-limit",
        `${originalPath} exceeded the ${String(limitBytes)} byte limit while reading. Repair: reduce the file size to at most ${String(limitBytes)} bytes.`,
      );
    }
  }
  return buffer.subarray(0, length);
}

export function readInstalledPackageTextOptional(
  wikiRoot: string,
  relativePath: string,
  limitBytes = maxWikiReadBytes,
): string | null {
  if (hasParentStep(relativePath)) {
    throw new WikiReadRefusal(
      relativePath,
      "parent-step",
      `${relativePath} contains a ".." segment. Repair: pass the path as written, without "..".`,
    );
  }
  const root = resolveRealRoot(wikiRoot);
  if (root === null) return null;
  const rel = requireRelativeInsideRoot(root, relativePath);
  const segments = rel.split(sep);
  const parentSegments = segments.slice(0, -1);
  if (!walkAncestors(root.realRoot, parentSegments, relativePath)) return null;
  const targetPath = join(root.realRoot, ...segments);
  const fd = openNoFollow(targetPath, root.realRoot, relativePath);
  if (fd === null) return null;
  try {
    const status = fstatSync(fd);
    if (!status.isFile()) {
      throw new WikiReadRefusal(
        relativePath,
        "not-regular",
        `${relativePath} is not a regular file. Repair: replace it with a regular file inside ${root.realRoot}.`,
      );
    }
    if (status.size > limitBytes) {
      throw new WikiReadRefusal(
        relativePath,
        "over-limit",
        `${relativePath} is ${String(status.size)} bytes, above the ${String(limitBytes)} byte limit. Repair: reduce the file size to at most ${String(limitBytes)} bytes.`,
      );
    }
    if (
      !recheckOpenedPackageFile(
        status,
        targetPath,
        parentSegments,
        root.realRoot,
        relativePath,
      )
    ) {
      return null;
    }
    const readLimit = Math.min(limitBytes, status.size + 1);
    const bytes = readBoundedDescriptor(fd, relativePath, readLimit);
    return decodeUtf8Strict(relativePath, bytes);
  } finally {
    closeSync(fd);
  }
}

export function readRootedTextRequired(
  wikiRoot: string,
  relativePath: string,
): string {
  const text = readRootedTextOptional(wikiRoot, relativePath);
  if (text === null) {
    throw new Error(`Missing file in wiki: ${relativePath}`);
  }
  return text;
}

function normalizeWalkFolder(wikiRoot: string, folder: string): string {
  if (hasParentStep(folder)) {
    throw new WikiReadRefusal(
      folder,
      "parent-step",
      `${folder} contains a ".." segment. Repair: pass a folder path inside ${wikiRoot} without "..".`,
    );
  }
  if (!isAbsolute(folder)) return folder;
  const rel = relativeInsideRoot(resolve(wikiRoot), resolve(folder));
  if (rel === undefined) {
    throw new WikiReadRefusal(
      folder,
      "outside-root",
      `${folder} is outside root ${wikiRoot}. Repair: pass a folder path inside ${wikiRoot}.`,
    );
  }
  return rel;
}

export function walkWikiOrThrow(
  wikiRoot: string,
  options: WalkWikiFilesOptions = {},
): string[] {
  const folders =
    options.folders === undefined
      ? undefined
      : options.folders.map((folder) => normalizeWalkFolder(wikiRoot, folder));
  const walked = walkWikiFiles(wikiRoot, {
    ...options,
    ...(folders === undefined ? {} : { folders }),
  });
  if (walked.kind === "linked") {
    throw new WikiReadRefusal(
      walked.linkedPath,
      "symbolic-link",
      `${walked.linkedPath} is a symbolic link. Repair: ${wikiReadRepairText}`,
    );
  }
  if (walked.kind === "special-file") {
    throw new WikiReadRefusal(
      walked.path,
      "not-a-regular-file",
      `${walked.path} is not a regular file. Repair: ${wikiReadRepairText}`,
    );
  }
  return walked.files.map((fullPath) =>
    relative(wikiRoot, fullPath).replaceAll("\\", "/"),
  );
}

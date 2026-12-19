import { AsyncLocalStorage } from "node:async_hooks";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { readRootedFile } from "agent-cli-kernel/rooted-file";
import type { RootedRefusal } from "agent-cli-kernel/rooted-file";
import {
  resolveInstalledPackageFile,
  verifyInstalledPackageFile,
} from "./installed-package.ts";
import { relativeInsideRoot, resolveRootPair } from "./rooted-paths.ts";
import type { RootPair } from "./rooted-paths.ts";
import { errorCode } from "./rumdl-config.ts";
import { decodeUtf8 } from "./strict-text.ts";
import { textOrder } from "./text/rules.ts";
import { walkWikiFiles } from "./wiki-walk.ts";
import type { WalkWikiFilesOptions } from "./wiki-walk.ts";
import { refusalLine } from "./refusal-line.ts";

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
        refusalLine({
          problem: `${path} cannot be read (${reason}).`,
          repair: `${wikiReadRepairText}`,
        }),
    );
    this.name = "WikiReadRefusal";
    this.path = path;
    this.reason = reason;
  }
}

const maxWikiReadBytes = 64 * 1024 * 1024;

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
  } catch (error) {
    if (errorCode(error) !== undefined) return 0;
    throw error;
  }
}

function decodeUtf8Strict(relativePath: string, bytes: Uint8Array): string {
  const decoded = decodeUtf8(bytes, { stripByteOrderMark: true });
  if (decoded.kind === "ok") {
    return decoded.text;
  }
  throw new WikiReadRefusal(
    relativePath,
    "not-utf8",
    refusalLine({
      problem: `${relativePath} is not valid UTF-8.`,
      repair: `${wikiReadRepairText}`,
    }),
  );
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
      refusalLine({
        problem: `${wikiRoot} is not a folder.`,
        repair: "pass an existing folder as the root.",
      }),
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
      refusalLine({
        problem: `${relativePath} is outside root ${root.realRoot}.`,
        repair: `pass a path inside ${root.realRoot}.`,
      }),
    );
  }
  if (rel === "") {
    throw new WikiReadRefusal(
      relativePath,
      "not-regular",
      refusalLine({
        problem: `${relativePath} is the root folder, not a regular file.`,
        repair: `pass a file path inside ${root.realRoot}.`,
      }),
    );
  }
  return rel;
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
        refusalLine({
          problem: `${originalPath} is a symbolic link.`,
          repair: `replace the link with a regular file inside ${realRoot}.`,
        }),
      );
    }
    if (code === "EISDIR") {
      throw new WikiReadRefusal(
        originalPath,
        "not-regular",
        refusalLine({
          problem: `${originalPath} is not a regular file.`,
          repair: `replace it with a regular file inside ${realRoot}.`,
        }),
      );
    }
    throw error;
  }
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
        refusalLine({
          problem: `${originalPath} exceeded the ${String(limitBytes)} byte limit while reading.`,
          repair: `reduce the file size to at most ${String(limitBytes)} bytes.`,
        }),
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
      refusalLine({
        problem: `${relativePath} contains a ".." segment.`,
        repair: 'pass the path as written, without "..".',
      }),
    );
  }
  const root = resolveRealRoot(wikiRoot);
  if (root === null) return null;
  const rel = requireRelativeInsideRoot(root, relativePath);
  const segments = rel.split(sep);
  const targetOutcome = resolveInstalledPackageFile({
    realRoot: root.realRoot,
    segments,
    originalPath: relativePath,
  });
  if (targetOutcome.kind === "missing") return null;
  if (targetOutcome.kind === "refused") {
    throw new WikiReadRefusal(
      relativePath,
      targetOutcome.reason,
      targetOutcome.message,
    );
  }
  const fd = openNoFollow(
    targetOutcome.resolved.targetPath,
    root.realRoot,
    relativePath,
  );
  if (fd === null) return null;
  try {
    const status = fstatSync(fd);
    if (!status.isFile()) {
      throw new WikiReadRefusal(
        relativePath,
        "not-regular",
        refusalLine({
          problem: `${relativePath} is not a regular file.`,
          repair: `replace it with a regular file inside ${root.realRoot}.`,
        }),
      );
    }
    if (status.size > limitBytes) {
      throw new WikiReadRefusal(
        relativePath,
        "over-limit",
        refusalLine({
          problem: `${relativePath} is ${String(status.size)} bytes, above the ${String(limitBytes)} byte limit.`,
          repair: `reduce the file size to at most ${String(limitBytes)} bytes.`,
        }),
      );
    }
    const rechecked = verifyInstalledPackageFile({
      status,
      resolved: targetOutcome.resolved,
      realRoot: root.realRoot,
      originalPath: relativePath,
    });
    if (rechecked.kind === "missing") return null;
    if (rechecked.kind === "refused") {
      throw new WikiReadRefusal(
        relativePath,
        rechecked.reason,
        rechecked.message,
      );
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
      refusalLine({
        problem: `${folder} contains a ".." segment.`,
        repair: `pass a folder path inside ${wikiRoot} without "..".`,
      }),
    );
  }
  if (!isAbsolute(folder)) return folder;
  const rel = relativeInsideRoot(resolve(wikiRoot), resolve(folder));
  if (rel === undefined) {
    throw new WikiReadRefusal(
      folder,
      "outside-root",
      refusalLine({
        problem: `${folder} is outside root ${wikiRoot}.`,
        repair: `pass a folder path inside ${wikiRoot}.`,
      }),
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
      refusalLine({
        problem: `${walked.linkedPath} is a symbolic link.`,
        repair: `${wikiReadRepairText}`,
      }),
    );
  }
  if (walked.kind === "special-file") {
    throw new WikiReadRefusal(
      walked.path,
      "not-a-regular-file",
      refusalLine({
        problem: `${walked.path} is not a regular file.`,
        repair: `${wikiReadRepairText}`,
      }),
    );
  }
  return walked.files.map((fullPath) =>
    relative(wikiRoot, fullPath).replaceAll("\\", "/"),
  );
}

export function listFamilyFolderNotePaths(
  wikiRoot: string,
  folders: readonly string[],
): readonly string[] {
  const uniqueFolders = [...new Set(folders)].toSorted(textOrder);
  return walkWikiOrThrow(wikiRoot, {
    folders: uniqueFolders,
    handleDirectory: () => "stop",
    includeEntry: (name) => name.endsWith(".md"),
  }).toSorted(textOrder);
}

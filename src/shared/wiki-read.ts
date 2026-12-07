import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
} from "node:fs";
import type { Stats } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { readRootedFile } from "agent-cli-kernel/rooted-file";
import type { RootedRefusal } from "agent-cli-kernel/rooted-file";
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
    super(message ?? `${path} cannot be read (${reason}).`);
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

function readLimitBytes(wikiRoot: string, relativePath: string): number {
  if (hasParentStep(relativePath)) {
    return 0;
  }
  try {
    const info = lstatSync(join(wikiRoot, relativePath), {
      throwIfNoEntry: false,
    });
    if (info === undefined || !info.isFile()) return 0;
    return Math.min(maxWikiReadBytes, info.size + 1);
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

function readRootedRawBytes(
  wikiRoot: string,
  relativePath: string,
): Uint8Array | null {
  const result = readRootedFile(
    wikiRoot,
    relativePath,
    readLimitBytes(wikiRoot, relativePath),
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
): string | null {
  const bytes = readRootedRawBytes(wikiRoot, relativePath);
  return bytes === null ? null : decodeUtf8Strict(relativePath, bytes);
}

function lstatOptional(path: string): Stats | undefined {
  try {
    return lstatSync(path);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return undefined;
    throw error;
  }
}

function realpathOptional(path: string): string | undefined {
  try {
    return realpathSync.native(path);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return undefined;
    throw error;
  }
}

function withinRoot(root: string, target: string): string | undefined {
  const rel = relative(root, target);
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    return undefined;
  }
  return rel;
}

type ResolvedRoot = {
  readonly resolvedRoot: string;
  readonly realRoot: string;
};

function resolveRealRoot(wikiRoot: string): ResolvedRoot | null {
  const realRoot = realpathOptional(wikiRoot);
  if (realRoot === undefined) return null;
  const status = lstatOptional(realRoot);
  if (status === undefined) return null;
  if (!status.isDirectory()) {
    throw new WikiReadRefusal(
      wikiRoot,
      "not-regular",
      `${wikiRoot} is not a folder. Repair: pass an existing folder as the root.`,
    );
  }
  const lexicalRoot = resolve(wikiRoot);
  const resolvedRoot =
    realpathOptional(lexicalRoot) === realRoot ? lexicalRoot : realRoot;
  return { resolvedRoot, realRoot };
}

function relativeInsideRoot(root: ResolvedRoot, relativePath: string): string {
  const rel = isAbsolute(relativePath)
    ? (withinRoot(root.resolvedRoot, resolve(relativePath)) ??
      withinRoot(root.realRoot, resolve(relativePath)))
    : withinRoot(root.realRoot, resolve(root.realRoot, relativePath));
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
  const rootEntry = lstatOptional(realRoot);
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
    const entry = lstatOptional(current);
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
  const entry = lstatOptional(targetPath);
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
  const rel = relativeInsideRoot(root, relativePath);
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
    if (status.size > maxWikiReadBytes) {
      throw new WikiReadRefusal(
        relativePath,
        "over-limit",
        `${relativePath} is ${String(status.size)} bytes, above the ${String(maxWikiReadBytes)} byte limit. Repair: reduce the file size to at most ${String(maxWikiReadBytes)} bytes.`,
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
    const limitBytes = Math.min(maxWikiReadBytes, status.size + 1);
    const bytes = readBoundedDescriptor(fd, relativePath, limitBytes);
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
    throw new WikiReadRefusal(folder, "parent-step");
  }
  if (!isAbsolute(folder)) return folder;
  const rel = relative(resolve(wikiRoot), resolve(folder));
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new WikiReadRefusal(folder, "outside-root");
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
    throw new WikiReadRefusal(walked.linkedPath, "symbolic-link");
  }
  if (walked.kind === "special-file") {
    throw new WikiReadRefusal(walked.path, "not-a-regular-file");
  }
  return walked.files.map((fullPath) =>
    relative(wikiRoot, fullPath).replaceAll("\\", "/"),
  );
}

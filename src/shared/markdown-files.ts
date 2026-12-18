import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  realpathSync,
  statSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { folderOf, parseNote } from "./markdown-sections.ts";
import type { MarkdownFile, Note } from "./markdown-sections.ts";
import { sha256Bytes, stagePathForMove } from "./note-hashes.ts";
import type { MoveSnapshot } from "./note-hashes.ts";
import {
  errorCode,
  isRumdlMarkdownName,
  nativeRumdlPackageNames,
  parseRumdlExcludeGlobs,
} from "./rumdl-config.ts";
import type { ExcludeGlobsResult, OwnedFiles } from "./rumdl-config.ts";
import {
  WikiReadRefusal,
  readInstalledPackageTextOptional,
  readRootedBytesOptional,
  readRootedTextOptional,
  readRootedTextRequired,
  walkWikiOrThrow,
} from "./wiki-read.ts";
import { ownedFolders, statIfPresent, walkWikiFiles } from "./wiki-walk.ts";
import {
  checkRootedWritePath,
  hasRootedEntry,
  moveRootedFiles,
  removeRootedPath,
  writeRootedBytes,
} from "./wiki-write.ts";
import type { WikiWriteSeam } from "./wiki-write.ts";

export type RenameInputs = {
  readonly markdownFiles: readonly MarkdownFile[];
  readonly texts: ReadonlyMap<string, string>;
  readonly paths: ReadonlySet<string>;
};

export function canonicalWikiRoot(path: string): string {
  const absolute = resolve(path);
  try {
    return realpathSync.native(absolute);
  } catch (error) {
    if (errorCode(error) !== undefined) return absolute;
    throw error;
  }
}

export function isWikiRoot(wikiRoot: string): boolean {
  return (
    statIfPresent(() =>
      lstatSync(join(wikiRoot, "wiki"), {
        throwIfNoEntry: false,
      }),
    )?.isDirectory() ?? false
  );
}

export function isFile(path: string): boolean {
  return (
    statIfPresent(() => lstatSync(path, { throwIfNoEntry: false }))?.isFile() ??
    false
  );
}

type ExecutableAccessCheck = (path: string, mode: number) => void;

function isExecutableFile(
  path: string,
  checkAccess: ExecutableAccessCheck = accessSync,
): boolean {
  const info = statIfPresent(() => statSync(path, { throwIfNoEntry: false }));
  if (info === undefined || !info.isFile()) return false;
  try {
    checkAccess(path, constants.X_OK);
    return true;
  } catch (error) {
    if (errorCode(error) !== undefined) return false;
    throw error;
  }
}

const maxRumdlConfigBytes = 1024 * 1024;

function excludeGlobsFromConfig(
  configPath: string | undefined,
): ExcludeGlobsResult {
  if (configPath === undefined) return { ok: true, globs: [] };
  const resolvedPath = resolve(configPath);
  let text: string | null;
  try {
    text = readInstalledPackageTextOptional(
      dirname(resolvedPath),
      basename(resolvedPath),
      maxRumdlConfigBytes,
    );
  } catch (error) {
    if (error instanceof WikiReadRefusal) {
      const cause =
        error.reason === "over-limit"
          ? `exceeds ${String(maxRumdlConfigBytes)} byte limit`
          : error.reason;
      return {
        ok: false,
        reason: `Could not read rumdl settings file at ${configPath} (${cause})`,
      };
    }
    const cause = errorCode(error) ?? "unreadable";
    return {
      ok: false,
      reason: `Could not read rumdl settings file at ${configPath} (${cause})`,
    };
  }
  if (text === null) return { ok: true, globs: [] };
  return parseRumdlExcludeGlobs(configPath, text);
}

export function ownedMarkdownFiles(
  wikiRoot: string,
  configPath?: string,
): OwnedFiles {
  const excluded = excludeGlobsFromConfig(configPath);
  if (!excluded.ok) {
    return { kind: "unreadable-settings", reason: excluded.reason };
  }
  return walkWikiFiles(wikiRoot, {
    isExcluded: (wikiRelativePath) =>
      excluded.globs.some((glob) => glob.match(wikiRelativePath)),
  });
}

function nativeRumdlBinary(
  repoRoot: string,
  checkAccess: ExecutableAccessCheck = accessSync,
): string | null {
  for (const name of nativeRumdlPackageNames()) {
    const candidate = join(repoRoot, "node_modules/@rumdl", name, "rumdl");
    if (isExecutableFile(candidate, checkAccess)) return candidate;
  }
  return null;
}

export function resolvePinnedRumdl(
  repoRoot: string,
  overridePath: string | undefined,
  checkAccess: ExecutableAccessCheck = accessSync,
): string | null {
  if (overridePath !== undefined) {
    const resolved = resolve(overridePath);
    return isExecutableFile(resolved, checkAccess) ? resolved : null;
  }
  const native = nativeRumdlBinary(repoRoot, checkAccess);
  if (native !== null) return native;
  const shim = join(repoRoot, "node_modules/.bin/rumdl");
  return isExecutableFile(shim, checkAccess) ? shim : null;
}

function readMarkdownFile(wikiRoot: string, path: string): MarkdownFile {
  return parseNote(path, readRootedTextRequired(wikiRoot, path));
}

export function readFolderNotes(wikiRoot: string, folder: string): Note[] {
  return walkWikiOrThrow(wikiRoot, {
    folders: [folder],
    includeEntry: (name) => name.endsWith(".md"),
  }).map((path) => readMarkdownFile(wikiRoot, path));
}

function wikiNotes(wikiRoot: string): Note[] {
  return walkWikiOrThrow(wikiRoot, {
    folders: ["wiki"],
    includeEntry: (name) => name.endsWith(".md"),
    isExcluded: (path) => path.startsWith("wiki/meta/"),
  }).map((path) => readMarkdownFile(wikiRoot, path));
}

export function readRecords(wikiRoot: string): Note[] {
  return wikiNotes(wikiRoot).filter(
    (note) => folderOf(note.path) !== null || note.family !== null,
  );
}

const configFile = ".claude-obsidian.json";

export function readRenameInputs(wikiRoot: string): RenameInputs {
  const wiki = walkWikiOrThrow(wikiRoot, {
    folders: ["wiki"],
    includeEntry: () => true,
  });
  const templates = walkWikiOrThrow(wikiRoot, {
    folders: ["templates"],
    includeEntry: () => true,
  });
  const manifests = walkWikiOrThrow(wikiRoot, {
    folders: [".raw"],
    includeEntry: (name) => name.endsWith(".manifest.json"),
  });
  const referenced = [
    ...wiki.filter((path) => path.endsWith(".md") || path.endsWith(".json")),
    ...templates,
    ...manifests,
  ];
  const texts = new Map<string, string>(
    referenced.map((path) => [path, readRootedTextRequired(wikiRoot, path)]),
  );
  const configText = readRootedTextOptional(wikiRoot, configFile);
  if (configText !== null) {
    texts.set(configFile, configText);
  }
  const markdownPaths = [
    ...wiki.filter(
      (path) => path.endsWith(".md") && !path.startsWith("wiki/meta/"),
    ),
    ...templates.filter((path) => path.endsWith(".md")),
  ];
  return {
    markdownFiles: markdownPaths.map((path) =>
      parseNote(path, texts.get(path) ?? ""),
    ),
    texts,
    paths: new Set([...wiki, ...templates]),
  };
}

export function readTextIfExists(
  wikiRoot: string,
  relativePath: string,
): string | null {
  return readRootedTextOptional(wikiRoot, relativePath);
}

export function pathExistsInWiki(
  wikiRoot: string,
  relativePath: string,
): boolean {
  return existsSync(join(wikiRoot, relativePath));
}

export function blockingParentPath(
  wikiRoot: string,
  relativePath: string,
): string | null {
  const parts = relativePath.split("/");
  for (let index = 1; index < parts.length; index += 1) {
    const ancestor = parts.slice(0, index).join("/");
    const info = lstatSync(join(wikiRoot, ancestor), {
      throwIfNoEntry: false,
    });
    if (info !== undefined && !info.isDirectory()) return ancestor;
  }
  return null;
}

export function readWikiMarkdownTexts(
  wikiRoot: string,
  excludeFolder: string,
): ReadonlyMap<string, string> {
  const paths = walkWikiOrThrow(wikiRoot, {
    folders: ownedFolders,
    includeEntry: (name) => isRumdlMarkdownName(name),
    isExcluded: (path) => folderOf(path) === excludeFolder,
  });
  return new Map(
    paths.map((path) => [path, readRootedTextRequired(wikiRoot, path)]),
  );
}

const atomicTempSuffix = ".note-name-tmp";

function tempPathFor(destination: string): string {
  return `${destination}${atomicTempSuffix}`;
}

export function readBytesInWiki(
  wikiRoot: string,
  relativePath: string,
): Buffer {
  const bytes = readRootedBytesOptional(wikiRoot, relativePath);
  if (bytes === null) {
    throw new Error(`Missing file in wiki: ${relativePath}`);
  }
  return bytes;
}

export function sha256InWiki(
  wikiRoot: string,
  relativePath: string,
): string | null {
  const bytes = readRootedBytesOptional(wikiRoot, relativePath);
  return bytes === null ? null : sha256Bytes(bytes);
}

export function entryExistsInWiki(
  wikiRoot: string,
  relativePath: string,
): boolean {
  return (
    lstatSync(join(wikiRoot, relativePath), { throwIfNoEntry: false }) !==
    undefined
  );
}

export function writeBytesInWiki(
  wikiRoot: string,
  relativePath: string,
  bytes: Buffer,
  fileSeam?: WikiWriteSeam,
): void {
  writeRootedBytes(wikiRoot, relativePath, bytes, {
    tempRelativePath: tempPathFor(relativePath),
    createParents: true,
    verifyReadBack: true,
    ...(fileSeam === undefined ? {} : { fileSeam }),
  });
}

export function removeInWiki(wikiRoot: string, relativePath: string): void {
  removeRootedPath(wikiRoot, relativePath);
}

export function applyMovesOnDisk(
  wikiRoot: string,
  moves: readonly { readonly from: string; readonly to: string }[],
  fileSeam?: WikiWriteSeam,
): readonly MoveSnapshot[] {
  return moveRootedFiles(wikiRoot, moves, tempPathFor, fileSeam);
}

export function verifyMovesOnDisk(
  wikiRoot: string,
  snapshots: readonly MoveSnapshot[],
): boolean {
  const targets = new Set(snapshots.map((snapshot) => snapshot.to));
  for (const snapshot of snapshots) {
    let destinationBytes: Buffer | null;
    try {
      destinationBytes = readRootedBytesOptional(wikiRoot, snapshot.to);
    } catch (error) {
      if (error instanceof WikiReadRefusal) return false;
      throw error;
    }
    if (destinationBytes === null || !destinationBytes.equals(snapshot.bytes)) {
      return false;
    }
    const stage = stagePathForMove(snapshot.from, snapshot.to);
    if (hasRootedEntry(wikiRoot, stage) !== false) return false;
    if (
      !targets.has(snapshot.from) &&
      hasRootedEntry(wikiRoot, snapshot.from) !== false
    ) {
      return false;
    }
  }
  return true;
}

export function applyTextUpdatesOnDisk(
  wikiRoot: string,
  updates: ReadonlyMap<string, string>,
  fileSeam?: WikiWriteSeam,
): void {
  for (const [relativePath] of updates) {
    checkRootedWritePath(wikiRoot, relativePath, tempPathFor(relativePath));
  }
  for (const [relativePath, content] of updates) {
    writeRootedBytes(wikiRoot, relativePath, Buffer.from(content, "utf8"), {
      tempRelativePath: tempPathFor(relativePath),
      createParents: true,
      verifyReadBack: true,
      ...(fileSeam === undefined ? {} : { fileSeam }),
    });
  }
}

export function verifyTextUpdatesOnDisk(
  wikiRoot: string,
  updates: ReadonlyMap<string, string>,
): boolean {
  for (const [relativePath, content] of updates) {
    let actual: string | null;
    try {
      actual = readRootedTextOptional(wikiRoot, relativePath);
    } catch (error) {
      if (error instanceof WikiReadRefusal) return false;
      throw error;
    }
    if (actual !== content) return false;
  }
  return true;
}

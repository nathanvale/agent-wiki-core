import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  openSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import type { Stats } from "node:fs";
import { join } from "node:path";
import { readRootedFile } from "agent-cli-kernel/rooted-file";
import { errorCode } from "./rumdl-config.ts";
import { readRootedTextOptional } from "./wiki-read.ts";
import { moveRootedFiles } from "./wiki-write-move.ts";
import {
  WikiWriteRefusal,
  assertPlainFileEntry,
  commitFolderOnDisk,
  hasRootedEntry,
  listRootedFolderFiles,
  removePlainRootedFile,
  removeRootedPath,
  removeRootedFile,
  requireWriteRootPair,
  pathStepsInsideRoot,
  walkParentFolders,
} from "./wiki-write-paths.ts";
import type { WikiWriteSeam } from "./wiki-write-paths.ts";

export {
  WikiWriteRefusal,
  hasRootedEntry,
  listRootedFolderFiles,
  moveRootedFiles,
  removeRootedPath,
};
export type { WikiWriteSeam };

export function resolveRootedRelativePath(
  wikiRoot: string,
  relativePath: string,
): string {
  return pathStepsInsideRoot(requireWriteRootPair(wikiRoot), relativePath).join(
    "/",
  );
}

export function readRootedPlainFile(
  wikiRoot: string,
  relativePath: string,
): string | null {
  const root = requireWriteRootPair(wikiRoot);
  const segments = pathStepsInsideRoot(root, relativePath);
  walkParentFolders(
    root.realRoot,
    segments.slice(0, -1),
    relativePath,
    "allow-missing",
  );
  assertPlainFileEntry(
    join(root.realRoot, ...segments),
    root.realRoot,
    relativePath,
  );
  return readRootedTextOptional(wikiRoot, relativePath);
}

export function removeRootedPlainFile(
  wikiRoot: string,
  relativePath: string,
  fileSeam?: WikiWriteSeam,
): void {
  const root = requireWriteRootPair(wikiRoot);
  const segments = pathStepsInsideRoot(root, relativePath);
  const parentPath = walkParentFolders(
    root.realRoot,
    segments.slice(0, -1),
    relativePath,
    "allow-missing",
  );
  const targetPath = join(root.realRoot, ...segments);
  const entry = assertPlainFileEntry(targetPath, root.realRoot, relativePath);
  if (entry === undefined) return;
  (fileSeam?.unlink ?? unlinkSync)(targetPath);
  commitFolderOnDisk(parentPath, fileSeam);
}

function writeAllBytes(
  fd: number,
  bytes: Uint8Array,
  originalPath: string,
): void {
  let offset = 0;
  while (offset < bytes.byteLength) {
    const written = writeSync(fd, bytes, offset, bytes.byteLength - offset);
    if (written === 0) {
      throw new WikiWriteRefusal(
        originalPath,
        "read-back-mismatch",
        `Short write to temporary file for ${originalPath}. Repair: check disk space and retry.`,
      );
    }
    offset += written;
  }
}

function openAndFsyncTemporaryFile(
  tempPath: string,
  root: { readonly resolvedRoot: string; readonly realRoot: string },
  tempRelativePath: string,
  bytes: Uint8Array,
  mode: number | undefined,
  fileSeam?: WikiWriteSeam,
): { readonly fd: number; readonly stats: Stats } {
  const { realRoot } = root;
  removePlainRootedFile(root, tempRelativePath);
  const openFlags =
    constants.O_CREAT |
    constants.O_EXCL |
    constants.O_WRONLY |
    constants.O_NOFOLLOW;
  let fd: number;
  try {
    fd =
      mode === undefined
        ? openSync(tempPath, openFlags)
        : openSync(tempPath, openFlags, mode);
  } catch (error) {
    const code = errorCode(error);
    if (code === "ELOOP" || code === "EMLINK") {
      throw new WikiWriteRefusal(
        tempRelativePath,
        "symbolic-link",
        `${tempRelativePath} is a symbolic link. Repair: replace or remove the link inside ${realRoot}.`,
      );
    }
    throw error;
  }
  try {
    const stats = fstatSync(fd);
    if (!stats.isFile() || stats.nlink !== 1) {
      throw new WikiWriteRefusal(
        tempRelativePath,
        "not-regular",
        `${tempRelativePath} is not a regular unlinked file. Repair: remove it and retry.`,
      );
    }
    writeAllBytes(fd, bytes, tempRelativePath);
    if (fileSeam?.fsyncFile !== undefined) {
      fileSeam.fsyncFile(fd, tempPath);
    } else {
      fsyncSync(fd);
    }
    return { fd, stats };
  } catch (error) {
    closeSync(fd);
    removeRootedFile(root, tempRelativePath);
    throw error;
  }
}

function createAndFsyncTemporaryFile(
  tempPath: string,
  root: { readonly resolvedRoot: string; readonly realRoot: string },
  tempRelativePath: string,
  bytes: Uint8Array,
  mode: number | undefined,
  fileSeam?: WikiWriteSeam,
): Stats {
  const opened = openAndFsyncTemporaryFile(
    tempPath,
    root,
    tempRelativePath,
    bytes,
    mode,
    fileSeam,
  );
  closeSync(opened.fd);
  return opened.stats;
}

function verifyRootedReadBack(
  realRoot: string,
  relativePath: string,
  expectedBytes: Uint8Array,
): void {
  const readBack = readRootedFile(
    realRoot,
    relativePath,
    expectedBytes.byteLength,
  );
  if (readBack.kind === "refused") {
    throw new WikiWriteRefusal(
      readBack.path,
      readBack.reason,
      readBack.message,
    );
  }
  if (
    readBack.kind !== "read" ||
    !Buffer.from(readBack.bytes).equals(Buffer.from(expectedBytes))
  ) {
    throw new WikiWriteRefusal(
      relativePath,
      "read-back-mismatch",
      `Read-back mismatch for ${relativePath}. Repair: check disk health and retry.`,
    );
  }
}

export function hasRootedBytes(
  wikiRoot: string,
  relativePath: string,
  expectedBytes: Uint8Array,
): boolean {
  const { realRoot } = requireWriteRootPair(wikiRoot);
  const readBack = readRootedFile(
    realRoot,
    relativePath,
    expectedBytes.byteLength,
  );
  return (
    readBack.kind === "read" &&
    Buffer.from(readBack.bytes).equals(Buffer.from(expectedBytes))
  );
}

function assertTempUnchanged(
  tempPath: string,
  realRoot: string,
  tempRelativePath: string,
  tempStats: Stats,
): void {
  const rechecked = assertPlainFileEntry(tempPath, realRoot, tempRelativePath);
  if (
    rechecked === undefined ||
    rechecked.dev !== tempStats.dev ||
    rechecked.ino !== tempStats.ino
  ) {
    throw new WikiWriteRefusal(
      tempRelativePath,
      "outside-root",
      `${tempRelativePath} changed before rename. Repair: retry once nothing is replacing the path.`,
    );
  }
}

function resolveWritePaths(
  wikiRoot: string,
  relativePath: string,
  tempRelativePath: string,
): {
  readonly root: { readonly resolvedRoot: string; readonly realRoot: string };
  readonly realRoot: string;
  readonly parentSegments: readonly string[];
  readonly tempParentSegments: readonly string[];
  readonly targetPath: string;
  readonly tempPath: string;
} {
  const root = requireWriteRootPair(wikiRoot);
  const { realRoot } = root;
  const targetSegments = pathStepsInsideRoot(root, relativePath);
  const tempSegments = pathStepsInsideRoot(root, tempRelativePath);
  return {
    root,
    realRoot,
    parentSegments: targetSegments.slice(0, -1),
    tempParentSegments: tempSegments.slice(0, -1),
    targetPath: join(realRoot, ...targetSegments),
    tempPath: join(realRoot, ...tempSegments),
  };
}

export function checkRootedWritePath(
  wikiRoot: string,
  relativePath: string,
  tempRelativePath: string,
): void {
  const paths = resolveWritePaths(wikiRoot, relativePath, tempRelativePath);
  walkParentFolders(
    paths.realRoot,
    paths.parentSegments,
    relativePath,
    "allow-missing",
  );
  walkParentFolders(
    paths.realRoot,
    paths.tempParentSegments,
    tempRelativePath,
    "allow-missing",
  );
  assertPlainFileEntry(paths.targetPath, paths.realRoot, relativePath);
  assertPlainFileEntry(paths.tempPath, paths.realRoot, tempRelativePath);
}

type WriteRootedBytesOptions = {
  readonly tempRelativePath: string;
  readonly createParents?: boolean;
  readonly verifyReadBack?: boolean;
  readonly fileSeam?: WikiWriteSeam;
};

export function writeRootedBytes(
  wikiRoot: string,
  relativePath: string,
  bytes: Uint8Array,
  options: WriteRootedBytesOptions,
): void {
  const {
    root,
    realRoot,
    parentSegments,
    tempParentSegments,
    targetPath,
    tempPath,
  } = resolveWritePaths(wikiRoot, relativePath, options.tempRelativePath);
  walkParentFolders(realRoot, parentSegments, relativePath, "allow-missing");
  walkParentFolders(
    realRoot,
    tempParentSegments,
    options.tempRelativePath,
    "allow-missing",
  );
  assertPlainFileEntry(targetPath, realRoot, relativePath);
  assertPlainFileEntry(tempPath, realRoot, options.tempRelativePath);
  const ancestorMode = options.createParents === true ? "create" : "require";
  const parentPath = walkParentFolders(
    realRoot,
    parentSegments,
    relativePath,
    ancestorMode,
    options.fileSeam,
  );
  walkParentFolders(
    realRoot,
    tempParentSegments,
    options.tempRelativePath,
    ancestorMode,
    options.fileSeam,
  );
  const tempStats = createAndFsyncTemporaryFile(
    tempPath,
    root,
    options.tempRelativePath,
    bytes,
    undefined,
    options.fileSeam,
  );
  try {
    if (options.verifyReadBack === true) {
      verifyRootedReadBack(realRoot, options.tempRelativePath, bytes);
    }
    walkParentFolders(realRoot, parentSegments, relativePath, "require");
    assertTempUnchanged(
      tempPath,
      realRoot,
      options.tempRelativePath,
      tempStats,
    );
    assertPlainFileEntry(targetPath, realRoot, relativePath);
    (options.fileSeam?.rename ?? renameSync)(tempPath, targetPath);
  } catch (error) {
    removeRootedFile(root, options.tempRelativePath);
    throw error;
  }
  commitFolderOnDisk(parentPath, options.fileSeam);
  if (options.verifyReadBack === true) {
    verifyRootedReadBack(realRoot, relativePath, bytes);
  }
}

export type StagedWriteDecision =
  | { readonly kind: "proceed" }
  | { readonly kind: "abort"; readonly repair: string }
  | { readonly kind: "abort-and-remove"; readonly repair: string };

type WriteRootedBytesStagedOptions = {
  readonly tempRelativePath: string;
  readonly mode: number;
  readonly beforeRename: () => Promise<StagedWriteDecision>;
  readonly fileSeam?: WikiWriteSeam;
};

type StagedWriteResult =
  | { readonly kind: "written" }
  | { readonly kind: "unconfirmed"; readonly repair: string };

export async function writeRootedBytesStaged(
  wikiRoot: string,
  relativePath: string,
  bytes: Uint8Array,
  options: WriteRootedBytesStagedOptions,
): Promise<StagedWriteResult> {
  const {
    root,
    realRoot,
    parentSegments,
    tempParentSegments,
    targetPath,
    tempPath,
  } = resolveWritePaths(wikiRoot, relativePath, options.tempRelativePath);
  const parentPath = walkParentFolders(
    realRoot,
    parentSegments,
    relativePath,
    "require",
  );
  const tempParentPath = walkParentFolders(
    realRoot,
    tempParentSegments,
    options.tempRelativePath,
    "require",
  );
  const existingTarget = assertPlainFileEntry(
    targetPath,
    realRoot,
    relativePath,
  );
  if (existingTarget === undefined) {
    throw new WikiWriteRefusal(
      relativePath,
      "missing-file",
      `${relativePath} is missing on disk. Repair: restore the note file and retry.`,
    );
  }
  const opened = openAndFsyncTemporaryFile(
    tempPath,
    root,
    options.tempRelativePath,
    bytes,
    options.mode,
    options.fileSeam,
  );
  let tempClosed = false;
  const closeTemp = (): void => {
    if (!tempClosed) {
      tempClosed = true;
      closeSync(opened.fd);
    }
  };
  try {
    try {
      commitFolderOnDisk(tempParentPath, options.fileSeam);
    } catch (error) {
      closeTemp();
      removeRootedFile(root, options.tempRelativePath);
      throw error;
    }
    const decision = await options.beforeRename();
    if (decision.kind === "abort-and-remove") {
      closeTemp();
      removeRootedFile(root, options.tempRelativePath);
      return { kind: "unconfirmed", repair: decision.repair };
    }
    if (decision.kind === "abort") {
      return { kind: "unconfirmed", repair: decision.repair };
    }
    walkParentFolders(realRoot, parentSegments, relativePath, "require");
    walkParentFolders(
      realRoot,
      tempParentSegments,
      options.tempRelativePath,
      "require",
    );
    assertTempUnchanged(
      tempPath,
      realRoot,
      options.tempRelativePath,
      opened.stats,
    );
    const targetBeforeRename = assertPlainFileEntry(
      targetPath,
      realRoot,
      relativePath,
    );
    if (targetBeforeRename === undefined) {
      throw new WikiWriteRefusal(
        relativePath,
        "missing-file",
        `${relativePath} is missing before rename. Repair: restore the note file and retry.`,
      );
    }
    fchmodSync(opened.fd, targetBeforeRename.mode & 0o777);
    closeTemp();
  } finally {
    closeTemp();
  }
  (options.fileSeam?.rename ?? renameSync)(tempPath, targetPath);
  commitFolderOnDisk(parentPath, options.fileSeam);
  return { kind: "written" };
}

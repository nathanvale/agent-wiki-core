import {
  chmodSync,
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  openSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import type { Stats } from "node:fs";
import { dirname, join } from "node:path";
import { readRootedFile } from "agent-cli-kernel/rooted-file";
import { stagePathForMove } from "./note-hashes.ts";
import type { MoveSnapshot } from "./note-hashes.ts";
import { errorCode } from "./rumdl-config.ts";
import { readRootedBytesOptional } from "./wiki-read.ts";
import {
  WikiWriteRefusal,
  assertPlainFileEntry,
  commitFolderOnDisk,
  hasRootedEntry,
  removeRootedPath,
  removeRootedFile,
  resolveRootPair,
  pathStepsInsideRoot,
  walkParentFolders,
} from "./wiki-write-paths.ts";
import type { WikiWriteSeam } from "./wiki-write-paths.ts";

export { WikiWriteRefusal, hasRootedEntry, removeRootedPath };
export type { WikiWriteSeam };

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

function createAndFsyncTemporaryFile(
  tempPath: string,
  root: { readonly resolvedRoot: string; readonly realRoot: string },
  tempRelativePath: string,
  bytes: Uint8Array,
  mode: number | undefined,
  fileSeam?: WikiWriteSeam,
): Stats {
  const { realRoot } = root;
  const existing = assertPlainFileEntry(tempPath, realRoot, tempRelativePath);
  if (existing !== undefined) {
    unlinkSync(tempPath);
  }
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
    return stats;
  } catch (error) {
    removeRootedFile(root, tempRelativePath);
    throw error;
  } finally {
    closeSync(fd);
  }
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
  const root = resolveRootPair(wikiRoot);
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
  | { readonly kind: "abort"; readonly repair: string };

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
  const tempStats = createAndFsyncTemporaryFile(
    tempPath,
    root,
    options.tempRelativePath,
    bytes,
    options.mode,
    options.fileSeam,
  );
  commitFolderOnDisk(tempParentPath, options.fileSeam);
  const decision = await options.beforeRename();
  if (decision.kind === "abort") {
    return { kind: "unconfirmed", repair: decision.repair };
  }
  walkParentFolders(realRoot, parentSegments, relativePath, "require");
  assertTempUnchanged(tempPath, realRoot, options.tempRelativePath, tempStats);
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
  chmodSync(tempPath, targetBeforeRename.mode & 0o777);
  (options.fileSeam?.rename ?? renameSync)(tempPath, targetPath);
  commitFolderOnDisk(parentPath, options.fileSeam);
  return { kind: "written" };
}

type MoveEntryPlan = {
  readonly from: string;
  readonly to: string;
  readonly bytes: Buffer;
  readonly fromPath: string;
  readonly stagePath: string;
  readonly toPath: string;
  readonly toParentSegments: readonly string[];
  readonly tempTo: string;
  readonly tempFrom: string;
};

function planMoveEntry(
  root: { readonly resolvedRoot: string; readonly realRoot: string },
  move: { readonly from: string; readonly to: string },
  tempPathFor: (relativePath: string) => string,
): MoveEntryPlan {
  const { realRoot } = root;
  const fromSegments = pathStepsInsideRoot(root, move.from);
  const toSegments = pathStepsInsideRoot(root, move.to);
  const stage = stagePathForMove(move.from, move.to);
  const stageSegments = pathStepsInsideRoot(root, stage);
  const tempTo = tempPathFor(move.to);
  const tempToSegments = pathStepsInsideRoot(root, tempTo);
  const tempFrom = tempPathFor(move.from);
  const tempFromSegments = pathStepsInsideRoot(root, tempFrom);

  walkParentFolders(realRoot, fromSegments.slice(0, -1), move.from, "require");
  walkParentFolders(
    realRoot,
    toSegments.slice(0, -1),
    move.to,
    "allow-missing",
  );
  walkParentFolders(
    realRoot,
    stageSegments.slice(0, -1),
    stage,
    "allow-missing",
  );

  const bytes = readRootedBytesOptional(realRoot, move.from);
  if (bytes === null) {
    throw new WikiWriteRefusal(
      move.from,
      "missing-file",
      `Missing source file ${move.from}. Repair: restore the source file and retry.`,
    );
  }
  const fromPath = join(realRoot, ...fromSegments);
  const toPath = join(realRoot, ...toSegments);
  const stagePath = join(realRoot, ...stageSegments);
  const tempToPath = join(realRoot, ...tempToSegments);
  const tempFromPath = join(realRoot, ...tempFromSegments);

  assertPlainFileEntry(fromPath, realRoot, move.from);
  assertPlainFileEntry(toPath, realRoot, move.to);
  assertPlainFileEntry(stagePath, realRoot, stage);
  assertPlainFileEntry(tempToPath, realRoot, tempTo);
  assertPlainFileEntry(tempFromPath, realRoot, tempFrom);

  return {
    from: move.from,
    to: move.to,
    bytes,
    fromPath,
    stagePath,
    toPath,
    toParentSegments: toSegments.slice(0, -1),
    tempTo,
    tempFrom,
  };
}

export function moveRootedFiles(
  wikiRoot: string,
  moves: readonly { readonly from: string; readonly to: string }[],
  tempPathFor: (relativePath: string) => string,
  fileSeam?: WikiWriteSeam,
): readonly MoveSnapshot[] {
  const root = resolveRootPair(wikiRoot);
  const { realRoot } = root;
  const plans = moves.map((move) => planMoveEntry(root, move, tempPathFor));
  const rename = fileSeam?.rename ?? renameSync;
  const touchedFolders = new Set<string>();
  for (const plan of plans) {
    walkParentFolders(
      realRoot,
      plan.toParentSegments,
      plan.to,
      "create",
      fileSeam,
    );
    touchedFolders.add(dirname(plan.fromPath));
    touchedFolders.add(dirname(plan.toPath));
  }
  for (const plan of plans) {
    rename(plan.fromPath, plan.stagePath);
  }
  for (const plan of plans) {
    rename(plan.stagePath, plan.toPath);
    removeRootedFile(root, plan.tempTo);
  }
  const targets = new Set(plans.map((plan) => plan.to));
  for (const plan of plans) {
    if (!targets.has(plan.from)) {
      removeRootedFile(root, plan.tempFrom);
    }
  }
  for (const folder of touchedFolders) {
    commitFolderOnDisk(folder, fileSeam);
  }
  return plans.map(({ from, to, bytes }) => ({ from, to, bytes }));
}

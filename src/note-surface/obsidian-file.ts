import {
  chmodSync,
  lstatSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import {
  WikiReadRefusal,
  readRootedBytesOptional,
} from "../shared/wiki-read.ts";
import type { WikiWriteSeam } from "../shared/wiki-write.ts";

export const obsidianWriteFaultPoints = [
  "before-temp-file",
  "after-temp-file",
  "after-rename",
] as const;

export type ObsidianWriteStage = (typeof obsidianWriteFaultPoints)[number];

export type ObsidianSurfaceHooks = {
  readonly shouldFailAt?: (stage: ObsidianWriteStage) => boolean;
  readonly beforeRename?: () => void | Promise<void>;
  readonly onWikiWalk?: () => void;
  readonly fileSeam?: WikiWriteSeam;
};

const temporaryNamePattern = /^\.[^/]+\.[A-Za-z0-9_-]+\.tmp$/;

function temporaryNameFor(relativePath: string, operationId: string): string {
  const safeOperation = [...Buffer.from(operationId, "utf8")]
    .map((byte) => {
      const character = String.fromCodePoint(byte);
      return /^[A-Za-z0-9-]$/.test(character)
        ? character
        : `_${byte.toString(16).padStart(2, "0")}`;
    })
    .join("");
  const folder = dirname(relativePath);
  const name = `.${basename(relativePath)}.${safeOperation}.tmp`;
  return folder === "." ? name : `${folder}/${name}`;
}

function temporaryPathIn(wikiRoot: string, savedName: string): string | null {
  if (isAbsolute(savedName) || !temporaryNamePattern.test(basename(savedName)))
    return null;
  const root = resolve(wikiRoot);
  const path = resolve(root, savedName);
  return path.startsWith(`${root}${sep}`) ? path : null;
}

export function savedFileLanded(wikiRoot: string, savedName: string): boolean {
  const path = temporaryPathIn(wikiRoot, savedName);
  if (path === null) return false;
  try {
    return lstatSync(path, { throwIfNoEntry: false }) === undefined;
  } catch {
    return false;
  }
}

export function removeSavedFile(wikiRoot: string, savedName: string): void {
  const path = temporaryPathIn(wikiRoot, savedName);
  if (path === null) return;
  tryRemoveTempFile(path);
}

type AtomicWriteResult =
  | { readonly kind: "written" }
  | { readonly kind: "unconfirmed"; readonly repair: string };

function fileSystemUnconfirmed(
  action: string,
  error: unknown,
): { readonly kind: "unconfirmed"; readonly repair: string } {
  const detail =
    error instanceof Error ? error.message : "File system operation failed.";
  return {
    kind: "unconfirmed",
    repair: `${action} failed (${detail}); check folder permissions and retry publish.`,
  };
}

function tryRemoveTempFile(tempPath: string): void {
  try {
    rmSync(tempPath, { force: true });
  } catch {
    return;
  }
}

type ReadFileBytesResult =
  | { readonly kind: "ok"; readonly bytes: Buffer }
  | { readonly kind: "missing" }
  | {
      readonly kind: "error";
      readonly detail: string;
      readonly refusal?: WikiReadRefusal;
    };

export function readFileBytesOptional(
  wikiRoot: string,
  relativePath: string,
): ReadFileBytesResult {
  try {
    const bytes = readRootedBytesOptional(wikiRoot, relativePath);
    if (bytes === null) {
      return { kind: "missing" };
    }
    return { kind: "ok", bytes };
  } catch (error) {
    if (error instanceof WikiReadRefusal) {
      return { kind: "error", detail: error.message, refusal: error };
    }
    const detail =
      error instanceof Error ? error.message : "Could not read note file.";
    return { kind: "error", detail };
  }
}

type AtomicWriteRun = {
  readonly operationId: string;
  readonly checkpoint: (savedName: string) => Promise<void>;
};

function unconfirmedKeepingTemporaryFile(repair: string): AtomicWriteResult {
  return { kind: "unconfirmed", repair };
}

async function renameUnlessChanged(
  wikiRoot: string,
  relativePath: string,
  tempPath: string,
  baseBytes: Buffer,
  hooks?: ObsidianSurfaceHooks,
): Promise<AtomicWriteResult> {
  const filePath = join(wikiRoot, relativePath);
  if (hooks?.beforeRename !== undefined) {
    await hooks.beforeRename();
  }
  const currentBeforeRename = readFileBytesOptional(wikiRoot, relativePath);
  if (
    currentBeforeRename.kind !== "ok" ||
    !currentBeforeRename.bytes.equals(baseBytes)
  ) {
    return unconfirmedKeepingTemporaryFile(
      currentBeforeRename.kind === "error"
        ? `Reading note file before rename failed (${currentBeforeRename.detail}); check file permissions; the next read settles this write as never started.`
        : "The note changed on disk after preflight; nothing was written. Re-read the section; the next read settles this write as never started.",
    );
  }
  try {
    const info = lstatSync(filePath);
    if (!info.isFile()) {
      return unconfirmedKeepingTemporaryFile(
        "The note path is no longer a regular file; replace it with a regular file and retry.",
      );
    }
    chmodSync(tempPath, info.mode & 0o777);
    (hooks?.fileSeam?.rename ?? renameSync)(tempPath, filePath);
  } catch (error) {
    return fileSystemUnconfirmed("Renaming temporary note file", error);
  }
  return { kind: "written" };
}

export async function writeNoteFileAtomic(
  wikiRoot: string,
  relativePath: string,
  baseBytes: Buffer,
  nextBytes: Buffer,
  run: AtomicWriteRun,
  hooks?: ObsidianSurfaceHooks,
): Promise<AtomicWriteResult> {
  if (hooks?.shouldFailAt?.("before-temp-file") === true) {
    return { kind: "unconfirmed", repair: "Retry publish to write the note." };
  }
  const currentBeforeTemp = readFileBytesOptional(wikiRoot, relativePath);
  if (
    currentBeforeTemp.kind === "ok" &&
    currentBeforeTemp.bytes.equals(nextBytes)
  ) {
    return { kind: "written" };
  }
  const savedName = temporaryNameFor(relativePath, run.operationId);
  const tempPath = join(wikiRoot, savedName);
  try {
    writeFileSync(tempPath, nextBytes, { mode: 0o600 });
  } catch (error) {
    return fileSystemUnconfirmed("Writing temporary note file", error);
  }
  await run.checkpoint(savedName);
  if (hooks?.shouldFailAt?.("after-temp-file") === true) {
    return unconfirmedKeepingTemporaryFile(
      "Retry publish to complete the note write.",
    );
  }
  const renamed = await renameUnlessChanged(
    wikiRoot,
    relativePath,
    tempPath,
    baseBytes,
    hooks,
  );
  if (renamed.kind === "unconfirmed") return renamed;
  if (hooks?.shouldFailAt?.("after-rename") === true) {
    return {
      kind: "unconfirmed",
      repair: "Retry publish to confirm the note write.",
    };
  }
  return { kind: "written" };
}

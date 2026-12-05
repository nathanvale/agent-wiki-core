import { basename, dirname, isAbsolute } from "node:path";
import {
  WikiReadRefusal,
  readRootedBytesOptional,
} from "../shared/wiki-read.ts";
import {
  WikiWriteRefusal,
  hasRootedEntry,
  removeRootedPath,
  writeRootedBytesStaged,
} from "../shared/wiki-write.ts";
import type {
  StagedWriteDecision,
  WikiWriteSeam,
} from "../shared/wiki-write.ts";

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

function isSafeTemporaryName(savedName: string): boolean {
  return (
    !isAbsolute(savedName) && temporaryNamePattern.test(basename(savedName))
  );
}

export function savedFileLanded(wikiRoot: string, savedName: string): boolean {
  if (!isSafeTemporaryName(savedName)) return false;
  const present = hasRootedEntry(wikiRoot, savedName);
  return present === false;
}

export function removeSavedFile(wikiRoot: string, savedName: string): void {
  if (!isSafeTemporaryName(savedName)) return;
  try {
    removeRootedPath(wikiRoot, savedName);
  } catch {
    return;
  }
}

type AtomicWriteResult =
  | { readonly kind: "written" }
  | { readonly kind: "unconfirmed"; readonly repair: string };

function fileSystemUnconfirmed(
  action: string,
  error: unknown,
): { readonly kind: "unconfirmed"; readonly repair: string } {
  if (error instanceof WikiWriteRefusal) {
    return { kind: "unconfirmed", repair: error.message };
  }
  const detail =
    error instanceof Error ? error.message : "File system operation failed.";
  return {
    kind: "unconfirmed",
    repair: `${action} failed (${detail}); check folder permissions and retry publish.`,
  };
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

async function confirmBeforeRename(
  wikiRoot: string,
  relativePath: string,
  savedName: string,
  baseBytes: Buffer,
  run: AtomicWriteRun,
  hooks?: ObsidianSurfaceHooks,
): Promise<StagedWriteDecision> {
  await run.checkpoint(savedName);
  if (hooks?.shouldFailAt?.("after-temp-file") === true) {
    return {
      kind: "abort",
      repair: "Retry publish to complete the note write.",
    };
  }
  if (hooks?.beforeRename !== undefined) {
    await hooks.beforeRename();
  }
  const currentBeforeRename = readFileBytesOptional(wikiRoot, relativePath);
  if (
    currentBeforeRename.kind !== "ok" ||
    !currentBeforeRename.bytes.equals(baseBytes)
  ) {
    return {
      kind: "abort",
      repair:
        currentBeforeRename.kind === "error"
          ? `Reading note file before rename failed (${currentBeforeRename.detail}); check file permissions; the next read settles this write as never started.`
          : "The note changed on disk after preflight; nothing was written. Re-read the section; the next read settles this write as never started.",
    };
  }
  return { kind: "proceed" };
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
  let staged: AtomicWriteResult;
  try {
    staged = await writeRootedBytesStaged(wikiRoot, relativePath, nextBytes, {
      tempRelativePath: savedName,
      mode: 0o600,
      beforeRename: () =>
        confirmBeforeRename(
          wikiRoot,
          relativePath,
          savedName,
          baseBytes,
          run,
          hooks,
        ),
      ...(hooks?.fileSeam === undefined ? {} : { fileSeam: hooks.fileSeam }),
    });
  } catch (error) {
    return fileSystemUnconfirmed("Writing note file", error);
  }
  if (staged.kind === "unconfirmed") return staged;
  if (hooks?.shouldFailAt?.("after-rename") === true) {
    return {
      kind: "unconfirmed",
      repair: "Retry publish to confirm the note write.",
    };
  }
  return { kind: "written" };
}

import {
  chmodSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";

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
};

const tempFileSuffix = ".obsidian-surface.tmp";

function obsidianTempPathFor(filePath: string): string {
  return join(dirname(filePath), `.${basename(filePath)}${tempFileSuffix}`);
}

export type AtomicWriteResult =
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

export type TempCleanupResult =
  | { readonly kind: "ok" }
  | { readonly kind: "unconfirmed"; readonly repair: string };

export function removeLeftoverTempFile(filePath: string): TempCleanupResult {
  try {
    rmSync(obsidianTempPathFor(filePath), { force: true });
    return { kind: "ok" };
  } catch (error) {
    return fileSystemUnconfirmed("Removing leftover temporary file", error);
  }
}

export type ReadFileBytesResult =
  | { readonly kind: "ok"; readonly bytes: Buffer }
  | { readonly kind: "missing" }
  | { readonly kind: "error"; readonly detail: string };

function errorCodeOf(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null;
  const code: unknown = Object.hasOwn(error, "code")
    ? Reflect.get(error, "code")
    : undefined;
  return typeof code === "string" ? code : null;
}

export function readFileBytesOptional(filePath: string): ReadFileBytesResult {
  try {
    return { kind: "ok", bytes: readFileSync(filePath) };
  } catch (error) {
    if (errorCodeOf(error) === "ENOENT") {
      return { kind: "missing" };
    }
    const detail =
      error instanceof Error ? error.message : "Could not read note file.";
    return { kind: "error", detail };
  }
}

export async function writeNoteFileAtomic(
  filePath: string,
  baseBytes: Buffer,
  nextBytes: Buffer,
  hooks?: ObsidianSurfaceHooks,
): Promise<AtomicWriteResult> {
  const cleaned = removeLeftoverTempFile(filePath);
  if (cleaned.kind === "unconfirmed") {
    return cleaned;
  }

  if (hooks?.shouldFailAt?.("before-temp-file") === true) {
    return {
      kind: "unconfirmed",
      repair: "Retry publish to write the note.",
    };
  }

  const currentBeforeTemp = readFileBytesOptional(filePath);
  if (
    currentBeforeTemp.kind === "ok" &&
    currentBeforeTemp.bytes.equals(nextBytes)
  ) {
    return { kind: "written" };
  }

  const tempPath = obsidianTempPathFor(filePath);
  try {
    writeFileSync(tempPath, nextBytes, { mode: 0o600 });
  } catch (error) {
    return fileSystemUnconfirmed("Writing temporary note file", error);
  }

  if (hooks?.shouldFailAt?.("after-temp-file") === true) {
    return {
      kind: "unconfirmed",
      repair: "Retry publish to complete the note write.",
    };
  }

  if (hooks?.beforeRename !== undefined) {
    await hooks.beforeRename();
  }

  const currentBeforeRename = readFileBytesOptional(filePath);
  if (
    currentBeforeRename.kind !== "ok" ||
    !currentBeforeRename.bytes.equals(baseBytes)
  ) {
    tryRemoveTempFile(tempPath);
    return {
      kind: "unconfirmed",
      repair:
        currentBeforeRename.kind === "error"
          ? `Reading note file before rename failed (${currentBeforeRename.detail}); check file permissions and retry publish.`
          : "The note changed on disk before rename; re-read the section and retry without overwriting external edits.",
    };
  }

  try {
    const targetMode = statSync(filePath).mode & 0o777;
    chmodSync(tempPath, targetMode);
    renameSync(tempPath, filePath);
  } catch (error) {
    tryRemoveTempFile(tempPath);
    return fileSystemUnconfirmed("Renaming temporary note file", error);
  }

  if (hooks?.shouldFailAt?.("after-rename") === true) {
    return {
      kind: "unconfirmed",
      repair: "Retry publish to confirm the note write.",
    };
  }

  return { kind: "written" };
}

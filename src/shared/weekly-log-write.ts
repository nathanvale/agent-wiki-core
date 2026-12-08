import { readRootedFile } from "agent-cli-kernel/rooted-file";
import {
  type WeeklyLogRelativePath,
  weeklyLogFileLimitBytes,
} from "../relationship/weekly-log/rules.ts";
import { errorCode } from "./rumdl-config.ts";
import { isWeeklyLogTempEntryName } from "./weekly-log.ts";
import {
  WikiWriteRefusal,
  listRootedFolderFiles,
  removeRootedPlainFile,
} from "./wiki-write.ts";
import type { WikiWriteSeam } from "./wiki-write.ts";

const weeklyLogFolderName = "weekly-log";

type WeeklyLogFileBytesOutcome =
  | { readonly kind: "missing" }
  | { readonly kind: "read"; readonly bytes: Uint8Array }
  | { readonly kind: "refused"; readonly message: string };

export function readWeeklyLogFileBytes(
  wikiRoot: string,
  relativePath: WeeklyLogRelativePath,
): WeeklyLogFileBytesOutcome {
  let read: ReturnType<typeof readRootedFile>;
  try {
    read = readRootedFile(wikiRoot, relativePath, weeklyLogFileLimitBytes);
  } catch (error) {
    const code = errorCode(error);
    return {
      kind: "refused",
      message: `${relativePath} cannot be read${code === undefined ? "" : ` (${code})`}. Repair: check file permissions and retry.`,
    };
  }
  if (read.kind === "missing") return { kind: "missing" };
  if (read.kind === "refused") {
    return { kind: "refused", message: read.message };
  }
  return { kind: "read", bytes: read.bytes };
}

type WeeklyLogTempSweepOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly message: string };

export function removeWeeklyLogTempFiles(
  wikiRoot: string,
  fileSeam?: WikiWriteSeam,
): WeeklyLogTempSweepOutcome {
  try {
    const names = listRootedFolderFiles(wikiRoot, weeklyLogFolderName);
    for (const name of names) {
      if (!isWeeklyLogTempEntryName(name)) continue;
      removeRootedPlainFile(
        wikiRoot,
        `${weeklyLogFolderName}/${name}`,
        fileSeam,
      );
    }
    return { ok: true };
  } catch (error) {
    if (error instanceof WikiWriteRefusal) {
      return { ok: false, message: error.message };
    }
    const code = errorCode(error);
    return {
      ok: false,
      message: `Cannot clean temporary weekly log files${code === undefined ? "" : ` (${code})`}. Repair: inspect ${weeklyLogFolderName}/ and retry.`,
    };
  }
}

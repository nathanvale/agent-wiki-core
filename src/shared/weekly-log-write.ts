import { errorCode } from "./rumdl-config.ts";
import { isWeeklyLogTempEntryName } from "./weekly-log.ts";
import {
  WikiWriteRefusal,
  listRootedFolderFiles,
  removeRootedPlainFile,
} from "./wiki-write.ts";
import type { WikiWriteSeam } from "./wiki-write.ts";
import { refusalLine } from "./refusal-line.ts";

const weeklyLogFolderName = "weekly-log";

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
      message: refusalLine({
        problem: `Cannot clean temporary weekly log files${code === undefined ? "" : ` (${code})`}.`,
        repair: `inspect ${weeklyLogFolderName}/ and retry.`,
      }),
    };
  }
}

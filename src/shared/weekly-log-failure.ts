import type { Bytes } from "../relationship/weekly-log/rules.ts";

export type WeeklyLogReadFailure =
  | { readonly kind: "folder-symlink"; readonly path: string }
  | { readonly kind: "folder-not-directory"; readonly path: string }
  | {
      readonly kind: "folder-unreadable";
      readonly path: string;
      readonly code: string | null;
    }
  | {
      readonly kind: "too-many-files";
      readonly path: string;
      readonly maxFiles: number;
    }
  | { readonly kind: "entry-symlink"; readonly path: string }
  | { readonly kind: "entry-directory"; readonly path: string }
  | { readonly kind: "entry-unexpected"; readonly path: string }
  | {
      readonly kind: "file-too-large";
      readonly path: string;
      readonly limitBytes: Bytes;
    }
  | {
      readonly kind: "file-refused";
      readonly path: string;
      readonly reason: string;
    }
  | { readonly kind: "file-invalid-utf8"; readonly path: string }
  | {
      readonly kind: "file-truncated";
      readonly path: string;
      readonly expectedBytes: number;
      readonly actualBytes: number;
    }
  | {
      readonly kind: "file-unreadable";
      readonly path: string;
      readonly code: string | null;
    };

export function weeklyLogReadFailureText(
  failure: WeeklyLogReadFailure,
): string {
  switch (failure.kind) {
    case "folder-symlink":
      return `${failure.path}:1: Weekly log folder must not be a symlink. Repair: replace weekly-log with a regular directory.`;
    case "folder-not-directory":
      return `${failure.path}:1: Weekly log path is not a directory. Repair: replace weekly-log with a directory holding YYYY.tsv files.`;
    case "folder-unreadable":
      return `${failure.path}:1: Weekly log folder cannot be read${failure.code === null ? "" : ` (${failure.code})`}. Repair: check permissions on weekly-log.`;
    case "too-many-files":
      return `${failure.path}:1: Weekly log folder exceeds the limit of ${String(failure.maxFiles)} files. Repair: keep at most ${String(failure.maxFiles)} YYYY.tsv files in weekly-log.`;
    case "entry-symlink":
      return `${failure.path}:1: Weekly log entry must not be a symlink. Repair: replace the symlink with a regular UTF-8 YYYY.tsv file.`;
    case "entry-directory":
      return `${failure.path}:1: Weekly log folder must not contain subdirectories. Repair: remove the subdirectory from weekly-log.`;
    case "entry-unexpected":
      return `${failure.path}:1: Unexpected entry in weekly-log; only regular YYYY.tsv files are allowed. Repair: remove or rename the stray entry.`;
    case "file-too-large":
      return `${failure.path}:1: Weekly log file exceeds the ${String(failure.limitBytes)} byte read limit. Repair: keep each year file at most ${String(failure.limitBytes)} bytes.`;
    case "file-refused":
      return `${failure.path}:1: Weekly log file was refused (${failure.reason}). Repair: store a regular UTF-8 file inside weekly-log.`;
    case "file-invalid-utf8":
      return `${failure.path}:1: Weekly log file is not valid UTF-8. Repair: re-encode the file as UTF-8 without a BOM.`;
    case "file-truncated":
      return `${failure.path}:1: Weekly log file changed while being read (expected ${String(failure.expectedBytes)} bytes, read ${String(failure.actualBytes)}). Repair: retry the check once writes to weekly-log have finished.`;
    case "file-unreadable":
      return `${failure.path}:1: Weekly log file cannot be read${failure.code === null ? "" : ` (${failure.code})`}. Repair: check file permissions and try again.`;
    default: {
      const unhandled: never = failure;
      return unhandled;
    }
  }
}

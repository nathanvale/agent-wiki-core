import { lstatSync, readdirSync } from "node:fs";
import type { Dirent, Stats } from "node:fs";
import { join } from "node:path";
import { readRootedFile } from "agent-cli-kernel/rooted-file";
import type { RecordId } from "../note-surface/rules.ts";
import {
  type WeeklyLogFileInput,
  parseWeeklyLogFiles,
} from "../relationship/weekly-log/parse/rules.ts";
import {
  type Bytes,
  type LogRowId,
  type WeeklyLogFinding,
  type WeeklyLogRow,
  maxWeeklyLogFiles,
  parseWeeklyLogRelativePath,
  weeklyLogFileLimitBytes,
} from "../relationship/weekly-log/rules.ts";
import { parseWeeklyLogFileKey } from "./local-day/rules.ts";
import { errorCode } from "./rumdl-config.ts";
import { textOrder } from "./text/rules.ts";

const strictUtf8PreserveBom = new TextDecoder("utf-8", {
  fatal: true,
  ignoreBOM: true,
});

const yearFilePattern = /^(\d{4})\.tsv$/;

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
      readonly found: number;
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
      readonly kind: "file-unreadable";
      readonly path: string;
      readonly code: string | null;
    };

export type WeeklyLogReadOutcome =
  | { readonly kind: "no-folder" }
  | { readonly kind: "unreadable"; readonly failure: WeeklyLogReadFailure }
  | {
      readonly kind: "invalid";
      readonly files: readonly WeeklyLogFileInput[];
      readonly validRows: readonly WeeklyLogRow[];
      readonly findings: readonly [WeeklyLogFinding, ...WeeklyLogFinding[]];
    }
  | {
      readonly kind: "valid";
      readonly files: readonly WeeklyLogFileInput[];
      readonly rows: readonly WeeklyLogRow[];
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
      return `${failure.path}:1: Weekly log folder holds ${String(failure.found)} files, exceeding the limit of ${String(failure.maxFiles)}. Repair: keep at most ${String(failure.maxFiles)} YYYY.tsv files in weekly-log.`;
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
    case "file-unreadable":
      return `${failure.path}:1: Weekly log file cannot be read${failure.code === null ? "" : ` (${failure.code})`}. Repair: check file permissions and try again.`;
    default: {
      const unhandled: never = failure;
      return unhandled;
    }
  }
}

function validateYearFileEntry(entry: Dirent):
  | {
      readonly ok: true;
      readonly relativePath: string;
      readonly brandedPath: ReturnType<typeof parseWeeklyLogRelativePath>;
      readonly fileKey: ReturnType<typeof parseWeeklyLogFileKey>;
    }
  | { readonly ok: false; readonly failure: WeeklyLogReadFailure } {
  const relativePath = `weekly-log/${entry.name}`;
  if (entry.isSymbolicLink()) {
    return {
      ok: false,
      failure: { kind: "entry-symlink", path: relativePath },
    };
  }
  if (entry.isDirectory()) {
    return {
      ok: false,
      failure: { kind: "entry-directory", path: relativePath },
    };
  }
  const match = yearFilePattern.exec(entry.name);
  const fileKey = match === null ? null : parseWeeklyLogFileKey(match[1]);
  const brandedPath = parseWeeklyLogRelativePath(relativePath);
  if (
    !entry.isFile() ||
    match === null ||
    fileKey === null ||
    brandedPath === null
  ) {
    return {
      ok: false,
      failure: { kind: "entry-unexpected", path: relativePath },
    };
  }
  return { ok: true, relativePath, brandedPath, fileKey };
}

function refusalFailureFor(
  relativePath: string,
  reason: string,
): WeeklyLogReadFailure {
  if (reason === "over-limit") {
    return {
      kind: "file-too-large",
      path: relativePath,
      limitBytes: weeklyLogFileLimitBytes,
    };
  }
  if (reason === "symbolic-link" || reason === "linked-folder") {
    return { kind: "entry-symlink", path: relativePath };
  }
  return { kind: "file-refused", path: relativePath, reason };
}

function decodeUtf8YearBytes(
  relativePath: string,
  bytes: Uint8Array,
):
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly failure: WeeklyLogReadFailure } {
  try {
    return { ok: true, text: strictUtf8PreserveBom.decode(bytes) };
  } catch (error) {
    const isError = error instanceof Error;
    return {
      ok: false,
      failure: {
        kind: "file-invalid-utf8",
        path: isError ? relativePath : relativePath,
      },
    };
  }
}

function readSingleYearFile(
  wikiRoot: string,
  entry: Dirent,
):
  | { readonly ok: true; readonly file: WeeklyLogFileInput }
  | { readonly ok: false; readonly failure: WeeklyLogReadFailure } {
  const validated = validateYearFileEntry(entry);
  if (!validated.ok) return validated;
  const { relativePath, brandedPath, fileKey } = validated;
  if (brandedPath === null || fileKey === null) {
    return {
      ok: false,
      failure: { kind: "entry-unexpected", path: relativePath },
    };
  }
  let read: ReturnType<typeof readRootedFile>;
  try {
    read = readRootedFile(wikiRoot, relativePath, weeklyLogFileLimitBytes);
  } catch (error) {
    return {
      ok: false,
      failure: {
        kind: "file-unreadable",
        path: relativePath,
        code: errorCode(error) ?? null,
      },
    };
  }
  if (read.kind === "missing") {
    return {
      ok: false,
      failure: { kind: "file-unreadable", path: relativePath, code: "ENOENT" },
    };
  }
  if (read.kind === "refused") {
    return { ok: false, failure: refusalFailureFor(relativePath, read.reason) };
  }
  const decoded = decodeUtf8YearBytes(relativePath, read.bytes);
  if (!decoded.ok) return decoded;
  return {
    ok: true,
    file: { path: brandedPath, fileKey, text: decoded.text },
  };
}

export function readWeeklyLog(wikiRoot: string): WeeklyLogReadOutcome {
  const folderPath = join(wikiRoot, "weekly-log");
  let stats: Stats;
  try {
    stats = lstatSync(folderPath);
  } catch (error) {
    const code = errorCode(error);
    if (code === "ENOENT") return { kind: "no-folder" };
    return {
      kind: "unreadable",
      failure: {
        kind: "folder-unreadable",
        path: "weekly-log",
        code: code ?? null,
      },
    };
  }
  if (stats.isSymbolicLink()) {
    return {
      kind: "unreadable",
      failure: { kind: "folder-symlink", path: "weekly-log" },
    };
  }
  if (!stats.isDirectory()) {
    return {
      kind: "unreadable",
      failure: { kind: "folder-not-directory", path: "weekly-log" },
    };
  }
  let entries: Dirent[];
  try {
    entries = readdirSync(folderPath, { withFileTypes: true }).toSorted(
      (left, right) => textOrder(left.name, right.name),
    );
  } catch (error) {
    return {
      kind: "unreadable",
      failure: {
        kind: "folder-unreadable",
        path: "weekly-log",
        code: errorCode(error) ?? null,
      },
    };
  }
  if (entries.length > maxWeeklyLogFiles) {
    return {
      kind: "unreadable",
      failure: {
        kind: "too-many-files",
        path: "weekly-log",
        maxFiles: maxWeeklyLogFiles,
        found: entries.length,
      },
    };
  }
  const files: WeeklyLogFileInput[] = [];
  for (const entry of entries) {
    const fileOutcome = readSingleYearFile(wikiRoot, entry);
    if (!fileOutcome.ok) {
      return { kind: "unreadable", failure: fileOutcome.failure };
    }
    files.push(fileOutcome.file);
  }
  const parsed = parseWeeklyLogFiles(files);
  const [firstFinding, ...restFindings] = parsed.findings;
  if (firstFinding !== undefined) {
    return {
      kind: "invalid",
      files,
      validRows: parsed.rows,
      findings: [firstFinding, ...restFindings],
    };
  }
  return {
    kind: "valid",
    files,
    rows: parsed.rows,
  };
}

export function logRowRecordMapFromOutcome(
  outcome: WeeklyLogReadOutcome,
): ReadonlyMap<LogRowId, RecordId> {
  switch (outcome.kind) {
    case "no-folder":
    case "unreadable":
      return new Map();
    case "invalid":
      return new Map(outcome.validRows.map((row) => [row.id, row.record]));
    case "valid":
      return new Map(outcome.rows.map((row) => [row.id, row.record]));
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

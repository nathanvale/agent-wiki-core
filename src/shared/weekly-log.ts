import { lstatSync, opendirSync } from "node:fs";
import type { Dir, Dirent, Stats } from "node:fs";
import { join } from "node:path";
import { readRootedFile } from "agent-cli-kernel/rooted-file";
import type { RecordId } from "../note-surface/rules.ts";
import {
  type ArchetypeTable,
  type ArchetypeTableState,
  archetypeTableStateOf,
} from "../relationship/archetypes/table/rules.ts";
import {
  type ParsedWeeklyLogFile,
  type WeeklyLogFileInput,
  createWeeklyLogParseState,
  parseWeeklyLogFile,
  weeklyLogParseOutcome,
} from "../relationship/weekly-log/parse/rules.ts";
import {
  type LogRowId,
  type WeeklyLogFinding,
  type WeeklyLogRelativePath,
  type WeeklyLogRow,
  type WeeklyLogRowRecords,
  maxWeeklyLogFiles,
  parseWeeklyLogRelativePath,
  weeklyLogFileLimitBytes,
} from "../relationship/weekly-log/rules.ts";
import {
  type ChainLogRow,
  type VerifiedLogTail,
  type WeeklyLogSealFinding,
  verifyWeeklyLogChain,
} from "../relationship/weekly-log/seal/rules.ts";
import {
  type WeeklyLogFileKey,
  parseWeeklyLogFileKey,
} from "./local-day/rules.ts";
import { errorCode } from "./rumdl-config.ts";
import { decodeUtf8 } from "./strict-text.ts";
import { textOrder } from "./text/rules.ts";
import {
  type WeeklyLogReadFailure,
  weeklyLogReadFailureText,
} from "./weekly-log-failure.ts";
import { refusalLine } from "./refusal-line.ts";

export { type WeeklyLogReadFailure, weeklyLogReadFailureText };

const yearFilePattern = /^(\d{4})\.tsv$/;
const tempFilePattern = /^\.\d{4}\.tsv\.tmp$/;
const weeklyLogFolderName = "weekly-log";

export function isWeeklyLogTempEntryName(name: string): boolean {
  return tempFilePattern.test(name);
}

export function weeklyLogTempRelativePath(fileKey: WeeklyLogFileKey): string {
  return `${weeklyLogFolderName}/.${fileKey}.tsv.tmp`;
}

export type WeeklyLogHistoryKind =
  | { readonly kind: "git" }
  | { readonly kind: "none" };

export function readWikiGitHistory(wikiRoot: string): WeeklyLogHistoryKind {
  try {
    const stats = lstatSync(join(wikiRoot, ".git"));
    if (stats.isSymbolicLink()) return { kind: "none" };
    if (stats.isDirectory() || stats.isFile()) return { kind: "git" };
    return { kind: "none" };
  } catch (error) {
    void error;
    return { kind: "none" };
  }
}

export type WeeklyLogReadOutcome =
  | { readonly kind: "no-folder"; readonly tail: VerifiedLogTail }
  | { readonly kind: "unreadable"; readonly failure: WeeklyLogReadFailure }
  | {
      readonly kind: "invalid";
      readonly files: readonly ParsedWeeklyLogFile[];
      readonly validRows: readonly WeeklyLogRow[];
      readonly findings: readonly WeeklyLogFinding[];
      readonly sealFindings: readonly WeeklyLogSealFinding[];
      readonly tail: null;
    }
  | {
      readonly kind: "valid";
      readonly files: readonly ParsedWeeklyLogFile[];
      readonly rows: readonly WeeklyLogRow[];
      readonly chainRows: readonly ChainLogRow[];
      readonly sealFindings: readonly [];
      readonly tail: VerifiedLogTail;
      readonly fileBytes: ReadonlyMap<WeeklyLogRelativePath, Uint8Array>;
    };

function validateYearFileEntry(entry: Dirent):
  | {
      readonly ok: true;
      readonly relativePath: string;
      readonly brandedPath: WeeklyLogRelativePath;
      readonly fileKey: WeeklyLogFileKey;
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

function refusalFailureFor(input: {
  readonly relativePath: string;
  readonly reason: string;
}): WeeklyLogReadFailure {
  const { relativePath, reason } = input;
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
  const decoded = decodeUtf8(bytes);
  if (decoded.kind === "ok") {
    return { ok: true, text: decoded.text };
  }
  return {
    ok: false,
    failure: {
      kind: "file-invalid-utf8",
      path: relativePath,
    },
  };
}

type WeeklyLogReadSeam = {
  readonly readFile?: typeof readRootedFile;
  readonly archetypeTable?: ArchetypeTableState;
};

function readSingleYearFile(
  wikiRoot: string,
  entry: Dirent,
  readFile: typeof readRootedFile,
):
  | {
      readonly ok: true;
      readonly file: WeeklyLogFileInput;
      readonly bytes: Uint8Array;
    }
  | { readonly ok: false; readonly failure: WeeklyLogReadFailure } {
  const validated = validateYearFileEntry(entry);
  if (!validated.ok) return validated;
  const { relativePath, brandedPath, fileKey } = validated;
  let read: ReturnType<typeof readRootedFile>;
  try {
    read = readFile(wikiRoot, relativePath, weeklyLogFileLimitBytes);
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
    return {
      ok: false,
      failure: refusalFailureFor({ relativePath, reason: read.reason }),
    };
  }
  if (read.bytes.byteLength < read.facts.size) {
    return {
      ok: false,
      failure: {
        kind: "file-truncated",
        path: relativePath,
        expectedBytes: read.facts.size,
        actualBytes: read.bytes.byteLength,
      },
    };
  }
  const rawBytes = Buffer.from(read.bytes);
  const decoded = decodeUtf8YearBytes(relativePath, rawBytes);
  if (!decoded.ok) return decoded;
  return {
    ok: true,
    file: { path: brandedPath, fileKey, text: decoded.text },
    bytes: rawBytes,
  };
}

function readBoundedFolderEntries(
  folderPath: string,
):
  | { readonly ok: true; readonly entries: readonly Dirent[] }
  | { readonly ok: false; readonly failure: WeeklyLogReadFailure } {
  let dir: Dir;
  try {
    dir = opendirSync(folderPath);
  } catch (error) {
    return {
      ok: false,
      failure: {
        kind: "folder-unreadable",
        path: weeklyLogFolderName,
        code: errorCode(error) ?? null,
      },
    };
  }
  const entries: Dirent[] = [];
  try {
    while (true) {
      let entry: Dirent | null;
      try {
        entry = dir.readSync();
      } catch (error) {
        return {
          ok: false,
          failure: {
            kind: "folder-unreadable",
            path: weeklyLogFolderName,
            code: errorCode(error) ?? null,
          },
        };
      }
      if (entry === null) break;
      if (entries.length >= maxWeeklyLogFiles) {
        return {
          ok: false,
          failure: {
            kind: "too-many-files",
            path: weeklyLogFolderName,
            maxFiles: maxWeeklyLogFiles,
          },
        };
      }
      entries.push(entry);
    }
  } finally {
    dir.closeSync();
  }
  return {
    ok: true,
    entries: entries.toSorted((left, right) =>
      textOrder(left.name, right.name),
    ),
  };
}

function emptyVerifiedLogTail(): VerifiedLogTail {
  const verified = verifyWeeklyLogChain({
    rows: [],
    latestFileKey: null,
    hasWeeklyLogFindings: false,
  });
  if (verified.tail === null) {
    throw new Error("Empty weekly log chain must verify.");
  }
  return verified.tail;
}

function inspectWeeklyLogFolder(
  folderPath: string,
):
  | { readonly kind: "no-folder" }
  | { readonly kind: "unreadable"; readonly failure: WeeklyLogReadFailure }
  | { readonly kind: "ready"; readonly entries: readonly Dirent[] } {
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
        path: weeklyLogFolderName,
        code: code ?? null,
      },
    };
  }
  if (stats.isSymbolicLink()) {
    return {
      kind: "unreadable",
      failure: { kind: "folder-symlink", path: weeklyLogFolderName },
    };
  }
  if (!stats.isDirectory()) {
    return {
      kind: "unreadable",
      failure: { kind: "folder-not-directory", path: weeklyLogFolderName },
    };
  }
  const folderEntries = readBoundedFolderEntries(folderPath);
  if (!folderEntries.ok) {
    return { kind: "unreadable", failure: folderEntries.failure };
  }
  return { kind: "ready", entries: folderEntries.entries };
}

export function readWeeklyLog(
  wikiRoot: string,
  seam?: WeeklyLogReadSeam,
): WeeklyLogReadOutcome {
  const readFile = seam?.readFile ?? readRootedFile;
  const folder = inspectWeeklyLogFolder(join(wikiRoot, weeklyLogFolderName));
  if (folder.kind === "no-folder") {
    return { kind: "no-folder", tail: emptyVerifiedLogTail() };
  }
  if (folder.kind === "unreadable") {
    return folder;
  }
  const parseState = createWeeklyLogParseState(
    "stored",
    seam?.archetypeTable ?? { kind: "absent" },
  );
  const files: ParsedWeeklyLogFile[] = [];
  const fileBytes = new Map<WeeklyLogRelativePath, Uint8Array>();
  for (const entry of folder.entries) {
    if (
      entry.isFile() &&
      !entry.isSymbolicLink() &&
      isWeeklyLogTempEntryName(entry.name)
    ) {
      continue;
    }
    const fileOutcome = readSingleYearFile(wikiRoot, entry, readFile);
    if (!fileOutcome.ok) {
      return { kind: "unreadable", failure: fileOutcome.failure };
    }
    parseWeeklyLogFile(fileOutcome.file, parseState);
    files.push({
      path: fileOutcome.file.path,
      fileKey: fileOutcome.file.fileKey,
    });
    fileBytes.set(fileOutcome.file.path, fileOutcome.bytes);
  }
  const parsed = weeklyLogParseOutcome(parseState);
  const latestFileKey = files.at(-1)?.fileKey ?? null;
  const chain = verifyWeeklyLogChain({
    rows: parsed.chainRows,
    latestFileKey,
    hasWeeklyLogFindings: parsed.findings.length > 0,
  });
  if (
    parsed.findings.length > 0 ||
    chain.findings.length > 0 ||
    chain.tail === null
  ) {
    return {
      kind: "invalid",
      files,
      validRows: parsed.rows,
      findings: parsed.findings,
      sealFindings: chain.findings,
      tail: null,
    };
  }
  return {
    kind: "valid",
    files,
    rows: parsed.rows,
    chainRows: parsed.chainRows,
    sealFindings: [],
    tail: chain.tail,
    fileBytes,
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

export function weeklyLogRowRecordsFromOutcome(
  outcome: WeeklyLogReadOutcome,
): WeeklyLogRowRecords {
  if (outcome.kind === "unreadable") {
    return { kind: "unavailable" };
  }
  return {
    kind: "available",
    records: logRowRecordMapFromOutcome(outcome),
  };
}

export type PlanWeeklyLog = Extract<
  WeeklyLogReadOutcome,
  { readonly kind: "no-folder" | "valid" }
>;

export function readWeeklyLogForPlan(
  wikiRoot: string,
  options?: { readonly archetypeTable?: ArchetypeTable | null },
):
  | { readonly ok: true; readonly weeklyLog: PlanWeeklyLog }
  | { readonly ok: false; readonly message: string } {
  const outcome = readWeeklyLog(wikiRoot, {
    archetypeTable: archetypeTableStateOf(options?.archetypeTable),
  });
  switch (outcome.kind) {
    case "no-folder":
    case "valid":
      return { ok: true, weeklyLog: outcome };
    case "unreadable":
      return { ok: false, message: weeklyLogReadFailureText(outcome.failure) };
    case "invalid": {
      const firstParse = outcome.findings[0];
      if (firstParse !== undefined) {
        return {
          ok: false,
          message: refusalLine({
            problem: `Weekly log is invalid (${firstParse.detail}).`,
            repair:
              "fix the weekly-log finding and run `family check --wiki <root>` before running this command.",
          }),
        };
      }
      const firstSeal = outcome.sealFindings[0];
      const sealSummary =
        firstSeal === undefined
          ? "weekly-log seal finding"
          : `${firstSeal.path}:${String(firstSeal.line)}: ${firstSeal.kind}`;
      return {
        ok: false,
        message: refusalLine({
          problem: `Weekly log is invalid (${sealSummary}).`,
          repair:
            "fix the seal finding and run `family check --wiki <root>` before running this command.",
        }),
      };
    }
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

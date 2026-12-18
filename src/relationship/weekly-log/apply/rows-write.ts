import { readRootedFile } from "agent-cli-kernel/rooted-file";
import type { PrivacyLevel, RecordId } from "../../../note-surface/rules.ts";
import {
  type LocalDay,
  isoWeekOfLocalDay,
} from "../../../shared/local-day/rules.ts";
import { removeWeeklyLogTempFiles } from "../../../shared/weekly-log-write.ts";
import {
  readWeeklyLog,
  weeklyLogTempRelativePath,
} from "../../../shared/weekly-log.ts";
import type { ExpectedRootedFile } from "../../../shared/wiki-write-expected.ts";
import {
  type WikiWriteSeam,
  WikiWriteRefusal,
  writeRootedBytes,
} from "../../../shared/wiki-write.ts";
import {
  type ArchetypeTable,
  archetypeTableStateOf,
} from "../../archetypes/table/rules.ts";
import {
  parseRowEvidenceField,
  parseRowTextFields,
} from "../parse/fields/rules.ts";
import { parseRawRowLine } from "../parse/line/rules.ts";
import {
  type LogRowId,
  type WeeklyLogRelativePath,
  type WeeklyLogRow,
  maxLogRowNumberOf,
  parseLogRowId,
  parseWeeklyLogRelativePath,
  weeklyLogFileLimitBytes,
} from "../rules.ts";
import { sealDraftLogRows } from "../seal/rules.ts";
import { resolveWeeklyLogFiles } from "./prepare.ts";
import { buildWeeklyLogFileBytes } from "./rules.ts";
import { hasRepair, refusalLine } from "../../../shared/refusal-line.ts";

export type OwnerNoteLogRow = {
  readonly record: RecordId;
  readonly what: string;
  readonly evidence: string;
  readonly level: PrivacyLevel;
};

type WeeklyLogRowsOutcome =
  | {
      readonly kind: "appended";
      readonly ids: readonly [LogRowId, ...LogRowId[]];
    }
  | { readonly kind: "unchanged" }
  | { readonly kind: "refused"; readonly message: string }
  | { readonly kind: "unconfirmed"; readonly message: string };

type WeeklyLogFileWrite = {
  readonly wikiRoot: string;
  readonly targetFile: WeeklyLogRelativePath;
  readonly tempRelativePath: string;
  readonly nextBytes: Uint8Array;
  readonly expectedTarget: ExpectedRootedFile;
  readonly previousYearTarget: {
    readonly path: WeeklyLogRelativePath;
    readonly expected: ExpectedRootedFile;
  } | null;
  readonly fileSeam?: WikiWriteSeam;
};

type WeeklyLogFileWriteOutcome =
  | { readonly kind: "written" }
  | {
      readonly kind: "target-changed" | "write-error";
      readonly message: string;
    };

export function writeWeeklyLogFile(
  input: WeeklyLogFileWrite,
): WeeklyLogFileWriteOutcome {
  try {
    writeRootedBytes(input.wikiRoot, input.targetFile, input.nextBytes, {
      tempRelativePath: input.tempRelativePath,
      createParents: true,
      verifyReadBack: true,
      expectedTarget: input.expectedTarget,
      ...(input.previousYearTarget === null
        ? {}
        : { additionalExpectedFiles: [input.previousYearTarget] }),
      ...(input.fileSeam === undefined ? {} : { fileSeam: input.fileSeam }),
    });
    return { kind: "written" };
  } catch (error) {
    if (
      error instanceof WikiWriteRefusal &&
      error.reason === "target-changed"
    ) {
      return { kind: "target-changed", message: error.message };
    }
    return {
      kind: "write-error",
      message:
        error instanceof Error
          ? error.message
          : "Weekly log write did not finish.",
    };
  }
}

function hasOwnerNoteCiting(
  rows: readonly WeeklyLogRow[],
  wanted: OwnerNoteLogRow,
): boolean {
  return rows.some(
    (row) =>
      row.kind.kind === "core" &&
      row.kind.name === "owner-note" &&
      row.record === wanted.record &&
      row.evidence.some((entry) => entry.raw === wanted.evidence),
  );
}

function nextRowNumber(rows: readonly WeeklyLogRow[]): number {
  return maxLogRowNumberOf(rows) + 1;
}

const writeRepairStep =
  "check that the wiki's weekly-log folder can be written, then run brief refresh again.";

function withWriteRepair(message: string): string {
  if (hasRepair(message)) return message;
  return refusalLine({
    problem: `${message.replace(/\.$/, "")}.`,
    repair: `${writeRepairStep}`,
  });
}

const repairStep =
  "run family check --wiki <root>, fix the weekly-log finding, then run brief refresh --wiki <root> --rescue again.";

type DraftedRows =
  | { readonly kind: "refused"; readonly message: string }
  | {
      readonly kind: "drafted";
      readonly ids: readonly [LogRowId, ...LogRowId[]];
      readonly drafts: readonly [DraftLogRow, ...DraftLogRow[]];
    };

type DraftLogRow = Parameters<typeof sealDraftLogRows>[0]["rows"][number];

function ownerNoteFieldFinding(input: {
  readonly raw: Parameters<typeof parseRowTextFields>[0]["raw"];
  readonly path: WeeklyLogRelativePath;
  readonly line: number;
}): string | null {
  const text = parseRowTextFields({ ...input, sealCell: "draft" });
  const evidence = parseRowEvidenceField({ ...input, raw: input.raw.evidence });
  const [first] = [
    ...text.findings,
    ...(evidence.ok ? [] : [evidence.finding]),
  ];
  if (first === undefined) return null;
  const location = `${first.path}:${String(first.line)}: `;
  return first.detail.startsWith(location)
    ? first.detail.slice(location.length)
    : first.detail;
}

function draftOwnerNoteRows(input: {
  readonly wanted: readonly [OwnerNoteLogRow, ...OwnerNoteLogRow[]];
  readonly firstNumber: number;
  readonly today: LocalDay;
  readonly week: string;
  readonly targetFile: WeeklyLogRelativePath;
}): DraftedRows {
  const drafted = input.wanted.map((row, index) => {
    const id = parseLogRowId(`L${String(input.firstNumber + index)}`);
    const parsed = parseRawRowLine({
      rawLine: [
        id ?? "",
        input.today,
        input.week,
        row.record,
        "owner-note",
        row.what,
        "-",
        row.evidence,
        "-",
        "-",
        row.level,
        "-",
      ].join("\t"),
      path: input.targetFile,
      line: index + 1,
    });
    if (id === null || !parsed.ok) {
      return { row, draft: null, finding: null };
    }
    const fieldFinding = ownerNoteFieldFinding({
      raw: parsed.raw,
      path: input.targetFile,
      line: index + 1,
    });
    return fieldFinding !== null
      ? { row, draft: null, finding: fieldFinding }
      : {
          row,
          draft: {
            id,
            row: {
              sealedRowText: parsed.sealedRowText,
              seal: { kind: "unsealed" } as const,
            },
          },
          finding: null,
        };
  });
  const failed = drafted.find((entry) => entry.draft === null);
  if (failed !== undefined) {
    const cause = failed.finding === null ? "" : `: ${failed.finding}`;
    return {
      kind: "refused",
      message: refusalLine({
        problem: `The owner-note row for ${failed.row.record} cannot be written as a weekly-log row${cause.replace(/\.$/, "")}.`,
        repair: `${repairStep}`,
      }),
    };
  }
  const ready = drafted.flatMap((entry) =>
    entry.draft === null ? [] : [entry.draft],
  );
  const [first, ...rest] = ready;
  if (first === undefined) {
    return {
      kind: "refused",
      message: refusalLine({
        problem: "No owner-note row.",
        repair: `${repairStep}`,
      }),
    };
  }
  return {
    kind: "drafted",
    ids: [first.id, ...rest.map((entry) => entry.id)],
    drafts: [first.row, ...rest.map((entry) => entry.row)],
  };
}

function fileStillHolds(
  wikiRoot: string,
  targetFile: WeeklyLogRelativePath,
  expected: Uint8Array | null,
): boolean {
  const onDisk = readRootedFile(
    wikiRoot,
    targetFile,
    weeklyLogFileLimitBytes + 1,
  );
  if (onDisk.kind === "missing") return expected === null;
  if (onDisk.kind === "refused" || expected === null) return false;
  return Buffer.from(expected).equals(onDisk.bytes);
}

function targetFileOf(input: {
  readonly fileKey: string;
  readonly latestFileKey: string | null;
}): WeeklyLogRelativePath | null {
  const { fileKey, latestFileKey } = input;
  if (latestFileKey !== null && fileKey < latestFileKey) return null;
  return parseWeeklyLogRelativePath(`weekly-log/${fileKey}.tsv`);
}

export function writeWeeklyLogRows(input: {
  readonly wikiRoot: string;
  readonly today: LocalDay;
  readonly rows: readonly [OwnerNoteLogRow, ...OwnerNoteLogRow[]];
  readonly archetypeTable: ArchetypeTable | null;
  readonly fileSeam?: WikiWriteSeam;
}): WeeklyLogRowsOutcome {
  const sweep = removeWeeklyLogTempFiles(input.wikiRoot, input.fileSeam);
  if (!sweep.ok) return { kind: "refused", message: sweep.message };
  const read = readWeeklyLog(input.wikiRoot, {
    archetypeTable: archetypeTableStateOf(input.archetypeTable),
  });
  if (read.kind === "unreadable" || read.kind === "invalid") {
    return {
      kind: "refused",
      message: refusalLine({
        problem: "The weekly log cannot be read or its seals do not verify.",
        repair: `${repairStep}`,
      }),
    };
  }
  const existingRows = read.kind === "valid" ? read.rows : [];
  const [firstWanted, ...restWanted] = input.rows.filter(
    (row) => !hasOwnerNoteCiting(existingRows, row),
  );
  if (firstWanted === undefined) return { kind: "unchanged" };
  const iso = isoWeekOfLocalDay(input.today);
  const latestFileKey = read.tail.latestFileKey;
  const targetFile = targetFileOf({
    fileKey: iso.fileKey,
    latestFileKey,
  });
  if (targetFile === null) {
    return {
      kind: "refused",
      message: refusalLine({
        problem: `The clock's ISO week-year ${iso.fileKey} is earlier than the latest weekly log file.`,
        repair:
          "check the wiki clock, then run brief refresh --wiki <root> --rescue again.",
      }),
    };
  }
  const drafted = draftOwnerNoteRows({
    wanted: [firstWanted, ...restWanted],
    firstNumber: nextRowNumber(existingRows),
    today: input.today,
    week: iso.week,
    targetFile,
  });
  if (drafted.kind === "refused") return drafted;
  const sealed = sealDraftLogRows({ tail: read.tail, rows: drafted.drafts });
  if (!sealed.ok) {
    return {
      kind: "refused",
      message: refusalLine({
        problem: "The owner-note row cannot be sealed.",
        repair: `${repairStep}`,
      }),
    };
  }
  const targets = resolveWeeklyLogFiles({
    weeklyLog: read,
    targetFile,
    todayFileKey: iso.fileKey,
    latestFileKey,
  });
  if (!targets.ok) {
    return {
      kind: "refused",
      message: refusalLine({
        problem: `${targets.message}`,
        repair: `${repairStep}`,
      }),
    };
  }
  const { existingBytes } = targets;
  const nextBytes = buildWeeklyLogFileBytes({
    existingBytes,
    sealedLineTexts: sealed.rows.map((row) => row.lineText),
  });
  if (nextBytes.byteLength > weeklyLogFileLimitBytes) {
    return {
      kind: "refused",
      message: refusalLine({
        problem: `${targetFile} would exceed the weekly log size limit.`,
        repair:
          "start a new year file or trim the log by hand, then run brief refresh --wiki <root> --rescue again.",
      }),
    };
  }
  const written = writeWeeklyLogFile({
    wikiRoot: input.wikiRoot,
    targetFile,
    tempRelativePath: weeklyLogTempRelativePath(iso.fileKey),
    nextBytes,
    expectedTarget: targets.expectedTarget,
    previousYearTarget: targets.previousYearTarget,
    ...(input.fileSeam === undefined ? {} : { fileSeam: input.fileSeam }),
  });
  if (written.kind === "written") return { kind: "appended", ids: drafted.ids };
  const message = withWriteRepair(written.message);
  return written.kind === "write-error" &&
    !fileStillHolds(input.wikiRoot, targetFile, existingBytes)
    ? { kind: "unconfirmed", message }
    : { kind: "refused", message };
}

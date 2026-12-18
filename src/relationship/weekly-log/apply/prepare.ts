import type { stateAddon } from "agent-cli-kernel/addons/state";
import type { RecordId } from "../../../note-surface/rules.ts";
import { readDraftUtf8File } from "../../../shared/bounded-file.ts";
import {
  type WeeklyLogFileKey,
  isoWeekOfLocalDay,
} from "../../../shared/local-day/rules.ts";
import { surfaceRefusalMessage } from "../../../shared/note-surface.ts";
import type { UnattendedMode } from "../../../shared/unattended/rules.ts";
import {
  type PlanWeeklyLog,
  weeklyLogTempRelativePath,
} from "../../../shared/weekly-log.ts";
import type { ExpectedRootedFile } from "../../../shared/wiki-write-expected.ts";
import type { WikiWriteSeam } from "../../../shared/wiki-write.ts";
import type { ArchetypeTable } from "../../archetypes/table/rules.ts";
import {
  type RelationshipPlanCommandOptions,
  type RelationshipPlanContext,
  prepareRelationshipPlanContext,
} from "../../plan-prepare.ts";
import { auditWeeklyLogDraftInContext } from "../plan-audit.ts";
import type { WeeklyLogDraftAuditAnswer } from "../plan/draft-audit/rules.ts";
import {
  type LogRowId,
  type WeeklyLogRelativePath,
  parseWeeklyLogRelativePath,
  weeklyLogFileLimitBytes,
} from "../rules.ts";
import { type VerifiedLogTail, sealDraftLogRows } from "../seal/rules.ts";
import {
  type WeeklyLogApplyFinding,
  findingsRefusalText,
  formatInvalidLogFindings,
} from "./findings.ts";
import {
  type NonEmptyDraftLogRows,
  buildWeeklyLogFileBytes,
  hasSealedLogTail,
  parseDraftRowsForApply,
} from "./rules.ts";
import { refusalLine } from "../../../shared/refusal-line.ts";

type StateHandle = Pick<
  ReturnType<typeof stateAddon>,
  "descriptor" | "transaction"
>;

export type WeeklyLogApplyCommandOptions = RelationshipPlanCommandOptions & {
  readonly state: StateHandle;
  readonly excludedSources: ReadonlySet<string>;
  readonly fileSeam?: WikiWriteSeam;
};

type PreviousYearTarget = {
  readonly path: WeeklyLogRelativePath;
  readonly expected: ExpectedRootedFile;
};

export type PrepareWeeklyLogApplyOutcome =
  | {
      readonly kind: "erasure-pending";
      readonly requestId: string;
      readonly message: string;
    }
  | { readonly kind: "store-below-floor"; readonly message: string }
  | { readonly kind: "precondition-unmet"; readonly message: string }
  | {
      readonly kind: "surface-unavailable";
      readonly message: string;
      readonly retryAfterMs: number | null;
    }
  | { readonly kind: "log-unreadable"; readonly message: string }
  | {
      readonly kind: "log-invalid";
      readonly message: string;
      readonly findings: readonly WeeklyLogApplyFinding[];
    }
  | { readonly kind: "clock-before-latest"; readonly message: string }
  | {
      readonly kind: "draft-invalid";
      readonly message: string;
      readonly targetFile: WeeklyLogRelativePath;
      readonly findings: WeeklyLogDraftAuditAnswer["findings"];
    }
  | {
      readonly kind: "over-size-limit";
      readonly message: string;
      readonly targetFile: WeeklyLogRelativePath;
    }
  | {
      readonly kind: "unchanged";
      readonly wikiRoot: string;
      readonly recordId: RecordId;
      readonly targetFile: WeeklyLogRelativePath;
      readonly expectedTarget: ExpectedRootedFile;
      readonly draftRows: NonEmptyDraftLogRows;
      readonly archetypeTable: ArchetypeTable | null;
    }
  | {
      readonly kind: "ready";
      readonly wikiRoot: string;
      readonly recordId: RecordId;
      readonly targetFile: WeeklyLogRelativePath;
      readonly tempRelativePath: string;
      readonly expectedTarget: ExpectedRootedFile;
      readonly previousYearTarget: PreviousYearTarget | null;
      readonly nextBytes: Uint8Array;
      readonly appendedIds: readonly [LogRowId, ...LogRowId[]];
      readonly draftRows: NonEmptyDraftLogRows;
      readonly tail: VerifiedLogTail;
      readonly archetypeTable: ArchetypeTable | null;
    };

export function resolveWeeklyLogFiles(input: {
  readonly weeklyLog: PlanWeeklyLog;
  readonly targetFile: WeeklyLogRelativePath;
  readonly todayFileKey: WeeklyLogFileKey;
  readonly latestFileKey: WeeklyLogFileKey | null;
}):
  | {
      readonly ok: true;
      readonly existingBytes: Uint8Array | null;
      readonly expectedTarget: ExpectedRootedFile;
      readonly previousYearTarget: PreviousYearTarget | null;
    }
  | { readonly ok: false; readonly message: string } {
  const existingBytes =
    input.weeklyLog.kind === "valid"
      ? (input.weeklyLog.fileBytes.get(input.targetFile) ?? null)
      : null;
  const expectedTarget: ExpectedRootedFile =
    existingBytes === null
      ? { kind: "absent" }
      : { kind: "bytes", bytes: existingBytes };
  let previousYearTarget: PreviousYearTarget | null = null;
  if (
    input.latestFileKey !== null &&
    input.latestFileKey < input.todayFileKey
  ) {
    const previousPath = parseWeeklyLogRelativePath(
      `weekly-log/${input.latestFileKey}.tsv`,
    );
    if (previousPath === null) {
      return {
        ok: false,
        message: "Previous weekly log year path is invalid.",
      };
    }
    const prevBytes =
      input.weeklyLog.kind === "valid"
        ? input.weeklyLog.fileBytes.get(previousPath)
        : undefined;
    if (prevBytes === undefined) {
      return {
        ok: false,
        message: refusalLine({
          problem: `${previousPath} disappeared before write.`,
          repair: `inspect ${previousPath} and retry.`,
        }),
      };
    }
    previousYearTarget = {
      path: previousPath,
      expected: { kind: "bytes", bytes: prevBytes },
    };
  }
  return { ok: true, existingBytes, expectedTarget, previousYearTarget };
}

function checkTrailingUnchanged(input: {
  readonly wikiRoot: string;
  readonly context: RelationshipPlanContext;
  readonly draftRows: NonEmptyDraftLogRows;
}): PrepareWeeklyLogApplyOutcome | null {
  if (input.context.weeklyLog.kind !== "valid") return null;
  if (input.draftRows.some((row) => row.record !== input.context.recordId)) {
    return null;
  }
  const lastFile = input.context.weeklyLog.files.at(-1);
  if (lastFile === undefined) return null;
  const lastFileChainRows = input.context.weeklyLog.chainRows.filter(
    (row) => row.path === lastFile.path,
  );
  if (
    !hasSealedLogTail({
      draftRows: input.draftRows,
      lastFileChainRows,
    })
  ) {
    return null;
  }
  const lastBytes = input.context.weeklyLog.fileBytes.get(lastFile.path);
  if (lastBytes === undefined) {
    return {
      kind: "log-unreadable",
      message: refusalLine({
        problem: `${lastFile.path} disappeared during read.`,
        repair: `inspect ${lastFile.path} and retry.`,
      }),
    };
  }
  return {
    kind: "unchanged",
    wikiRoot: input.wikiRoot,
    recordId: input.context.recordId,
    targetFile: lastFile.path,
    expectedTarget: { kind: "bytes", bytes: lastBytes },
    draftRows: input.draftRows,
    archetypeTable: input.context.archetypeTable,
  };
}

function collectDraftRowIds(
  rows: NonEmptyDraftLogRows,
): readonly [LogRowId, ...LogRowId[]] | null {
  const ids: LogRowId[] = [];
  for (const row of rows) {
    if (row.id === null) return null;
    ids.push(row.id);
  }
  const [firstId, ...restIds] = ids;
  return firstId === undefined ? null : [firstId, ...restIds];
}

function sealAndAssembleApply(input: {
  readonly wikiRoot: string;
  readonly context: RelationshipPlanContext;
  readonly rows: NonEmptyDraftLogRows;
  readonly targetFile: WeeklyLogRelativePath;
  readonly todayFileKey: WeeklyLogFileKey;
}): PrepareWeeklyLogApplyOutcome {
  const { wikiRoot, context, rows, targetFile, todayFileKey } = input;
  const appendedIds = collectDraftRowIds(rows);
  if (appendedIds === null) {
    return {
      kind: "precondition-unmet",
      message: refusalLine({
        problem: "Draft row ID is missing after audit.",
        repair: "check the draft row IDs and run weekly-log apply again.",
      }),
    };
  }
  const sealed = sealDraftLogRows({ tail: context.weeklyLog.tail, rows });
  if (!sealed.ok) {
    return {
      kind: "precondition-unmet",
      message: refusalLine({
        problem: `Draft row ${String(sealed.index + 1)} must carry "-" in its seal cell.`,
        repair: 'set the seal cell to "-" and run weekly-log apply again.',
      }),
    };
  }
  const targets = resolveWeeklyLogFiles({
    weeklyLog: context.weeklyLog,
    targetFile,
    todayFileKey,
    latestFileKey: context.weeklyLog.tail.latestFileKey,
  });
  if (!targets.ok) {
    return { kind: "log-unreadable", message: targets.message };
  }
  const nextBytes = buildWeeklyLogFileBytes({
    existingBytes: targets.existingBytes,
    sealedLineTexts: sealed.rows.map((row) => row.lineText),
  });
  if (nextBytes.byteLength > weeklyLogFileLimitBytes) {
    return {
      kind: "over-size-limit",
      targetFile,
      message: refusalLine({
        problem: `${targetFile} would be ${String(nextBytes.byteLength)} bytes, exceeding the ${String(weeklyLogFileLimitBytes)}-byte limit.`,
        repair: "reduce the draft size and run weekly-log apply again.",
      }),
    };
  }
  return {
    kind: "ready",
    wikiRoot,
    recordId: context.recordId,
    targetFile,
    tempRelativePath: weeklyLogTempRelativePath(todayFileKey),
    expectedTarget: targets.expectedTarget,
    previousYearTarget: targets.previousYearTarget,
    nextBytes,
    appendedIds,
    draftRows: rows,
    tail: context.weeklyLog.tail,
    archetypeTable: context.archetypeTable,
  };
}

async function buildReadyApply(input: {
  readonly wikiRoot: string;
  readonly context: RelationshipPlanContext;
  readonly draftText: string;
  readonly targetFile: WeeklyLogRelativePath;
  readonly todayFileKey: WeeklyLogFileKey;
  readonly unattended: UnattendedMode;
  readonly options: WeeklyLogApplyCommandOptions;
}): Promise<PrepareWeeklyLogApplyOutcome> {
  const { wikiRoot, context, draftText, targetFile, todayFileKey, options } =
    input;
  const parsedDraft = parseDraftRowsForApply(draftText, targetFile);
  if (parsedDraft.kind === "empty") {
    return {
      kind: "precondition-unmet",
      message: refusalLine({
        problem: "Draft file has no rows to append.",
        repair:
          "add one or more weekly log rows to the draft file and run weekly-log apply again.",
      }),
    };
  }
  if (parsedDraft.kind === "rows" && parsedDraft.canCheckUnchanged) {
    const unchanged = checkTrailingUnchanged({
      wikiRoot,
      context,
      draftRows: parsedDraft.rows,
    });
    if (unchanged !== null) return unchanged;
  }
  const audit = await auditWeeklyLogDraftInContext({
    context,
    draftText,
    unattended: input.unattended,
    options,
  });
  if (audit.status === "findings") {
    return {
      kind: "draft-invalid",
      targetFile: audit.targetFile,
      findings: audit.findings,
      message: findingsRefusalText(
        `Weekly log draft refused with ${String(audit.findings.length)} finding${audit.findings.length === 1 ? "" : "s"}: `,
        audit.findings,
        refusalLine({
          problem: ".",
          repair:
            "fix every finding in the draft and run weekly-log apply again.",
        }),
      ),
    };
  }
  if (parsedDraft.kind !== "rows") {
    return {
      kind: "precondition-unmet",
      message: refusalLine({
        problem: "Draft file could not be parsed after audit.",
        repair: "check the draft file format and run weekly-log apply again.",
      }),
    };
  }
  return sealAndAssembleApply({
    wikiRoot,
    context,
    rows: parsedDraft.rows,
    targetFile,
    todayFileKey,
  });
}

export async function prepareWeeklyLogApply(input: {
  readonly cli: string;
  readonly wikiRoot: string;
  readonly rawRecordId: string;
  readonly rawDraftPath: string;
  readonly unattended: UnattendedMode;
  readonly options: WeeklyLogApplyCommandOptions;
}): Promise<PrepareWeeklyLogApplyOutcome> {
  const { cli, wikiRoot, rawRecordId, rawDraftPath, options } = input;
  const planOutcome = await prepareRelationshipPlanContext({
    cli,
    wikiRoot,
    rawRecordId,
    draftMode: { kind: "plan-only" },
    weeklyLogMode: "return-problem",
    environment: options.environment,
    sources: options.sources,
    families: options.families,
    relationship: options.relationship,
    calendar: options.calendar,
    sectionAccessFor: options.sectionAccessFor,
    readSection: options.readSection,
  });
  if (planOutcome.kind === "erasure-pending") {
    return {
      kind: "erasure-pending",
      requestId: planOutcome.requestId,
      message: planOutcome.message,
    };
  }
  if (planOutcome.kind === "below-floor") {
    return { kind: "store-below-floor", message: planOutcome.message };
  }
  if (planOutcome.kind === "precondition") {
    return { kind: "precondition-unmet", message: planOutcome.message };
  }
  if (planOutcome.kind === "surface-fault") {
    if (planOutcome.fault.kind === "unavailable") {
      return {
        kind: "surface-unavailable",
        message: surfaceRefusalMessage(planOutcome.fault),
        retryAfterMs: planOutcome.fault.retryAfterMs ?? null,
      };
    }
    return {
      kind: "precondition-unmet",
      message: surfaceRefusalMessage(planOutcome.fault),
    };
  }
  const draftRead = readDraftUtf8File(rawDraftPath, weeklyLogFileLimitBytes, {
    rejectBom: true,
  });
  if (!draftRead.ok) {
    return { kind: "precondition-unmet", message: draftRead.message };
  }
  if (planOutcome.kind === "weekly-log-problem") {
    return formatInvalidLogFindings(wikiRoot, planOutcome.weeklyLog);
  }
  const context = planOutcome.context;
  const todayIso = isoWeekOfLocalDay(context.today);
  const latestKey = context.weeklyLog.tail.latestFileKey;
  if (latestKey !== null && todayIso.fileKey < latestKey) {
    return {
      kind: "clock-before-latest",
      message: refusalLine({
        problem: `Clock ISO week-year ${todayIso.fileKey} is earlier than the latest weekly log file ${latestKey}.`,
        repair: "check the wiki clock and run weekly-log apply again.",
      }),
    };
  }
  const targetFile = parseWeeklyLogRelativePath(
    `weekly-log/${todayIso.fileKey}.tsv`,
  );
  if (targetFile === null) {
    return {
      kind: "precondition-unmet",
      message: refusalLine({
        problem: "Target weekly log path is invalid.",
        repair: "check the wiki clock and retry.",
      }),
    };
  }
  return buildReadyApply({
    wikiRoot,
    context,
    draftText: draftRead.text,
    targetFile,
    todayFileKey: todayIso.fileKey,
    unattended: input.unattended,
    options,
  });
}

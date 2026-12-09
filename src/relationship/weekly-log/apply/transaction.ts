import type { StateCapability } from "agent-cli-kernel";
import { removeWeeklyLogTempFiles } from "../../../shared/weekly-log-write.ts";
import { readWeeklyLog } from "../../../shared/weekly-log.ts";
import { checkExpectedRootedFile } from "../../../shared/wiki-write-expected.ts";
import {
  WikiWriteRefusal,
  writeRootedBytes,
} from "../../../shared/wiki-write.ts";
import {
  type ArchetypeTable,
  archetypeTableStateOf,
} from "../../archetypes/table/rules.ts";
import type { WeeklyLogRelativePath } from "../rules.ts";
import type {
  PrepareWeeklyLogApplyOutcome,
  WeeklyLogApplyCommandOptions,
} from "./prepare.ts";
import { type NonEmptyDraftLogRows, hasSealedLogTail } from "./rules.ts";

export const weeklyLogWriteEffect = "weekly-log.append";

export type ReadyWeeklyLogApplyOutcome = Extract<
  PrepareWeeklyLogApplyOutcome,
  { readonly kind: "unchanged" | "ready" }
>;

type TransactionHolder = {
  preEffectFailure:
    | { readonly kind: "sweep-failed"; readonly message: string }
    | {
        readonly kind: "target-changed";
        readonly path: WeeklyLogRelativePath;
      }
    | { readonly kind: "target-refused"; readonly message: string }
    | null;
  writeFailure: {
    readonly kind: "target-changed" | "write-error";
    readonly message: string;
  } | null;
};

function verifyWeeklyLogApplyReadBack(
  wikiRoot: string,
  targetFile: WeeklyLogRelativePath,
  draftRows: NonEmptyDraftLogRows,
  archetypeTable: ArchetypeTable | null,
): boolean {
  const read = readWeeklyLog(wikiRoot, {
    archetypeTable: archetypeTableStateOf(archetypeTable),
  });
  if (read.kind !== "valid") return false;
  const targetChainRows = read.chainRows.filter(
    (row) => row.path === targetFile,
  );
  return hasSealedLogTail({
    draftRows,
    lastFileChainRows: targetChainRows,
  });
}

function checkStage1Targets(
  prepared: ReadyWeeklyLogApplyOutcome,
): TransactionHolder["preEffectFailure"] {
  const mainCheck = checkExpectedRootedFile(
    prepared.wikiRoot,
    prepared.targetFile,
    prepared.expectedTarget,
  );
  if (mainCheck.kind === "target-changed") {
    return { kind: "target-changed", path: prepared.targetFile };
  }
  if (mainCheck.kind === "refused") {
    return { kind: "target-refused", message: mainCheck.message };
  }
  if (prepared.kind === "ready" && prepared.previousYearTarget !== null) {
    const prevCheck = checkExpectedRootedFile(
      prepared.wikiRoot,
      prepared.previousYearTarget.path,
      prepared.previousYearTarget.expected,
    );
    if (prevCheck.kind === "target-changed") {
      return {
        kind: "target-changed",
        path: prepared.previousYearTarget.path,
      };
    }
    if (prevCheck.kind === "refused") {
      return { kind: "target-refused", message: prevCheck.message };
    }
  }
  return null;
}

export async function runWeeklyLogApplyTransaction(
  identity: string,
  stateContext: StateCapability<typeof weeklyLogWriteEffect>,
  prepared: ReadyWeeklyLogApplyOutcome,
  options: WeeklyLogApplyCommandOptions,
) {
  const holder: TransactionHolder = {
    preEffectFailure: null,
    writeFailure: null,
  };
  const txOutcome = await options.state.transaction(
    stateContext,
    {
      command: identity,
      scope: { resources: [{ resource: "wiki", path: prepared.wikiRoot }] },
      supersedeUnresolved: true,
    },
    async (transaction) => {
      const sweep = removeWeeklyLogTempFiles(
        prepared.wikiRoot,
        options.fileSeam,
      );
      if (!sweep.ok) {
        holder.preEffectFailure = {
          kind: "sweep-failed",
          message: sweep.message,
        };
        return;
      }
      const stage1Failure = checkStage1Targets(prepared);
      if (stage1Failure !== null) {
        holder.preEffectFailure = stage1Failure;
        return;
      }
      await transaction.record(
        weeklyLogWriteEffect,
        () => {
          if (prepared.kind === "unchanged") {
            return Promise.resolve();
          }
          try {
            writeRootedBytes(
              prepared.wikiRoot,
              prepared.targetFile,
              prepared.nextBytes,
              {
                tempRelativePath: prepared.tempRelativePath,
                createParents: true,
                verifyReadBack: true,
                expectedTarget: prepared.expectedTarget,
                ...(prepared.previousYearTarget === null
                  ? {}
                  : { additionalExpectedFiles: [prepared.previousYearTarget] }),
                ...(options.fileSeam === undefined
                  ? {}
                  : { fileSeam: options.fileSeam }),
              },
            );
          } catch (error) {
            if (
              error instanceof WikiWriteRefusal &&
              error.reason === "target-changed"
            ) {
              holder.writeFailure = {
                kind: "target-changed",
                message: error.message,
              };
            } else {
              holder.writeFailure = {
                kind: "write-error",
                message:
                  error instanceof Error
                    ? error.message
                    : "Weekly log write did not finish.",
              };
            }
          }
          return Promise.resolve();
        },
        () => {
          if (holder.writeFailure !== null) {
            return Promise.resolve(false);
          }
          return Promise.resolve(
            verifyWeeklyLogApplyReadBack(
              prepared.wikiRoot,
              prepared.targetFile,
              prepared.draftRows,
              prepared.archetypeTable,
            ),
          );
        },
      );
    },
  );
  return { txOutcome, holder };
}

export function preEffectFailureAnswer(
  failure: TransactionHolder["preEffectFailure"],
  fallbackFile: WeeklyLogRelativePath,
) {
  if (failure?.kind === "sweep-failed") {
    return {
      causeCode: "DOMAIN_WIKI_WRITE_UNAVAILABLE" as const,
      reason: "sweep-failed",
      message: failure.message,
      data: { retryAfterMs: null },
    };
  }
  if (failure?.kind === "target-changed") {
    return {
      causeCode: "DOMAIN_WIKI_WRITE_REFUSED" as const,
      reason: "target-changed",
      message: `${failure.path} changed on disk before weekly-log apply started. Repair: inspect ${failure.path} and run weekly-log apply again.`,
      data: null,
    };
  }
  return {
    causeCode: "DOMAIN_WIKI_WRITE_REFUSED" as const,
    reason: "target-refused",
    message:
      failure?.message ??
      `${fallbackFile} could not be checked before write. Repair: inspect ${fallbackFile} and run weekly-log apply again.`,
    data: null,
  };
}

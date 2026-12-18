import { resolve } from "node:path";
import { changing, commonCauses } from "agent-cli-kernel";
import { surfaceProfileFor } from "../../shared/surface-profile.ts";
import {
  unattendedModeOf,
  unattendedOption,
} from "../../shared/unattended/rules.ts";
import {
  noEffects,
  noInput,
  preconditionUnmet,
  stringOption,
  wikiOption,
  withWikiRoot,
} from "../../shared/wiki-command.ts";
import type { WikiHelpGroup } from "../../shared/wiki-command.ts";
import { weeklyLogApplyDiagnosticsFor } from "./apply/diagnostics.ts";
import { weeklyLogApplyPlainLines } from "./apply/plain/rules.ts";
import {
  type PrepareWeeklyLogApplyOutcome,
  type WeeklyLogApplyCommandOptions,
  prepareWeeklyLogApply,
} from "./apply/prepare.ts";
import { weeklyLogApplyStations } from "./apply/stations.ts";
import {
  type ReadyWeeklyLogApplyOutcome,
  preEffectFailureAnswer,
  runWeeklyLogApplyTransaction,
  weeklyLogWriteEffect,
} from "./apply/transaction.ts";
import type { LogRowId, WeeklyLogRelativePath } from "./rules.ts";
import { wikiWriteCauseOf } from "../wiki-write-stations.ts";
import { refusalLine } from "../../shared/refusal-line.ts";

const recordOption = stringOption(
  "--record",
  "Record ID of one filed record in an enabled family.",
  true,
);

const draftOption = stringOption(
  "--draft",
  "Path to a headerless TSV file of weekly log rows to audit, seal, and append.",
  true,
);

type WeeklyLogApplyData =
  | {
      readonly status: "written";
      readonly file: WeeklyLogRelativePath;
      readonly rowIds: readonly [LogRowId, ...LogRowId[]];
    }
  | {
      readonly status: "unchanged";
      readonly file: WeeklyLogRelativePath;
    };

type RefusedPrepareOutcome = Exclude<
  PrepareWeeklyLogApplyOutcome,
  ReadyWeeklyLogApplyOutcome
>;

function mapPreparedRefusal(prepared: RefusedPrepareOutcome) {
  switch (prepared.kind) {
    case "erasure-pending":
      return {
        causeCode: "DOMAIN_INGESTION_ERASURE_PENDING" as const,
        reason: "erasure-pending",
        message: prepared.message,
        data: { requestId: prepared.requestId },
      };
    case "store-below-floor":
      return {
        causeCode: "DOMAIN_INGESTION_STORE_BELOW_FLOOR" as const,
        reason: "store-below-floor",
        message: prepared.message,
        data: null,
      };
    case "precondition-unmet":
      return {
        causeCode:
          "DOMAIN_PRECONDITION_UNMET" as const satisfies keyof typeof commonCauses,
        reason: "precondition-unmet",
        message: prepared.message,
        data: null,
      };
    case "surface-unavailable":
      return {
        causeCode: "DOMAIN_WIKI_WRITE_UNAVAILABLE" as const,
        reason: "surface-unavailable",
        message: prepared.message,
        data: { retryAfterMs: prepared.retryAfterMs },
      };
    case "log-unreadable":
      return {
        causeCode: "DOMAIN_WIKI_WRITE_REFUSED" as const,
        reason: "log-unreadable",
        message: prepared.message,
        data: null,
      };
    case "log-invalid":
      return {
        causeCode: "DOMAIN_WIKI_WRITE_REFUSED" as const,
        reason: "log-invalid",
        findingCount: prepared.findings.length,
        message: prepared.message,
        data: { findings: prepared.findings },
      };
    case "clock-before-latest":
      return {
        causeCode: "DOMAIN_WIKI_WRITE_REFUSED" as const,
        reason: "clock-before-latest",
        message: prepared.message,
        data: null,
      };
    case "draft-invalid":
      return {
        causeCode: "DOMAIN_WIKI_WRITE_REFUSED" as const,
        reason: "draft-invalid",
        findingCount: prepared.findings.length,
        file: prepared.targetFile,
        message: prepared.message,
        data: { findings: prepared.findings },
      };
    case "over-size-limit":
      return {
        causeCode: "DOMAIN_WIKI_WRITE_REFUSED" as const,
        reason: "over-size-limit",
        file: prepared.targetFile,
        message: prepared.message,
        data: null,
      };
    default: {
      const unhandled: never = prepared;
      return unhandled;
    }
  }
}

function splitPreparedOutcome(prepared: PrepareWeeklyLogApplyOutcome):
  | { readonly ready: true; readonly value: ReadyWeeklyLogApplyOutcome }
  | {
      readonly ready: false;
      readonly failure: ReturnType<typeof mapPreparedRefusal>;
    } {
  switch (prepared.kind) {
    case "unchanged":
    case "ready":
      return { ready: true, value: prepared };
    case "erasure-pending":
    case "store-below-floor":
    case "precondition-unmet":
    case "surface-unavailable":
    case "log-unreadable":
    case "log-invalid":
    case "clock-before-latest":
    case "draft-invalid":
    case "over-size-limit":
      return { ready: false, failure: mapPreparedRefusal(prepared) };
    default: {
      const unhandled: never = prepared;
      return unhandled;
    }
  }
}

function buildSuccessReply(prepared: ReadyWeeklyLogApplyOutcome): {
  readonly message: string;
  readonly data: WeeklyLogApplyData;
} {
  if (prepared.kind === "unchanged") {
    return {
      message: `Weekly log apply for ${prepared.recordId}: unchanged (${prepared.targetFile}).`,
      data: {
        status: "unchanged",
        file: prepared.targetFile,
      },
    };
  }
  const count = prepared.appendedIds.length;
  return {
    message: `Weekly log apply for ${prepared.recordId}: appended ${String(count)} row${count === 1 ? "" : "s"} to ${prepared.targetFile}.`,
    data: {
      status: "written",
      file: prepared.targetFile,
      rowIds: prepared.appendedIds,
    },
  };
}

function recordSuccessDiagnostic(
  diagnostics: ReturnType<typeof weeklyLogApplyDiagnosticsFor>,
  prepared: ReadyWeeklyLogApplyOutcome,
): void {
  if (prepared.kind === "unchanged") {
    diagnostics.unchanged({
      file: prepared.targetFile,
      rowCount: prepared.draftRows.length,
    });
  } else {
    diagnostics.completed({
      file: prepared.targetFile,
      rowCount: prepared.appendedIds.length,
    });
  }
}

function unconfirmedResultPayload(input: {
  readonly prepared: ReadyWeeklyLogApplyOutcome;
  readonly holder: Awaited<
    ReturnType<typeof runWeeklyLogApplyTransaction>
  >["holder"];
  readonly transactionState: string;
  readonly diagnostics: ReturnType<typeof weeklyLogApplyDiagnosticsFor>;
}) {
  const { prepared, holder, transactionState, diagnostics } = input;
  const reason = holder.writeFailure?.kind ?? "read-back-unconfirmed";
  diagnostics.unconfirmed({
    file: prepared.targetFile,
    rowCount: prepared.draftRows.length,
    transactionState,
    reason,
  });
  const detail =
    holder.writeFailure === null
      ? "Weekly log apply started and did not confirm."
      : `Weekly log apply started and did not confirm: ${holder.writeFailure.message}`;
  return {
    message: refusalLine({
      problem: `${detail}`,
      repair: `run state report, inspect ${prepared.targetFile}, and run weekly-log apply again with the same draft (fix the draft first if it now refuses).`,
    }),
    data: null,
  };
}

export function weeklyLogApplyFor<const Cli extends string>(
  cli: Cli,
  options: WeeklyLogApplyCommandOptions,
) {
  const identity: `${Cli}.weekly-log.apply` = `${cli}.weekly-log.apply`;
  const state = options.state;

  return changing({
    identity,
    route: ["weekly-log", "apply"],
    summary:
      "Audit, seal, and append drafted weekly log rows to the latest year file.",
    group: "Relationships" satisfies WikiHelpGroup,
    input: {
      ...noInput,
      options: [wikiOption, recordOption, draftOption, unattendedOption],
    },
    capabilities: { diagnostics: true },
    effectClass: "repository-local",
    effects: [weeklyLogWriteEffect],
    ifNoResult: state.descriptor.ifNoResult,
    heldLockCause: "DOMAIN_WIKI_WRITE_HELD",
    unresolvedCaseCause: "DOMAIN_WIKI_WRITE_UNRESOLVED",
    stations: weeklyLogApplyStations(cli, identity),
    plain: weeklyLogApplyPlainLines,
    run: async (parsed, context) => {
      const diagnostics = weeklyLogApplyDiagnosticsFor(context.diagnostics);
      const profile = surfaceProfileFor(
        options.noteSurface,
        resolve(parsed["--wiki"]),
      );
      const rootOutcome = await withWikiRoot(
        parsed["--wiki"],
        (wikiRoot) =>
          prepareWeeklyLogApply({
            cli,
            wikiRoot,
            rawRecordId: parsed["--record"],
            rawDraftPath: parsed["--draft"],
            unattended: unattendedModeOf({
              option: parsed["--unattended"],
              environment: options.environment,
            }),
            options,
          }),
        profile,
      );
      if (!rootOutcome.ok) {
        diagnostics.refused({
          causeCode:
            "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
          reason: "wiki-root",
        });
        return context.result(preconditionUnmet(identity), rootOutcome.refusal);
      }
      const split = splitPreparedOutcome(rootOutcome.value);
      if (!split.ready) {
        diagnostics.refused({
          causeCode: split.failure.causeCode,
          reason: split.failure.reason,
          ...(split.failure.findingCount === undefined
            ? {}
            : { findingCount: split.failure.findingCount }),
          ...(split.failure.file === undefined
            ? {}
            : { file: split.failure.file }),
        });
        return context.result(
          { commandIdentity: identity, causeCode: split.failure.causeCode },
          {
            message: split.failure.message,
            data: split.failure.data,
            effects: noEffects,
          },
        );
      }
      const prepared = split.value;
      const { txOutcome, holder } = await runWeeklyLogApplyTransaction(
        identity,
        context.state,
        prepared,
        options,
      );
      if (txOutcome.kind !== "ran") {
        const causeCode = wikiWriteCauseOf(txOutcome.kind);
        diagnostics.refused({
          causeCode,
          reason: txOutcome.kind,
          file: prepared.targetFile,
        });
        return context.result(
          { commandIdentity: identity, causeCode },
          {
            message: refusalLine({
              problem: `Weekly log apply refused (${txOutcome.kind}).`,
              repair: "run state report and retry.",
            }),
            data:
              causeCode === "DOMAIN_WIKI_WRITE_UNAVAILABLE"
                ? { retryAfterMs: null }
                : null,
            effects: noEffects,
          },
        );
      }
      if (txOutcome.proof.transactionState === "unchanged") {
        const refused = preEffectFailureAnswer(
          holder.preEffectFailure,
          prepared.targetFile,
        );
        diagnostics.refused({
          causeCode: refused.causeCode,
          reason: refused.reason,
          file: prepared.targetFile,
        });
        return context.result(
          { commandIdentity: identity, causeCode: refused.causeCode },
          {
            message: refused.message,
            data: refused.data,
            effects: noEffects,
          },
        );
      }
      if (
        txOutcome.proof.transactionState !== "completed" ||
        holder.writeFailure !== null
      ) {
        const payload = unconfirmedResultPayload({
          prepared,
          holder,
          transactionState: txOutcome.proof.transactionState,
          diagnostics,
        });
        return context.result(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_WIKI_WRITE_UNCONFIRMED",
          },
          { ...payload, transaction: txOutcome.proof },
        );
      }
      const reply = buildSuccessReply(prepared);
      recordSuccessDiagnostic(diagnostics, prepared);
      return context.result(
        {
          commandIdentity: identity,
          causeCode: "SUCCESS_COMPLETED" satisfies keyof typeof commonCauses,
        },
        {
          message: reply.message,
          data: reply.data,
          transaction: txOutcome.proof,
        },
      );
    },
  });
}

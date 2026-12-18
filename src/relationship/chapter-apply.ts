import { resolve } from "node:path";
import { changing, commonCauses } from "agent-cli-kernel";
import { surfaceProfileFor } from "../shared/surface-profile.ts";
import { unattendedOption } from "../shared/unattended/rules.ts";
import {
  noEffects,
  noInput,
  preconditionUnmet,
  stringOption,
  wikiOption,
  withWikiRootAsync,
} from "../shared/wiki-command.ts";
import type { WikiHelpGroup } from "../shared/wiki-command.ts";
import type { ViewFinding } from "./chapter-apply/generated/rules.ts";
import { chapterApplyPlainLines } from "./chapter-apply/plain/rules.ts";
import { prepareChapterApply } from "./chapter-apply/prepare.ts";
import type {
  ChapterApplyCommandOptions,
  PrepareApplyOutcome,
} from "./chapter-apply/prepare.ts";
import { prepareChapterRepair } from "./chapter-apply/repair/prepare.ts";
import type { ChapterRepairSummary } from "./chapter-apply/repair/rules.ts";
import type { RevisionPrepareOutcome } from "./chapter-apply/revision/outcomes.ts";
import { prepareChapterRevision } from "./chapter-apply/revision/prepare.ts";
import { parseChapterApplyInput } from "./chapter-apply/revision/rules.ts";
import { unchangedFaultAnswer } from "./chapter-apply/settle.ts";
import { chapterApplyStations } from "./chapter-apply/stations.ts";
import {
  type ReadyApplyOutcome,
  type TransactionStepState,
  runApplyTransaction,
  unconfirmedCommit,
  unconfirmedRepairOf,
  writeEffect,
} from "./chapter-apply/transaction.ts";
import { chapterApplyOwnerRequired } from "./chapter-apply/unattended.ts";
import { wikiWriteCauseOf } from "./wiki-write-stations.ts";
import { refusalLine } from "../shared/refusal-line.ts";

const recordOption = stringOption(
  "--record",
  "Record ID of one filed record in an enabled family.",
  true,
);

const draftOption = stringOption(
  "--draft",
  "Path to a draft relationship section file in plain form to audit and write.",
  false,
);

const reviseOption = stringOption(
  "--revise",
  "Chapter key (yyyy-mm) of one reopened approved chapter to revise with --draft.",
  false,
);

const repairOption = {
  name: "--repair",
  aliases: [],
  summary:
    "Restore approved chapters whose block is missing or no longer matches its seal.",
  required: false,
  repeatable: false,
  value: null,
} as const;

type ChapterApplyData =
  | {
      readonly status: "written" | "unchanged";
      readonly record: string;
      readonly headingsWritten: readonly string[];
      readonly chapterKey: string | null;
      readonly location: string;
      readonly findings?: readonly ViewFinding[];
    }
  | {
      readonly status: "repaired";
      readonly record: string;
      readonly chapterKeys: readonly string[];
      readonly repairedChapters: readonly ChapterRepairSummary[];
      readonly location: string;
    };

type PreparedRefusal = Exclude<PrepareApplyOutcome, ReadyApplyOutcome>;

function buildSuccessReply(prepared: ReadyApplyOutcome): {
  readonly message: string;
  readonly data: ChapterApplyData;
} {
  switch (prepared.kind) {
    case "unchanged":
    case "unchanged-settle":
    case "close-published-revision":
    case "unchanged-revise":
      return {
        message: `Chapter apply for ${prepared.recordId}: unchanged (${prepared.location}).`,
        data: {
          status: "unchanged",
          record: prepared.recordId,
          headingsWritten: [],
          chapterKey: null,
          location: prepared.location,
          ...(prepared.findings.length === 0
            ? {}
            : { findings: prepared.findings }),
        },
      };
    case "ready-repair": {
      const chapterKeys = prepared.repairPlan.repairedChapters.map(
        (chapter) => chapter.chapterKey,
      );
      return {
        message: `Chapter apply for ${prepared.recordId}: repaired ${String(chapterKeys.length)} chapter${chapterKeys.length === 1 ? "" : "s"} in ${prepared.location}.`,
        data: {
          status: "repaired",
          record: prepared.recordId,
          chapterKeys,
          repairedChapters: prepared.repairPlan.repairedChapters,
          location: prepared.location,
        },
      };
    }
    case "ready":
    case "ready-revise": {
      const headingsWritten = prepared.editPlan.headingsWritten;
      return {
        message: `Chapter apply for ${prepared.recordId}: wrote ${String(headingsWritten.length)} block${headingsWritten.length === 1 ? "" : "s"} to ${prepared.location}.`,
        data: {
          status: "written",
          record: prepared.recordId,
          headingsWritten,
          chapterKey: prepared.editPlan.chapterKey,
          location: prepared.location,
          ...(prepared.findings.length === 0
            ? {}
            : { findings: prepared.findings }),
        },
      };
    }
    default: {
      const unhandled: never = prepared;
      return unhandled;
    }
  }
}

function preparedRefusalPayload(prepared: PreparedRefusal) {
  switch (prepared.kind) {
    case "erasure-pending":
      return {
        causeCode: "DOMAIN_INGESTION_ERASURE_PENDING" as const,
        message: prepared.message,
        data: { requestId: prepared.requestId },
      };
    case "below-floor":
      return {
        causeCode: "DOMAIN_INGESTION_STORE_BELOW_FLOOR" as const,
        message: prepared.message,
        data: null,
      };
    case "precondition":
      return {
        causeCode:
          "DOMAIN_PRECONDITION_UNMET" as const satisfies keyof typeof commonCauses,
        message: prepared.message,
        data: null,
      };
    case "unavailable":
      return {
        causeCode: "DOMAIN_WIKI_WRITE_UNAVAILABLE" as const,
        message: prepared.message,
        data: { retryAfterMs: prepared.retryAfterMs },
      };
    case "refused":
      return {
        causeCode: "DOMAIN_WIKI_WRITE_REFUSED" as const,
        message: prepared.message,
        data: prepared.data,
      };
    default: {
      const unhandled: never = prepared;
      return unhandled;
    }
  }
}

function unchangedTransactionRefusal(step: TransactionStepState) {
  if (step.kind === "preflight-refused") {
    return step.refusal.kind === "prepared-refusal"
      ? preparedRefusalPayload(step.refusal.refusal)
      : unchangedFaultAnswer(step.refusal.fault);
  }
  const fault =
    step.kind === "published" && step.outcome.kind === "refused"
      ? step.outcome.fault
      : null;
  return unchangedFaultAnswer(fault);
}

function splitPreparedOutcome(prepared: RevisionPrepareOutcome):
  | { readonly ready: true; readonly value: ReadyApplyOutcome }
  | {
      readonly ready: false;
      readonly failure: ReturnType<typeof preparedRefusalPayload>;
    } {
  switch (prepared.kind) {
    case "unchanged":
    case "unchanged-settle":
    case "ready":
    case "ready-repair":
    case "ready-revise":
    case "close-published-revision":
    case "unchanged-revise":
      return { ready: true, value: prepared };
    case "erasure-pending":
    case "below-floor":
    case "precondition":
    case "unavailable":
    case "refused":
      return { ready: false, failure: preparedRefusalPayload(prepared) };
    default: {
      const unhandled: never = prepared;
      return unhandled;
    }
  }
}

export function chapterApplyFor<const Cli extends string>(
  cli: Cli,
  options: ChapterApplyCommandOptions,
) {
  const identity: `${Cli}.chapter.apply` = `${cli}.chapter.apply`;
  const state = options.state;

  return changing({
    identity,
    route: ["chapter", "apply"],
    summary:
      "Audit one drafted relationship section and write it through the note surface.",
    group: "Relationships" satisfies WikiHelpGroup,
    input: {
      ...noInput,
      options: [
        wikiOption,
        recordOption,
        draftOption,
        reviseOption,
        repairOption,
        unattendedOption,
      ],
      constraints: [
        { kind: "exclusive", members: ["--draft", "--repair"] },
        { kind: "requires", ifPresent: "--revise", thenPresent: "--draft" },
      ],
    },
    capabilities: { diagnostics: true },
    effectClass: "external",
    effects: [writeEffect],
    ifNoResult: state.descriptor.ifNoResult,
    heldLockCause: "DOMAIN_WIKI_WRITE_HELD",
    unresolvedCaseCause: "DOMAIN_WIKI_WRITE_UNRESOLVED",
    stations: chapterApplyStations(cli, identity),
    plain: chapterApplyPlainLines,
    run: async (parsed, context) => {
      const refusal = chapterApplyOwnerRequired(identity, parsed, options);
      if (refusal !== null) return context.result(...refusal);
      const parsedInput = parseChapterApplyInput(parsed);
      if (!parsedInput.ok) {
        return context.result(preconditionUnmet(identity), {
          message: parsedInput.message,
          data: null,
          effects: noEffects,
        });
      }
      const profile = surfaceProfileFor(
        options.noteSurface,
        resolve(parsed["--wiki"]),
      );
      const rootOutcome = await withWikiRootAsync(
        parsed["--wiki"],
        async (wikiRoot): Promise<RevisionPrepareOutcome> => {
          switch (parsedInput.input.kind) {
            case "repair":
              return prepareChapterRepair(
                identity,
                wikiRoot,
                parsed["--record"],
                options,
              );
            case "draft":
              return prepareChapterApply(
                cli,
                identity,
                wikiRoot,
                parsed["--record"],
                parsedInput.input.draftPath,
                options,
              );
            case "revise":
              return prepareChapterRevision({
                cli,
                identity,
                wikiRoot,
                rawRecordId: parsed["--record"],
                rawDraftPath: parsedInput.input.draftPath,
                chapterKey: parsedInput.input.chapterKey,
                options,
              });
            default: {
              const unhandled: never = parsedInput.input;
              return unhandled;
            }
          }
        },
        profile,
      );
      if (!rootOutcome.ok) {
        return context.result(preconditionUnmet(identity), rootOutcome.refusal);
      }
      const split = splitPreparedOutcome(rootOutcome.value);
      if (!split.ready) {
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

      const { txOutcome, step } = await runApplyTransaction({
        identity,
        stateContext: context.state,
        prepared,
        options,
      });
      if (txOutcome.kind !== "ran") {
        const causeCode = wikiWriteCauseOf(txOutcome.kind);
        return context.result(
          { commandIdentity: identity, causeCode },
          {
            message: refusalLine({
              problem: `Chapter apply refused (${txOutcome.kind}).`,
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
        const refused = unchangedTransactionRefusal(step);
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
        unconfirmedCommit({ prepared, step })
      ) {
        return context.result(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_WIKI_WRITE_UNCONFIRMED",
          },
          {
            message: refusalLine({
              problem: "Chapter apply started and did not confirm.",
              repair: `${unconfirmedRepairOf({ prepared, step })}`,
            }),
            data: null,
            transaction: txOutcome.proof,
          },
        );
      }
      const reply = buildSuccessReply(prepared);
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

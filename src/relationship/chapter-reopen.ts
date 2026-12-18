import { resolve } from "node:path";
import { changing, commonCauses } from "agent-cli-kernel";
import type { StateCapability } from "agent-cli-kernel";
import { parseOperationId } from "../shared/item-store/reopen-requests/rules.ts";
import { surfaceProfileFor } from "../shared/surface-profile.ts";
import {
  unattendedModeOf,
  unattendedOption,
} from "../shared/unattended/rules.ts";
import { ownerRequiredAnswer } from "../shared/unattended/stations.ts";
import {
  noEffects,
  noInput,
  preconditionUnmet,
  stringOption,
  wikiOption,
  withWikiRootAsync,
} from "../shared/wiki-command.ts";
import type { WikiHelpGroup } from "../shared/wiki-command.ts";
import { wikiWriteCauseOf } from "./wiki-write-stations.ts";
import {
  prepareCloseReopen,
  prepareOpenReopen,
} from "./chapter-reopen/modes.ts";
import {
  type ChapterReopenCommandOptions,
  type ParsedReopenInput,
  type PrepareReopenOutcome,
  type ReopenActionPlan,
  type ReopenFailure,
  parseReopenInputs,
  readNowIso,
  reopenFailureAnswer,
  resolveStoreSelection,
} from "./chapter-reopen/prepare.ts";
import { prepareProposedReopen } from "./chapter-reopen/proposed.ts";
import {
  chapterReopenPlainLines,
  parseReopenCommandMode,
} from "./chapter-reopen/rules.ts";
import { chapterReopenStations } from "./chapter-reopen/stations.ts";
import { refusalLine } from "../shared/refusal-line.ts";

const recordOption = stringOption(
  "--record",
  "Record ID of one filed record in an enabled family.",
  true,
);

const referenceOption = stringOption(
  "--reference",
  "Chapter key (yyyy-mm) of the approved chapter to reopen.",
  true,
);

const becauseFileOption = stringOption(
  "--because-file",
  "Path to a UTF-8 file containing one plain line explaining why the chapter is being reopened.",
  false,
);

const fromEditOption = {
  name: "--from-edit",
  aliases: [],
  summary:
    "Preserve hand-edited lines from a broken-seal approved chapter as a proposed reopen and restore the sealed chapter.",
  required: false,
  repeatable: false,
  value: null,
} as const;

const dismissOption = {
  name: "--dismiss",
  aliases: [],
  summary:
    "Close an open or proposed reopen request without revising the chapter.",
  required: false,
  repeatable: false,
  value: null,
} as const;

const reopenWriteEffect = "reopen-request.write";

async function dispatchReopenAction(params: {
  readonly identity: string;
  readonly wikiRoot: string;
  readonly input: ParsedReopenInput;
  readonly options: ChapterReopenCommandOptions;
}): Promise<PrepareReopenOutcome> {
  const store = resolveStoreSelection(params.wikiRoot, params.options);
  if (!store.ok) return store;
  switch (params.input.mode.kind) {
    case "because-file":
      return prepareOpenReopen({
        wikiRoot: params.wikiRoot,
        input: params.input,
        reason: params.input.mode.reason,
        selection: store.selection,
        options: params.options,
      });
    case "dismiss":
      return prepareCloseReopen({
        input: params.input,
        selection: store.selection,
      });
    case "from-edit":
      return prepareProposedReopen({
        identity: params.identity,
        wikiRoot: params.wikiRoot,
        input: params.input,
        selection: store.selection,
        options: params.options,
      });
    default: {
      const unhandled: never = params.input.mode;
      return unhandled;
    }
  }
}

async function runReopenTransaction(params: {
  readonly identity: string;
  readonly wikiRoot: string;
  readonly stateContext: StateCapability<typeof reopenWriteEffect>;
  readonly input: ParsedReopenInput;
  readonly options: ChapterReopenCommandOptions;
}) {
  const { identity, wikiRoot, stateContext, input, options } = params;
  const preflight = await dispatchReopenAction({
    identity,
    wikiRoot,
    input,
    options,
  });
  if (!preflight.ok) {
    return { kind: "preflight-failed" as const, failure: preflight.failure };
  }
  const holder: {
    preRecordFailure: ReopenFailure | null;
    plan: ReopenActionPlan | null;
  } = { preRecordFailure: null, plan: null };
  const resources = [{ resource: "wiki", path: wikiRoot }];
  const txOutcome = await options.state.transaction(
    stateContext,
    {
      command: identity,
      scope: { resources },
      supersedeUnresolved: true,
    },
    async (transaction, published) => {
      const operationId = parseOperationId(published.operationId);
      if (operationId === null) {
        holder.preRecordFailure = {
          kind: "unavailable",
          message: refusalLine({
            problem: "The state add-on returned an invalid operation ID.",
            repair: "check the state folder and run chapter reopen again.",
          }),
          retryAfterMs: null,
        };
        return;
      }
      const prepared = await dispatchReopenAction({
        identity,
        wikiRoot,
        input,
        options,
      });
      if (!prepared.ok) {
        holder.preRecordFailure = prepared.failure;
        return;
      }
      const clock = readNowIso(options.calendar);
      if (!clock.ok) {
        holder.preRecordFailure = {
          kind: "precondition",
          message: clock.message,
        };
        return;
      }
      holder.plan = prepared.plan;
      await transaction.record(
        reopenWriteEffect,
        async () => {
          await prepared.plan.execute(operationId, clock.nowIso);
        },
        async () => prepared.plan.readBack(),
      );
    },
  );
  return {
    kind: "transacted" as const,
    txOutcome,
    preRecordFailure: holder.preRecordFailure,
    plan: holder.plan,
  };
}

type TransactedReopenOutcome = Extract<
  Awaited<ReturnType<typeof runReopenTransaction>>,
  { readonly kind: "transacted" }
>;

type RanReopenProof = Extract<
  TransactedReopenOutcome["txOutcome"],
  { readonly kind: "ran" }
>["proof"];

type ReopenOutcomeClassification =
  | {
      readonly kind: "no-effects";
      readonly causeCode:
        | "DOMAIN_INGESTION_ERASURE_PENDING"
        | "DOMAIN_INGESTION_STORE_BELOW_FLOOR"
        | "DOMAIN_PRECONDITION_UNMET"
        | "DOMAIN_WIKI_WRITE_HELD"
        | "DOMAIN_WIKI_WRITE_UNRESOLVED"
        | "DOMAIN_WIKI_WRITE_UNAVAILABLE"
        | "DOMAIN_WIKI_WRITE_REFUSED";
      readonly message: string;
      readonly data: ReturnType<typeof reopenFailureAnswer>["data"] | null;
    }
  | {
      readonly kind: "unconfirmed";
      readonly message: string;
      readonly transaction: RanReopenProof;
    }
  | {
      readonly kind: "completed";
      readonly message: string;
      readonly data: ReturnType<ReopenActionPlan["reply"]>["data"];
      readonly transaction: RanReopenProof;
    };

function transactionRefusalMessage(
  txOutcome: Exclude<
    TransactedReopenOutcome["txOutcome"],
    { readonly kind: "ran" }
  >,
): string {
  if (txOutcome.kind === "unavailable") {
    const reason = txOutcome.reason.trim();
    const detail = txOutcome.detail?.trim() ?? "";
    const label = reason.length > 0 ? reason : txOutcome.kind;
    const lead =
      detail.length > 0
        ? `Chapter reopen refused (${label}): ${detail}`
        : `Chapter reopen refused (${label})`;
    const repair = txOutcome.repairAction?.trim() ?? "";
    const repairText =
      repair.length > 0 ? repair : "run state report and retry.";
    const punctuated = lead.endsWith(".") ? lead : `${lead}.`;
    return refusalLine({ problem: `${punctuated}`, repair: `${repairText}` });
  }
  return refusalLine({
    problem: `Chapter reopen refused (${txOutcome.kind}).`,
    repair: "run state report and retry.",
  });
}

function classifyReopenOutcome(
  outcome: Awaited<ReturnType<typeof runReopenTransaction>>,
): ReopenOutcomeClassification {
  if (outcome.kind === "preflight-failed") {
    const answer = reopenFailureAnswer(outcome.failure);
    return {
      kind: "no-effects",
      causeCode: answer.causeCode,
      message: answer.message,
      data: answer.data,
    };
  }
  const { txOutcome, preRecordFailure, plan } = outcome;
  if (txOutcome.kind !== "ran") {
    const causeCode = wikiWriteCauseOf(txOutcome.kind);
    return {
      kind: "no-effects",
      causeCode,
      message: transactionRefusalMessage(txOutcome),
      data:
        causeCode === "DOMAIN_WIKI_WRITE_UNAVAILABLE"
          ? { retryAfterMs: null }
          : null,
    };
  }
  if (txOutcome.proof.transactionState === "unchanged") {
    if (preRecordFailure !== null) {
      const answer = reopenFailureAnswer(preRecordFailure);
      return {
        kind: "no-effects",
        causeCode: answer.causeCode,
        message: answer.message,
        data: answer.data,
      };
    }
    return {
      kind: "no-effects",
      causeCode: "DOMAIN_WIKI_WRITE_UNAVAILABLE",
      message: refusalLine({
        problem: "Chapter reopen stopped before recording an effect.",
        repair: "check the state folder and run chapter reopen again.",
      }),
      data: { retryAfterMs: null },
    };
  }
  if (
    txOutcome.proof.transactionState !== "completed" ||
    plan === null ||
    plan.failedAfterStart()
  ) {
    const storeRefusal = plan?.storeRefusal() ?? null;
    const refusalMessage = storeRefusal?.message.trim() ?? "";
    return {
      kind: "unconfirmed",
      message:
        refusalMessage.length > 0
          ? refusalMessage
          : refusalLine({
              problem: "Chapter reopen started and did not confirm.",
              repair:
                "run state report and run the same chapter reopen command again.",
            }),
      transaction: txOutcome.proof,
    };
  }
  const reply = plan.reply();
  return {
    kind: "completed",
    message: reply.message,
    data: reply.data,
    transaction: txOutcome.proof,
  };
}

export function chapterReopenFor<const Cli extends string>(
  cli: Cli,
  options: ChapterReopenCommandOptions,
) {
  const identity: `${Cli}.chapter.reopen` = `${cli}.chapter.reopen`;
  const state = options.state;

  return changing({
    identity,
    route: ["chapter", "reopen"],
    summary:
      "Open, propose from a hand edit, or dismiss a reopen request for one approved chapter.",
    group: "Relationships" satisfies WikiHelpGroup,
    input: {
      ...noInput,
      options: [
        wikiOption,
        recordOption,
        referenceOption,
        becauseFileOption,
        fromEditOption,
        dismissOption,
        unattendedOption,
      ],
      constraints: [
        {
          kind: "exclusive",
          members: ["--because-file", "--from-edit", "--dismiss"],
        },
      ],
    },
    capabilities: { diagnostics: true },
    effectClass: "external",
    effects: [reopenWriteEffect],
    ifNoResult: state.descriptor.ifNoResult,
    heldLockCause: "DOMAIN_WIKI_WRITE_HELD",
    unresolvedCaseCause: "DOMAIN_WIKI_WRITE_UNRESOLVED",
    stations: chapterReopenStations(cli, identity),
    plain: chapterReopenPlainLines,
    run: async (parsed, context) => {
      const modeOutcome = parseReopenCommandMode(parsed);
      if (!modeOutcome.ok) {
        return context.result(preconditionUnmet(identity), {
          message: modeOutcome.message,
          data: null,
          effects: noEffects,
        });
      }
      if (modeOutcome.mode.kind !== "from-edit") {
        const ownerRefusal = ownerRequiredAnswer({
          identity,
          route:
            modeOutcome.mode.kind === "because-file"
              ? "chapter reopen --because-file"
              : "chapter reopen --dismiss",
          mode: unattendedModeOf({
            option: parsed["--unattended"],
            environment: options.environment,
          }),
        });
        if (ownerRefusal !== null) {
          return context.result(...ownerRefusal);
        }
      }

      const validated = parseReopenInputs({
        rawRecordId: parsed["--record"],
        rawReference: parsed["--reference"],
        mode: modeOutcome.mode,
        options,
      });
      if (!validated.ok) {
        return context.result(preconditionUnmet(identity), {
          message: validated.message,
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
        async (wikiRoot) =>
          runReopenTransaction({
            identity,
            wikiRoot,
            stateContext: context.state,
            input: validated.input,
            options,
          }),
        profile,
      );

      if (!rootOutcome.ok) {
        return context.result(preconditionUnmet(identity), rootOutcome.refusal);
      }
      const classified = classifyReopenOutcome(rootOutcome.value);
      switch (classified.kind) {
        case "no-effects":
          return context.result(
            { commandIdentity: identity, causeCode: classified.causeCode },
            {
              message: classified.message,
              data: classified.data,
              effects: noEffects,
            },
          );
        case "unconfirmed":
          return context.result(
            {
              commandIdentity: identity,
              causeCode: "DOMAIN_WIKI_WRITE_UNCONFIRMED",
            },
            {
              message: classified.message,
              data: null,
              transaction: classified.transaction,
            },
          );
        case "completed":
          return context.result(
            {
              commandIdentity: identity,
              causeCode:
                "SUCCESS_COMPLETED" satisfies keyof typeof commonCauses,
            },
            {
              message: classified.message,
              data: classified.data,
              transaction: classified.transaction,
            },
          );
        default: {
          const unhandled: never = classified;
          return unhandled;
        }
      }
    },
  });
}

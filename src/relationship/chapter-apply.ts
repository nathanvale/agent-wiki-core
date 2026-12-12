import { resolve } from "node:path";
import { changing, commonCauses } from "agent-cli-kernel";
import type { StateCapability } from "agent-cli-kernel";
import type {
  SectionCommitOutcome,
  SurfaceFault,
} from "../note-surface/rules.ts";
import { surfaceProfileFor } from "../shared/surface-profile.ts";
import { unattendedOption } from "../shared/unattended/rules.ts";
import {
  noEffects,
  noInput,
  preconditionUnmet,
  stringOption,
  wikiOption,
  withWikiRoot,
} from "../shared/wiki-command.ts";
import type { ViewFinding } from "./chapter-apply/generated/rules.ts";
import { prepareChapterApply } from "./chapter-apply/prepare.ts";
import type {
  ChapterApplyCommandOptions,
  PrepareApplyOutcome,
} from "./chapter-apply/prepare.ts";
import { verifyChapterApplyReadBack } from "./chapter-apply/read-back.ts";
import type { ChapterApplyReadBackPlan } from "./chapter-apply/read-back.ts";
import { prepareChapterRepair } from "./chapter-apply/repair/prepare.ts";
import type { ChapterRepairSummary } from "./chapter-apply/repair/rules.ts";
import { chapterApplyPlainLines } from "./chapter-apply/plain/rules.ts";
import { unchangedFaultAnswer } from "./chapter-apply/settle.ts";
import { chapterApplyStations } from "./chapter-apply/stations.ts";
import { chapterApplyOwnerRequired } from "./chapter-apply/unattended.ts";
import { wikiWriteCauseOf } from "./wiki-write-stations.ts";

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

const repairOption = {
  name: "--repair",
  aliases: [],
  summary:
    "Restore approved chapters whose block is missing or no longer matches its seal.",
  required: false,
  repeatable: false,
  value: null,
} as const;

const writeEffect = "relationship-section.write";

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

type TransactionHolder = {
  preflightFault: SurfaceFault | null;
  publishOutcome: SectionCommitOutcome | null;
};

type ChapterApplyMode = "draft" | "repair";

function unconfirmedFallbackRepair(mode: ChapterApplyMode): string {
  switch (mode) {
    case "draft":
      return "Run state report and run chapter apply again with the same draft.";
    case "repair":
      return "Run state report and run chapter apply --repair again with the same wiki and record.";
    default: {
      const unhandled: never = mode;
      return unhandled;
    }
  }
}

function unconfirmedRepairOf(
  holder: TransactionHolder,
  mode: ChapterApplyMode,
): string {
  const rerunInstruction = unconfirmedFallbackRepair(mode);
  if (holder.publishOutcome?.kind === "unconfirmed") {
    return `${holder.publishOutcome.repair} ${rerunInstruction}`;
  }
  return rerunInstruction;
}

function unconfirmedCommit(
  prepared: ReadyApplyOutcome,
  outcome: SectionCommitOutcome | null,
): boolean {
  if (prepared.kind === "unchanged") {
    return false;
  }
  return outcome === null || outcome.kind === "unconfirmed";
}

type ReadyApplyOutcome = Extract<
  PrepareApplyOutcome,
  { readonly kind: "unchanged" | "unchanged-settle" | "ready" | "ready-repair" }
>;

function applyModeOf(prepared: ReadyApplyOutcome): ChapterApplyMode {
  switch (prepared.kind) {
    case "unchanged":
    case "unchanged-settle":
      return prepared.mode;
    case "ready":
      return "draft";
    case "ready-repair":
      return "repair";
    default: {
      const unhandled: never = prepared;
      return unhandled;
    }
  }
}

function readBackPlanOf(prepared: ReadyApplyOutcome): ChapterApplyReadBackPlan {
  switch (prepared.kind) {
    case "unchanged":
    case "unchanged-settle":
      return prepared.mode === "repair"
        ? { kind: "unchanged-repair" }
        : {
            kind: "unchanged-draft",
            preservedHandEditedKeys: prepared.preservedHandEditedKeys,
          };
    case "ready":
      return {
        kind: "draft",
        editPlan: prepared.editPlan,
        preservedHandEditedKeys: prepared.preservedHandEditedKeys,
      };
    case "ready-repair":
      return { kind: "repair", repairPlan: prepared.repairPlan };
    default: {
      const unhandled: never = prepared;
      return unhandled;
    }
  }
}

function buildSuccessReply(prepared: ReadyApplyOutcome): {
  readonly message: string;
  readonly data: ChapterApplyData;
} {
  if (prepared.kind === "unchanged" || prepared.kind === "unchanged-settle") {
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
  }
  if (prepared.kind === "ready-repair") {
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

async function runApplyTransaction(
  identity: string,
  stateContext: StateCapability<typeof writeEffect>,
  prepared: ReadyApplyOutcome,
  options: ChapterApplyCommandOptions,
) {
  const holder: TransactionHolder = {
    preflightFault: null,
    publishOutcome: null,
  };
  const willPublish = prepared.kind !== "unchanged";
  const resources = [{ resource: "wiki", path: prepared.wikiRoot }];
  const txOutcome = await options.state.transaction(
    stateContext,
    {
      command: identity,
      scope: { resources },
      supersedeUnresolved: true,
    },
    async (transaction, published) => {
      if (prepared.kind !== "unchanged") {
        const preflight = await prepared.publication.preflight();
        if (preflight.kind === "refused") {
          holder.preflightFault = preflight.fault;
          return;
        }
      }
      await transaction.record(
        writeEffect,
        async () => {
          if (prepared.kind !== "unchanged") {
            holder.publishOutcome = await prepared.publication.commit({
              operationId: published.operationId,
              writtenAt: prepared.now.toISOString(),
            });
          }
        },
        async () => {
          if (
            willPublish &&
            (holder.publishOutcome === null ||
              (holder.publishOutcome.kind !== "written" &&
                holder.publishOutcome.kind !== "unchanged"))
          ) {
            return false;
          }
          return verifyChapterApplyReadBack(
            prepared.access,
            prepared.recordId,
            readBackPlanOf(prepared),
            {
              family: prepared.family,
              archetypeFields: prepared.archetypeFields,
            },
            options,
          );
        },
      );
    },
  );
  return { txOutcome, holder };
}

type PreparedRefusal = Exclude<PrepareApplyOutcome, ReadyApplyOutcome>;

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

function splitPreparedOutcome(prepared: PrepareApplyOutcome):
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
    input: {
      ...noInput,
      options: [
        wikiOption,
        recordOption,
        draftOption,
        repairOption,
        unattendedOption,
      ],
      constraints: [{ kind: "exclusive", members: ["--draft", "--repair"] }],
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
      const draftPath = parsed["--draft"];
      const isRepair = parsed["--repair"] === true;
      if (!isRepair && draftPath === undefined) {
        return context.result(preconditionUnmet(identity), {
          message:
            "Chapter apply needs either --draft <path> or --repair. Repair: pass --draft <path> to audit and write a section, or --repair to restore approved chapters.",
          data: null,
          effects: noEffects,
        });
      }
      const profile = surfaceProfileFor(
        options.noteSurface,
        resolve(parsed["--wiki"]),
      );
      const rootOutcome = await withWikiRoot(
        parsed["--wiki"],
        async (wikiRoot) =>
          isRepair
            ? prepareChapterRepair(
                identity,
                wikiRoot,
                parsed["--record"],
                options,
              )
            : prepareChapterApply(
                cli,
                identity,
                wikiRoot,
                parsed["--record"],
                draftPath ?? "",
                options,
              ),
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

      const { txOutcome, holder } = await runApplyTransaction(
        identity,
        context.state,
        prepared,
        options,
      );
      if (txOutcome.kind !== "ran") {
        const causeCode = wikiWriteCauseOf(txOutcome.kind);
        return context.result(
          { commandIdentity: identity, causeCode },
          {
            message: `Chapter apply refused (${txOutcome.kind}). Repair: run state report and retry.`,
            data:
              causeCode === "DOMAIN_WIKI_WRITE_UNAVAILABLE"
                ? { retryAfterMs: null }
                : null,
            effects: noEffects,
          },
        );
      }
      if (txOutcome.proof.transactionState === "unchanged") {
        const fault =
          holder.publishOutcome?.kind === "refused"
            ? holder.publishOutcome.fault
            : holder.preflightFault;
        const refused = unchangedFaultAnswer(fault);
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
        unconfirmedCommit(prepared, holder.publishOutcome)
      ) {
        return context.result(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_WIKI_WRITE_UNCONFIRMED",
          },
          {
            message: `Chapter apply started and did not confirm. Repair: ${unconfirmedRepairOf(holder, applyModeOf(prepared))}`,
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

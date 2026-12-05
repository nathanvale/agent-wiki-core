import { resolve } from "node:path";
import { changing, commonCauses, station } from "agent-cli-kernel";
import type { StateCapability } from "agent-cli-kernel";
import type { PublishOutcome, SurfaceFault } from "../note-surface/rules.ts";
import { surfaceRefusalMessage } from "../shared/note-surface.ts";
import { stateReportIdentity } from "../shared/state-folders.ts";
import { surfaceProfileFor } from "../shared/surface-profile.ts";
import {
  noInput,
  preconditionUnmet,
  stringOption,
  wikiOption,
  withWikiRoot,
} from "../shared/wiki-command.ts";
import { relationshipCauses } from "./causes.ts";
import { prepareChapterApply } from "./chapter-apply/prepare.ts";
import type { ChapterApplyCommandOptions } from "./chapter-apply/prepare.ts";
import { verifyChapterApplyReadBack } from "./chapter-apply/read-back.ts";
import { chapterApplyPlainLines } from "./chapter-apply/rules.ts";

const causes = { ...commonCauses, ...relationshipCauses } as const;

const stationWords = {
  retryDelayPolicy: { kind: "none" },
  reachability: "required",
  unreachableRationale: null,
} as const;

const nothingChanged = {
  completed: [],
  remaining: [],
  uncertain: [],
  inventoryComplete: true,
} as const;

const recordOption = stringOption(
  "--record",
  "Record ID of one filed record in an enabled family.",
  true,
);

const draftOption = stringOption(
  "--draft",
  "Path to a draft relationship section file in plain form to audit and write.",
  true,
);

const writeEffect = "relationship-section.write";

type ChapterApplyData = {
  readonly status: "written" | "unchanged";
  readonly record: string;
  readonly headingsWritten: readonly string[];
  readonly chapterKey: string | null;
  readonly location: string;
};

type TransactionHolder = {
  preflightFault: SurfaceFault | null;
  publishOutcome: PublishOutcome | null;
};

function nonRanCauseCode(
  kind: string,
):
  | "DOMAIN_WIKI_WRITE_HELD"
  | "DOMAIN_WIKI_WRITE_UNRESOLVED"
  | "DOMAIN_WIKI_WRITE_UNAVAILABLE" {
  if (kind === "held-lock" || kind === "busy") return "DOMAIN_WIKI_WRITE_HELD";
  if (kind === "unresolved-case") return "DOMAIN_WIKI_WRITE_UNRESOLVED";
  return "DOMAIN_WIKI_WRITE_UNAVAILABLE";
}

function chapterApplyStations<const Cli extends string>(
  cli: Cli,
  identity: `${Cli}.chapter.apply`,
) {
  const handoff = (reason: string) =>
    ({
      handoff: {
        owner: "human",
        reason,
        inspect: [
          {
            kind: "command",
            command: stateReportIdentity(cli),
            args: [],
          },
        ],
      },
    }) as const;
  return [
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "SUCCESS_COMPLETED" satisfies keyof typeof commonCauses,
      trigger: "The draft was written or had already landed unchanged.",
      repairAction: null,
      guidance: { next: { kind: "done" } },
      independentObservable: `${identity}:written`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode:
        "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
      trigger:
        "The wiki, record ID, draft file or item store cannot be used as given.",
      repairAction:
        "Read the message, correct what it names, and run chapter apply again.",
      guidance: {
        next: {
          kind: "instruction",
          text: "Correct what the message names, then run chapter apply again.",
        },
      },
      independentObservable: `${identity}:precondition`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_WIKI_WRITE_REFUSED",
      trigger:
        "The seal check, draft audit, surface prepare or preflight refused the write.",
      repairAction:
        "Fix every finding or fault named in the refusal and run chapter apply again.",
      guidance: {
        next: {
          kind: "instruction",
          text: "Fix every finding or fault named in the refusal, then run chapter apply again.",
        },
      },
      independentObservable: `${identity}:refused`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_WIKI_WRITE_UNAVAILABLE",
      trigger: "The note surface, item store or state folder is unavailable.",
      repairAction:
        "Wait if a retry wait was given, inspect the state report, and run chapter apply again.",
      guidance: handoff("The note surface or state folder is unavailable."),
      independentObservable: `${identity}:unavailable`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_WIKI_WRITE_HELD",
      trigger: "Another write to this wiki is running.",
      repairAction:
        "Wait for the running write to finish, or run state report to inspect it.",
      guidance: handoff("Another write to this wiki is running."),
      independentObservable: `${identity}:held`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_WIKI_WRITE_UNRESOLVED",
      trigger:
        "An earlier write to this wiki did not finish and could not be closed.",
      repairAction:
        "Run state report to inspect the unfinished write before retrying.",
      guidance: handoff("An earlier write to this wiki did not finish."),
      independentObservable: `${identity}:unresolved`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_WIKI_WRITE_UNCONFIRMED",
      trigger: "The write started and its read-back did not confirm.",
      repairAction:
        "Run state report to inspect the unfinished write, then run chapter apply again with the same draft.",
      guidance: handoff("The write started and is not confirmed."),
      independentObservable: `${identity}:unconfirmed`,
    }),
  ] as const;
}

function unconfirmedRepairOf(holder: TransactionHolder): string {
  return holder.publishOutcome?.kind === "unconfirmed"
    ? holder.publishOutcome.repair
    : "Run state report and run chapter apply again with the same draft.";
}

type UnchangedFaultReply =
  | {
      readonly causeCode: "DOMAIN_WIKI_WRITE_UNAVAILABLE";
      readonly message: string;
      readonly data: { readonly retryAfterMs: number | null };
    }
  | {
      readonly causeCode: "DOMAIN_WIKI_WRITE_REFUSED";
      readonly message: string;
      readonly data: { readonly fault: SurfaceFault };
    };

function unchangedFaultResult(fault: SurfaceFault | null): UnchangedFaultReply {
  if (fault === null) {
    return {
      causeCode: "DOMAIN_WIKI_WRITE_UNAVAILABLE",
      message:
        "Chapter apply stopped before recording an effect. Repair: check the state folder and run chapter apply again.",
      data: { retryAfterMs: null },
    };
  }
  if (fault.kind === "unavailable") {
    return {
      causeCode: "DOMAIN_WIKI_WRITE_UNAVAILABLE",
      message: surfaceRefusalMessage(fault),
      data: { retryAfterMs: fault.retryAfterMs ?? null },
    };
  }
  return {
    causeCode: "DOMAIN_WIKI_WRITE_REFUSED",
    message: surfaceRefusalMessage(fault),
    data: { fault },
  };
}

function buildSuccessReply(
  prepared: Extract<
    Awaited<ReturnType<typeof prepareChapterApply>>,
    { readonly kind: "unchanged" | "ready" }
  >,
): { readonly message: string; readonly data: ChapterApplyData } {
  if (prepared.kind === "unchanged") {
    return {
      message: `Chapter apply for ${prepared.recordId}: unchanged (${prepared.location}).`,
      data: {
        status: "unchanged",
        record: prepared.recordId,
        headingsWritten: [],
        chapterKey: null,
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
    },
  };
}

async function runApplyTransaction(
  identity: string,
  stateContext: StateCapability<typeof writeEffect>,
  prepared: Extract<
    Awaited<ReturnType<typeof prepareChapterApply>>,
    { readonly kind: "unchanged" | "ready" }
  >,
  options: ChapterApplyCommandOptions,
) {
  const holder: TransactionHolder = {
    preflightFault: null,
    publishOutcome: null,
  };
  const txOutcome = await options.state.transaction(
    stateContext,
    {
      command: identity,
      scope: {
        resources: [
          { resource: "wiki", path: prepared.wikiRoot },
          { resource: "item-store", path: prepared.storePath },
        ],
      },
      supersedeUnresolved: true,
    },
    async (transaction, published) => {
      if (prepared.kind === "ready") {
        const preflight = await prepared.publication.preflight();
        if (preflight.kind === "refused") {
          holder.preflightFault = preflight.fault;
          return;
        }
      }
      await transaction.record(
        writeEffect,
        async () => {
          if (prepared.kind === "ready") {
            holder.publishOutcome = await prepared.publication.commit({
              operationId: published.operationId,
              writtenAt: prepared.now.toISOString(),
            });
          }
        },
        async () => {
          if (
            prepared.kind === "ready" &&
            (holder.publishOutcome === null ||
              holder.publishOutcome.kind === "unconfirmed")
          ) {
            return false;
          }
          return verifyChapterApplyReadBack(
            prepared.access,
            prepared.wikiRoot,
            prepared.recordId,
            prepared.kind === "ready" ? prepared.editPlan : null,
            options,
          );
        },
      );
    },
  );
  return { txOutcome, holder };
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
    input: { ...noInput, options: [wikiOption, recordOption, draftOption] },
    capabilities: { diagnostics: true },
    effectClass: "external",
    effects: [writeEffect],
    ifNoResult: state.descriptor.ifNoResult,
    heldLockCause: "DOMAIN_WIKI_WRITE_HELD",
    unresolvedCaseCause: "DOMAIN_WIKI_WRITE_UNRESOLVED",
    stations: chapterApplyStations(cli, identity),
    plain: chapterApplyPlainLines,
    run: async (parsed, context) => {
      const profile = surfaceProfileFor(
        options.noteSurface,
        resolve(parsed["--wiki"]),
      );
      const rootOutcome = await withWikiRoot(
        parsed["--wiki"],
        async (wikiRoot) =>
          prepareChapterApply(
            cli,
            identity,
            wikiRoot,
            parsed["--record"],
            parsed["--draft"],
            options,
          ),
        profile,
      );
      if (!rootOutcome.ok) {
        return context.result(preconditionUnmet(identity), rootOutcome.refusal);
      }
      const prepared = rootOutcome.value;
      if (prepared.kind === "precondition") {
        return context.result(preconditionUnmet(identity), {
          message: prepared.message,
          data: null,
          effects: nothingChanged,
        });
      }
      if (prepared.kind === "unavailable") {
        return context.result(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_WIKI_WRITE_UNAVAILABLE",
          },
          {
            message: prepared.message,
            data: { retryAfterMs: prepared.retryAfterMs },
            effects: nothingChanged,
          },
        );
      }
      if (prepared.kind === "refused") {
        return context.result(
          { commandIdentity: identity, causeCode: "DOMAIN_WIKI_WRITE_REFUSED" },
          {
            message: prepared.message,
            data: prepared.data,
            effects: nothingChanged,
          },
        );
      }

      const { txOutcome, holder } = await runApplyTransaction(
        identity,
        context.state,
        prepared,
        options,
      );
      if (txOutcome.kind !== "ran") {
        const causeCode = nonRanCauseCode(txOutcome.kind);
        return context.result(
          { commandIdentity: identity, causeCode },
          {
            message: `Chapter apply refused (${txOutcome.kind}). Repair: run state report and retry.`,
            data:
              causeCode === "DOMAIN_WIKI_WRITE_UNAVAILABLE"
                ? { retryAfterMs: null }
                : null,
            effects: nothingChanged,
          },
        );
      }
      if (txOutcome.proof.transactionState === "unchanged") {
        const refused = unchangedFaultResult(holder.preflightFault);
        return context.result(
          { commandIdentity: identity, causeCode: refused.causeCode },
          {
            message: refused.message,
            data: refused.data,
            effects: nothingChanged,
          },
        );
      }
      if (
        txOutcome.proof.transactionState !== "completed" ||
        (prepared.kind === "ready" &&
          (holder.publishOutcome === null ||
            holder.publishOutcome.kind === "unconfirmed"))
      ) {
        return context.result(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_WIKI_WRITE_UNCONFIRMED",
          },
          {
            message: `Chapter apply started and did not confirm. Repair: ${unconfirmedRepairOf(holder)}`,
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

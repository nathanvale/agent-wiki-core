import { resolve } from "node:path";
import { changing, commonCauses, station } from "agent-cli-kernel";
import type { NoteSurfaceFactory } from "../note-surface/rules.ts";
import {
  readPushReceipt,
  writeBatchToItemStore,
} from "../shared/item-store/push.ts";
import type { PushWriteOutcome } from "../shared/item-store/push.ts";
import { stateReportIdentity } from "../shared/state-folders.ts";
import {
  noInput,
  preconditionUnmet,
  stringOption,
  wikiOption,
  withWikiRoot,
} from "../shared/wiki-command.ts";
import { batchContract } from "./batch/rules.ts";
import { ingestionCauses } from "./causes.ts";
import type { IngestionOption } from "./option.ts";
import {
  batchRefusedMessage,
  ensureRefusalLine,
  pushPlainLines,
  pushStateRefusalMessage,
  pushStoppedRefusalMessage,
  pushSuccessMessage,
  pushUnconfirmedRefusalMessage,
} from "./plain.ts";
import { preparePush } from "./prepare.ts";

const causes = { ...commonCauses, ...ingestionCauses } as const;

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

const batchOption = stringOption(
  "--batch",
  "Path to one version 1 ingestion batch file, at most 4 MiB of UTF-8 JSON.",
  true,
);

const writeEffect = "item-store.write";

type IngestionBatchPushOptions = {
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly ingestion: IngestionOption;
  readonly noteSurface: NoteSurfaceFactory;
};

export function ingestionBatchPushFor<const Cli extends string>(
  cli: Cli,
  options: IngestionBatchPushOptions,
) {
  const identity: `${Cli}.ingestion-batch.push` = `${cli}.ingestion-batch.push`;
  const reportStep = {
    kind: "command",
    command: stateReportIdentity(cli),
    args: [],
  } as const;
  const state = options.ingestion.state;
  const handoff = (reason: string) =>
    ({ handoff: { owner: "human", reason, inspect: [reportStep] } }) as const;

  return changing({
    identity,
    route: ["ingestion-batch", "push"],
    summary:
      "Check one version 1 ingestion batch and store its items in the wiki's item store.",
    input: { ...noInput, options: [wikiOption, batchOption] },
    capabilities: { diagnostics: true },
    effectClass: "external",
    effects: [writeEffect],
    ifNoResult: state.descriptor.ifNoResult,
    heldLockCause: "DOMAIN_INGESTION_HELD",
    unresolvedCaseCause: "DOMAIN_INGESTION_UNRESOLVED",
    stations: [
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "SUCCESS_COMPLETED" satisfies keyof typeof commonCauses,
        trigger: "The batch was checked and its push receipt was read back.",
        repairAction: null,
        guidance: { next: { kind: "done" } },
        independentObservable: `${identity}:stored`,
      }),
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode:
          "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
        trigger:
          "The wiki, the batch file, the store identity file or the item store cannot be used as given.",
        repairAction:
          "Read the message, correct the file or folder it names, and run the command again.",
        guidance: {
          next: {
            kind: "instruction",
            text: "Correct what the message names, then run the command again.",
          },
        },
        independentObservable: `${identity}:precondition`,
      }),
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "DOMAIN_INGESTION_BATCH_REFUSED",
        trigger:
          "The batch broke the version 1 contract, or names a record ID that is not exactly one filed record of an enabled family.",
        repairAction:
          "Fix every finding in the data, by position and kind, and run the command again.",
        guidance: {
          next: {
            kind: "instruction",
            text: "Fix every finding in the data, then run the command again.",
          },
        },
        independentObservable: `${identity}:batch-refused`,
      }),
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "DOMAIN_INGESTION_HELD",
        trigger: "Another push to this item store is running.",
        repairAction:
          "Wait for the running push to finish, or run the state report to inspect it.",
        guidance: handoff("Another push to this item store is running."),
        independentObservable: `${identity}:held`,
      }),
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "DOMAIN_INGESTION_UNRESOLVED",
        trigger:
          "An earlier push to this item store never finished and could not be healed.",
        repairAction:
          "Run the state report to inspect the earlier unfinished push that could not be healed.",
        guidance: handoff("An earlier push to this item store never finished."),
        independentObservable: `${identity}:unresolved`,
      }),
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "DOMAIN_INGESTION_UNAVAILABLE",
        trigger: "The state folder cannot take a change.",
        repairAction:
          "Read the message and repair the tool's state folder before retrying.",
        guidance: handoff("The state folder cannot take a change."),
        independentObservable: `${identity}:unavailable`,
      }),
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "DOMAIN_INGESTION_UNCONFIRMED",
        trigger: "The push started and its receipt could not be read back.",
        repairAction:
          "Run the state report to see the unfinished push, then push the same batch again: an identical re-send is harmless and heals the earlier push.",
        guidance: handoff("The push started and is not confirmed."),
        independentObservable: `${identity}:unconfirmed`,
      }),
    ],
    plain: pushPlainLines,
    run: async (parsed, context) => {
      const surface = options.noteSurface({
        wikiRoot: resolve(parsed["--wiki"]),
        families: options.ingestion.families,
      });
      const prepared = await withWikiRoot(
        parsed["--wiki"],
        async (wikiRoot) =>
          preparePush({
            cli,
            wikiRoot,
            batchPath: parsed["--batch"],
            ingestion: options.ingestion,
            environment: options.environment,
            surface,
          }),
        surface.profile,
      );
      if (!prepared.ok) {
        context.diagnostics.record(
          "ingestion.batch.refused",
          { reason: "wiki-root" },
          "info",
        );
        return context.result(preconditionUnmet(identity), {
          ...prepared.refusal,
          message: ensureRefusalLine(
            prepared.refusal.message,
            "pass --wiki a folder that holds a wiki/ folder and run the command again.",
          ),
        });
      }
      const push = prepared.value;
      if (push.kind === "refused") {
        if (push.stateFolderUnresolved !== true) {
          context.diagnostics.record(
            "ingestion.batch.refused",
            { reason: "precondition" },
            "info",
          );
        }
        return context.result(preconditionUnmet(identity), {
          message: ensureRefusalLine(
            push.message,
            "correct the file or folder named above and run the command again.",
          ),
          data: null,
          effects: nothingChanged,
        });
      }
      if (push.kind === "batch-refused") {
        const findings = push.findings.map((finding) => ({ ...finding }));
        context.diagnostics.record(
          "ingestion.batch.refused",
          {
            reason: "findings",
            findingCount: findings.length,
            kinds: [...new Set(findings.map((finding) => finding.kind))],
          },
          "info",
        );
        return context.result(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_INGESTION_BATCH_REFUSED",
          },
          {
            message: batchRefusedMessage(findings),
            data: { findings, accepts: batchContract },
            effects: nothingChanged,
          },
        );
      }
      const written: { result: PushWriteOutcome | null; confirmed: boolean } = {
        result: null,
        confirmed: false,
      };
      const outcome = await state.transaction(
        context.state,
        {
          command: identity,
          scope: {
            resources: [{ resource: "item-store", path: push.selection.path }],
          },
          supersedeUnresolved: true,
        },
        async (transaction, published) => {
          await transaction.record(
            writeEffect,
            () => {
              written.result = writeBatchToItemStore(
                push.selection,
                push.batch,
                published.operationId,
                new Date().toISOString(),
              );
              return Promise.resolve();
            },
            () => {
              const read = readPushReceipt(
                push.selection,
                published.operationId,
              );
              written.confirmed = read.kind === "ok" && read.value !== null;
              return Promise.resolve(written.confirmed);
            },
          );
        },
      );
      if (outcome.kind !== "ran") {
        const causeCode =
          outcome.kind === "held-lock" || outcome.kind === "busy"
            ? "DOMAIN_INGESTION_HELD"
            : outcome.kind === "unresolved-case"
              ? "DOMAIN_INGESTION_UNRESOLVED"
              : "DOMAIN_INGESTION_UNAVAILABLE";
        context.diagnostics.record(
          "ingestion.batch.refused",
          { reason: outcome.kind },
          "info",
        );
        return context.result(
          { commandIdentity: identity, causeCode },
          {
            message: pushStateRefusalMessage(causeCode),
            data: null,
            effects: nothingChanged,
          },
        );
      }
      if (outcome.proof.transactionState === "unchanged") {
        context.diagnostics.record(
          "ingestion.batch.refused",
          { reason: "unchanged" },
          "info",
        );
        return context.result(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_INGESTION_UNAVAILABLE",
          },
          {
            message: pushStoppedRefusalMessage(),
            data: null,
            effects: nothingChanged,
          },
        );
      }
      const writeResult = written.result;
      if (
        outcome.proof.transactionState !== "completed" ||
        !written.confirmed ||
        writeResult === null
      ) {
        context.diagnostics.record(
          "ingestion.batch.refused",
          { reason: "unconfirmed" },
          "info",
        );
        return context.result(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_INGESTION_UNCONFIRMED",
          },
          {
            message: pushUnconfirmedRefusalMessage(),
            data: null,
            transaction: outcome.proof,
          },
        );
      }
      return context.result(
        {
          commandIdentity: identity,
          causeCode: "SUCCESS_COMPLETED" satisfies keyof typeof commonCauses,
        },
        {
          message: pushSuccessMessage(
            writeResult.reply,
            writeResult.coverageAdded,
          ),
          data: writeResult.reply,
          transaction: outcome.proof,
        },
      );
    },
  });
}

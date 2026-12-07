import { resolve } from "node:path";
import { changing, commonCauses } from "agent-cli-kernel";
import type { StateCapability } from "agent-cli-kernel";
import type { NoteSurfaceFactory } from "../note-surface/rules.ts";
import type { WikiCalendar } from "../shared/calendar/rules.ts";
import { openItemStoreForPush } from "../shared/item-store/database.ts";
import type { StoreRefusalReason } from "../shared/item-store/database.ts";
import {
  checkBatchRetractionsInOpenStore,
  readPushReceipt,
  writeBatchToOpenItemStore,
} from "../shared/item-store/push.ts";
import type { PushWriteOutcome } from "../shared/item-store/push.ts";
import {
  noEffects,
  noInput,
  preconditionUnmet,
  wikiOption,
  withWikiRoot,
} from "../shared/wiki-command.ts";
import { batchContract } from "./batch/rules.ts";
import type { BatchFinding } from "./batch/rules.ts";
import type { ingestionCauses } from "./causes.ts";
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
import { batchOption, preparePush } from "./prepare.ts";
import type { PreparedBatchPush } from "./prepare.ts";
import { pushStationsFor } from "./push-stations.ts";

const writeEffect = "item-store.write";

type StoreWriteRefusal =
  | {
      readonly kind: "store";
      readonly reason: StoreRefusalReason;
      readonly message: string;
    }
  | {
      readonly kind: "batch-refused";
      readonly findings: readonly BatchFinding[];
    };

function storeRefusalCauseCode(
  reason: StoreRefusalReason,
): "DOMAIN_INGESTION_HELD" | "DOMAIN_PRECONDITION_UNMET" {
  switch (reason) {
    case "busy":
      return "DOMAIN_INGESTION_HELD" satisfies keyof typeof ingestionCauses;
    case "not-writable":
    case "newer-format":
    case "identity":
    case "corrupt":
    case "store-error":
      return "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses;
    default: {
      const unhandled: never = reason;
      return unhandled;
    }
  }
}

type PushTransactionState = {
  result: PushWriteOutcome | null;
  refusal: StoreWriteRefusal | null;
  confirmed: boolean;
};

function nonRanPushCauseCode(
  kind: string,
):
  | "DOMAIN_INGESTION_HELD"
  | "DOMAIN_INGESTION_UNRESOLVED"
  | "DOMAIN_INGESTION_UNAVAILABLE" {
  if (kind === "held-lock" || kind === "busy") {
    return "DOMAIN_INGESTION_HELD" satisfies keyof typeof ingestionCauses;
  }
  if (kind === "unresolved-case") {
    return "DOMAIN_INGESTION_UNRESOLVED" satisfies keyof typeof ingestionCauses;
  }
  return "DOMAIN_INGESTION_UNAVAILABLE" satisfies keyof typeof ingestionCauses;
}

async function runPushTransaction(
  state: IngestionOption["state"],
  stateContext: StateCapability<typeof writeEffect>,
  identity: string,
  ready: PreparedBatchPush,
) {
  const written: PushTransactionState = {
    result: null,
    refusal: null,
    confirmed: false,
  };
  const outcome = await state.transaction(
    stateContext,
    {
      command: identity,
      scope: {
        resources: [
          { resource: "item-store", path: ready.selection.path },
          { resource: "item-store", key: ready.selection.storeId },
        ],
      },
      supersedeUnresolved: true,
    },
    async (transaction, published) => {
      const opened = openItemStoreForPush(ready.selection);
      if (opened.kind === "refused") {
        written.refusal = {
          kind: "store",
          reason: opened.reason,
          message: opened.message,
        };
        return;
      }
      try {
        const checked = checkBatchRetractionsInOpenStore(
          opened.store,
          ready.batch,
        );
        if (checked.kind !== "ok") {
          written.refusal =
            checked.kind === "batch-refused"
              ? { kind: "batch-refused", findings: checked.findings }
              : {
                  kind: "store",
                  reason: checked.reason,
                  message: checked.message,
                };
          return;
        }
        await transaction.record(
          writeEffect,
          () => {
            const writeOutcome = writeBatchToOpenItemStore(
              opened.store,
              ready.batch,
              published.operationId,
              ready.arrivedAt,
              {
                waitingRecords: ready.waitingRecords,
                nowFiled: ready.nowFiled,
              },
            );
            switch (writeOutcome.kind) {
              case "ok":
                written.result = writeOutcome.value;
                break;
              case "batch-refused":
                written.refusal = {
                  kind: "batch-refused",
                  findings: writeOutcome.findings,
                };
                break;
              case "refused":
                written.refusal = {
                  kind: "store",
                  reason: writeOutcome.reason,
                  message: writeOutcome.message,
                };
                break;
              default: {
                const unhandled: never = writeOutcome;
                void unhandled;
              }
            }
            return Promise.resolve();
          },
          () => {
            if (written.refusal !== null) {
              written.confirmed = false;
              return Promise.resolve(false);
            }
            const read = readPushReceipt(
              ready.selection,
              published.operationId,
            );
            written.confirmed = read.kind === "ok" && read.value !== null;
            return Promise.resolve(written.confirmed);
          },
        );
      } finally {
        opened.store.close();
      }
    },
  );
  return { outcome, written };
}

type UnchangedPushReply = {
  readonly causeCode:
    | "DOMAIN_INGESTION_BATCH_REFUSED"
    | "DOMAIN_INGESTION_HELD"
    | "DOMAIN_PRECONDITION_UNMET"
    | "DOMAIN_INGESTION_UNAVAILABLE";
  readonly diagnosticReason: string;
  readonly message: string;
  readonly data: {
    readonly findings: readonly BatchFinding[];
    readonly accepts: typeof batchContract;
  } | null;
};

function unchangedPushReply(
  refusal: StoreWriteRefusal | null,
): UnchangedPushReply {
  if (refusal === null) {
    return {
      causeCode:
        "DOMAIN_INGESTION_UNAVAILABLE" satisfies keyof typeof ingestionCauses,
      diagnosticReason: "unchanged",
      message: pushStoppedRefusalMessage(),
      data: null,
    };
  }
  switch (refusal.kind) {
    case "batch-refused": {
      const findings = refusal.findings.map((finding) => ({ ...finding }));
      return {
        causeCode: "DOMAIN_INGESTION_BATCH_REFUSED",
        diagnosticReason: "findings",
        message: batchRefusedMessage(findings),
        data: { findings, accepts: batchContract },
      };
    }
    case "store":
      return {
        causeCode: storeRefusalCauseCode(refusal.reason),
        diagnosticReason: refusal.reason,
        message: ensureRefusalLine(
          refusal.message,
          "correct the item store problem named above and run the command again.",
        ),
        data: null,
      };
    default: {
      const unhandled: never = refusal;
      return unhandled;
    }
  }
}

function unconfirmedPushReply(refusal: StoreWriteRefusal | null): {
  readonly diagnosticReason: string;
  readonly message: string;
} {
  if (refusal !== null && refusal.kind === "store") {
    return {
      diagnosticReason: refusal.reason,
      message: ensureRefusalLine(
        refusal.message,
        "correct the item store problem named above and run the command again.",
      ),
    };
  }
  return {
    diagnosticReason: "unconfirmed",
    message: pushUnconfirmedRefusalMessage(),
  };
}

type IngestionBatchPushOptions = {
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly ingestion: IngestionOption;
  readonly calendar: WikiCalendar;
  readonly noteSurface: NoteSurfaceFactory;
};

export function ingestionBatchPushFor<const Cli extends string>(
  cli: Cli,
  options: IngestionBatchPushOptions,
) {
  const identity: `${Cli}.ingestion-batch.push` = `${cli}.ingestion-batch.push`;
  const state = options.ingestion.state;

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
    stations: pushStationsFor(cli, identity),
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
            calendar: options.calendar,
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
            { reason: push.reason ?? "precondition" },
            "info",
          );
        }
        const causeCode =
          push.reason === undefined
            ? ("DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses)
            : storeRefusalCauseCode(push.reason);
        return context.result(
          { commandIdentity: identity, causeCode },
          {
            message: ensureRefusalLine(
              push.message,
              "correct the file or folder named above and run the command again.",
            ),
            data: null,
            effects: noEffects,
          },
        );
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
            effects: noEffects,
          },
        );
      }
      const { outcome, written } = await runPushTransaction(
        state,
        context.state,
        identity,
        push,
      );
      if (outcome.kind !== "ran") {
        const causeCode = nonRanPushCauseCode(outcome.kind);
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
            effects: noEffects,
          },
        );
      }
      if (outcome.proof.transactionState === "unchanged") {
        const reply = unchangedPushReply(written.refusal);
        context.diagnostics.record(
          "ingestion.batch.refused",
          { reason: reply.diagnosticReason },
          "info",
        );
        return context.result(
          { commandIdentity: identity, causeCode: reply.causeCode },
          {
            message: reply.message,
            data: reply.data,
            effects: noEffects,
          },
        );
      }
      const writeResult = written.result;
      if (
        outcome.proof.transactionState !== "completed" ||
        !written.confirmed ||
        writeResult === null
      ) {
        const reply = unconfirmedPushReply(written.refusal);
        context.diagnostics.record(
          "ingestion.batch.refused",
          { reason: reply.diagnosticReason },
          "info",
        );
        return context.result(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_INGESTION_UNCONFIRMED",
          },
          {
            message: reply.message,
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

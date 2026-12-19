import { resolve } from "node:path";
import { changing, commonCauses } from "agent-cli-kernel";
import type {
  NoteSurfaceFactory,
  SectionHeading,
} from "../note-surface/rules.ts";
import type { WikiCalendar } from "../shared/calendar/rules.ts";
import type { SuiteFolder } from "../shared/state-folders.ts";
import {
  ownerRequiredRefusal,
  unattendedModeOf,
  unattendedOption,
} from "../shared/unattended/rules.ts";
import {
  noEffects,
  noInput,
  preconditionUnmet,
  wikiOption,
  withWikiRoot,
} from "../shared/wiki-command.ts";
import type { WikiHelpGroup } from "../shared/wiki-command.ts";
import type { ErasureCommandOutcome } from "./erasure-prepare.ts";
import {
  erasureOption,
  erasurePendingOption,
  optionalBatchOption,
  runErasureCommand,
} from "./erasure.ts";
import type { IngestionOption } from "./option.ts";
import { ensureRefusalLine, pushPlainLines } from "./plain.ts";
import { runBatchPushCommand } from "./push-batch.ts";
import type { BatchPushCommandOutcome } from "./push-batch.ts";
import { ownerRequiredFor, pushModeOf } from "./push-mode/rules.ts";
import { pushStationsFor } from "./push-stations.ts";

const writeEffect = "item-store.write";

type IngestionBatchPushOptions = {
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly suite?: SuiteFolder;
  readonly ingestion: IngestionOption;
  readonly calendar: WikiCalendar;
  readonly noteSurface: NoteSurfaceFactory;
  readonly relationshipSectionHeading?: SectionHeading;
};

type PushOrErasureOutcome = ErasureCommandOutcome | BatchPushCommandOutcome;

function diagnosticPayloadFor(
  outcome: Extract<PushOrErasureOutcome, { readonly kind: "refused" }>,
) {
  if ("diagnostic" in outcome) {
    return outcome.diagnostic;
  }
  if (outcome.stateFolderUnresolved === true) {
    return null;
  }
  return { reason: outcome.diagnosticReason ?? "erasure-refused" };
}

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
      "Check one version 1 ingestion batch and store its items in the wiki's item store, or run an erasure.",
    group: "Ingestion" satisfies WikiHelpGroup,
    input: {
      ...noInput,
      options: [
        wikiOption,
        optionalBatchOption,
        erasureOption,
        erasurePendingOption,
        unattendedOption,
      ],
      constraints: [
        {
          kind: "exclusive",
          members: ["--batch", "--erase", "--resume-erase"],
        },
      ],
    },
    capabilities: { diagnostics: true },
    effectClass: "external",
    effects: [writeEffect],
    ifNoResult: state.descriptor.ifNoResult,
    heldLockCause: "DOMAIN_INGESTION_HELD",
    unresolvedCaseCause: "DOMAIN_INGESTION_UNRESOLVED",
    stations: pushStationsFor(cli, identity),
    plain: pushPlainLines,
    run: async (parsed, context) => {
      const batchPath = parsed["--batch"];
      const erasePath = parsed["--erase"];
      const resumeRequestId = parsed["--resume-erase"];
      const mode = pushModeOf({
        batch: batchPath,
        erase: erasePath,
        resumeErase: resumeRequestId,
      });
      if (mode === undefined) {
        context.diagnostics.record(
          "ingestion.batch.refused",
          { reason: "missing-mode" },
          "info",
        );
        return context.result(preconditionUnmet(identity), {
          message: ensureRefusalLine(
            "One mode option is required: pass --batch <path>, --erase <path>, or --resume-erase <requestId>.",
            "pass exactly one of --batch, --erase, or --resume-erase and run the command again.",
          ),
          data: null,
          effects: noEffects,
        });
      }
      const unattended = unattendedModeOf({
        option: parsed["--unattended"],
        environment: options.environment,
      });
      if (unattended.kind === "unattended" && ownerRequiredFor(mode)) {
        context.diagnostics.record(
          "ingestion.batch.refused",
          { reason: "owner-required" },
          "info",
        );
        return context.result(
          { commandIdentity: identity, causeCode: "DOMAIN_OWNER_REQUIRED" },
          {
            message: ownerRequiredRefusal(
              `ingestion-batch push --${mode.kind}`,
              unattended,
            ),
            data: null,
            effects: noEffects,
          },
        );
      }
      const surface = options.noteSurface({
        wikiRoot: resolve(parsed["--wiki"]),
        families: options.ingestion.families,
      });
      const rootOutcome = await withWikiRoot<PushOrErasureOutcome>(
        parsed["--wiki"],
        (wikiRoot) => {
          const erasure = {
            cli,
            identity,
            wikiRoot,
            environment: options.environment,
            ...(options.suite === undefined ? {} : { suite: options.suite }),
            state,
            stateContext: context.state,
            surface,
            ...(options.relationshipSectionHeading === undefined
              ? {}
              : {
                  relationshipSectionHeading:
                    options.relationshipSectionHeading,
                }),
          };
          switch (mode.kind) {
            case "erase":
              return runErasureCommand({ ...erasure, erasurePath: mode.path });
            case "resume-erase":
              return runErasureCommand({
                ...erasure,
                continueRequestId: mode.requestId,
              });
            case "batch":
              return runBatchPushCommand({
                cli,
                identity,
                wikiRoot,
                batchPath: mode.path,
                ingestion: options.ingestion,
                calendar: options.calendar,
                environment: options.environment,
                ...(options.suite === undefined
                  ? {}
                  : { suite: options.suite }),
                stateContext: context.state,
                surface,
                unattended,
              });
            default: {
              const unhandled: never = mode;
              return unhandled;
            }
          }
        },
        surface.profile,
      );
      if (!rootOutcome.ok) {
        context.diagnostics.record(
          "ingestion.batch.refused",
          { reason: "wiki-root" },
          "info",
        );
        return context.result(preconditionUnmet(identity), {
          ...rootOutcome.refusal,
          message: ensureRefusalLine(
            rootOutcome.refusal.message,
            "pass --wiki a folder that holds a wiki/ folder and run the command again.",
          ),
        });
      }
      const outcome = rootOutcome.value;
      switch (outcome.kind) {
        case "completed":
          return context.result(
            {
              commandIdentity: identity,
              causeCode:
                "SUCCESS_COMPLETED" satisfies keyof typeof commonCauses,
            },
            {
              message: outcome.message,
              data: outcome.data,
              transaction: outcome.transaction,
            },
          );
        case "unconfirmed":
          context.diagnostics.record(
            "ingestion.batch.refused",
            { reason: outcome.diagnosticReason },
            "info",
          );
          return context.result(
            {
              commandIdentity: identity,
              causeCode: "DOMAIN_INGESTION_UNCONFIRMED",
            },
            {
              message: outcome.message,
              data: null,
              transaction: outcome.transaction,
            },
          );
        case "refused": {
          const payload = diagnosticPayloadFor(outcome);
          if (payload !== null) {
            context.diagnostics.record(
              "ingestion.batch.refused",
              payload,
              "info",
            );
          }
          return context.result(
            { commandIdentity: identity, causeCode: outcome.causeCode },
            {
              message: outcome.message,
              data: outcome.data,
              effects: noEffects,
            },
          );
        }
        default: {
          const unhandled: never = outcome;
          return unhandled;
        }
      }
    },
  });
}

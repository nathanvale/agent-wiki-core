import { command, commonCauses, station } from "agent-cli-kernel";
import {
  stateReportIdentity,
  wikiStateFolders,
} from "../shared/state-folders.ts";
import {
  noEffects,
  noInput,
  preconditionUnmet,
  stationWords,
} from "../shared/wiki-command.ts";
import type { IngestionOption } from "./option.ts";
import { stateReportPlainLines, stateReportRefusalMessage } from "./plain.ts";

type UnfinishedResource = {
  readonly kind: string;
  readonly path: string;
};

type UnfinishedScopeSummary = {
  readonly store: string | null;
  readonly resource?: UnfinishedResource;
};

async function scopeSummaryOf(
  ingestion: Pick<IngestionOption, "state">,
  operationId: string,
): Promise<UnfinishedScopeSummary> {
  const result = await ingestion.state.history(operationId);
  if (!result.ok) return { store: null };
  const resources = result.history.scope.resources;
  const itemStore = resources.find((entry) => entry.resource === "item-store");
  if (itemStore !== undefined) {
    return { store: itemStore.path ?? itemStore.key ?? null };
  }
  const other = resources.find(
    (entry) => (entry.path ?? entry.key) !== undefined,
  );
  const target = other?.path ?? other?.key;
  if (other === undefined || target === undefined) return { store: null };
  return {
    store: null,
    resource: { kind: other.resource, path: target },
  };
}

export function stateReportFor<const Cli extends string>(
  cli: Cli,
  ingestion: Pick<IngestionOption, "state">,
  environment: Readonly<Record<string, string | undefined>>,
) {
  const identity = stateReportIdentity(cli);
  return command({
    identity,
    route: ["state", "report"],
    summary: "List the changes that never finished.",
    input: noInput,
    capabilities: {},
    stations: [
      station(commonCauses, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "SUCCESS_UNCHANGED" satisfies keyof typeof commonCauses,
        trigger: "The state folder was read.",
        repairAction: null,
        guidance: {
          next: {
            kind: "instruction",
            text: "For each unfinished push, push the same batch again: an identical re-send is harmless and heals it. For an unfinished note create or note file, inspect the reported note path on disk by hand.",
          },
        },
        independentObservable: `${identity}:read`,
      }),
      station(commonCauses, {
        ...stationWords,
        commandIdentity: identity,
        causeCode:
          "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
        trigger: "The state folder cannot be resolved or read.",
        repairAction:
          "Read the message and repair the tool's state folder, then run this command again.",
        guidance: {
          next: {
            kind: "instruction",
            text: "Repair the state folder, then run this command again.",
          },
        },
        independentObservable: `${identity}:unreadable`,
      }),
    ],
    plain: stateReportPlainLines,
    run: async (_input, context) => {
      const folders = wikiStateFolders(cli, environment);
      if (!folders.resolved)
        return context.result(preconditionUnmet(identity), {
          message: folders.message,
          data: null,
          effects: noEffects,
        });
      const report = ingestion.state.report();
      if (!report.ok && report.reason !== "missing")
        return context.result(preconditionUnmet(identity), {
          message: stateReportRefusalMessage(report.reason),
          data: null,
          effects: noEffects,
        });
      const unfinished = report.ok
        ? await Promise.all(
            report.unfinished.map(async (entry) => {
              const scope = await scopeSummaryOf(ingestion, entry.operationId);
              return {
                operationId: entry.operationId,
                commandIdentity: entry.commandIdentity,
                effects: [...entry.effects],
                store: scope.store,
                ...(scope.resource === undefined
                  ? {}
                  : { resource: scope.resource }),
              };
            }),
          )
        : [];
      return context.result(
        {
          commandIdentity: identity,
          causeCode: "SUCCESS_UNCHANGED" satisfies keyof typeof commonCauses,
        },
        {
          message: `${String(unfinished.length)} unfinished change${unfinished.length === 1 ? "" : "s"}.`,
          data: { unfinished },
          effects: noEffects,
        },
      );
    },
  });
}

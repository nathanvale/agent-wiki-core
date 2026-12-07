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
import {
  stateCommandKind,
  stateReportPlainLines,
  stateReportRefusalMessage,
} from "./plain.ts";

type UnfinishedResource = {
  readonly kind: string;
  readonly path: string;
};

type UnfinishedScopeSummary = {
  readonly store: string | null;
  readonly resource?: UnfinishedResource;
};

type HistoryResource = {
  readonly resource: string;
  readonly path?: string;
  readonly key?: string;
};

function targetOf(entry: HistoryResource | undefined): string | undefined {
  return entry?.path ?? entry?.key;
}

function namedResourceSummary(
  resources: readonly HistoryResource[],
  kind: "wiki" | "note",
): UnfinishedScopeSummary {
  const target = targetOf(resources.find((entry) => entry.resource === kind));
  return target === undefined
    ? { store: null }
    : { store: null, resource: { kind, path: target } };
}

function otherScopeSummary(
  resources: readonly HistoryResource[],
): UnfinishedScopeSummary {
  const itemStore = resources.find((entry) => entry.resource === "item-store");
  if (itemStore !== undefined) {
    return { store: targetOf(itemStore) ?? null };
  }
  const other = resources.find((entry) => targetOf(entry) !== undefined);
  const target = targetOf(other);
  return other === undefined || target === undefined
    ? { store: null }
    : { store: null, resource: { kind: other.resource, path: target } };
}

async function scopeSummaryOf(
  ingestion: Pick<IngestionOption, "state">,
  operationId: string,
  commandIdentity: string,
): Promise<UnfinishedScopeSummary> {
  const result = await ingestion.state.history(operationId);
  if (!result.ok) return { store: null };
  const resources = result.history.scope.resources;
  const kind = stateCommandKind(commandIdentity);
  switch (kind) {
    case "push": {
      const itemStore = resources.find(
        (entry) => entry.resource === "item-store",
      );
      return { store: targetOf(itemStore) ?? null };
    }
    case "chapter-apply":
      return namedResourceSummary(resources, "wiki");
    case "note":
      return namedResourceSummary(resources, "note");
    case "other":
      return otherScopeSummary(resources);
    default: {
      const unhandled: never = kind;
      return unhandled;
    }
  }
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
            text: "For each unfinished push, push the same batch again: an identical re-send is harmless and heals it. For each unfinished chapter apply, run the same chapter apply command again with the same draft, or rerun chapter apply --repair. For an unfinished note create or note file, inspect the reported note path on disk by hand.",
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
              const scope = await scopeSummaryOf(
                ingestion,
                entry.operationId,
                entry.commandIdentity,
              );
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

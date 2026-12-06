import { command, commonCauses, station } from "agent-cli-kernel";
import {
  stateReportIdentity,
  wikiStateFolders,
} from "../shared/state-folders.ts";
import { noInput, preconditionUnmet } from "../shared/wiki-command.ts";
import type { IngestionOption } from "./option.ts";
import { stateReportPlainLines, stateReportRefusalMessage } from "./plain.ts";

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

async function storePathOf(
  ingestion: Pick<IngestionOption, "state">,
  operationId: string,
): Promise<string | null> {
  const result = await ingestion.state.history(operationId);
  if (!result.ok) return null;
  const resource = result.history.scope.resources.find(
    (entry) => entry.resource === "item-store",
  );
  if (resource === undefined) return null;
  return resource.path ?? resource.key ?? null;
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
            text: "For each unfinished push, push the same batch again: an identical re-send is harmless and heals it.",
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
          effects: nothingChanged,
        });
      const report = ingestion.state.report();
      if (!report.ok && report.reason !== "missing")
        return context.result(preconditionUnmet(identity), {
          message: stateReportRefusalMessage(report.reason),
          data: null,
          effects: nothingChanged,
        });
      const unfinished = report.ok
        ? await Promise.all(
            report.unfinished.map(async (entry) => ({
              operationId: entry.operationId,
              commandIdentity: entry.commandIdentity,
              effects: [...entry.effects],
              store: await storePathOf(ingestion, entry.operationId),
            })),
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
          effects: nothingChanged,
        },
      );
    },
  });
}

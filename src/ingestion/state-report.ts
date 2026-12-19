import { command, commonCauses, station } from "agent-cli-kernel";
import { stateReportIdentity } from "../shared/state-folders.ts";
import type { SuiteFolder } from "../shared/state-folders.ts";
import {
  noEffects,
  noInput,
  preconditionUnmet,
  stationWords,
} from "../shared/wiki-command.ts";
import type { WikiHelpGroup } from "../shared/wiki-command.ts";
import type { IngestionOption } from "./option.ts";
import { statePlainLines } from "./state-plain.ts";
import { readStateReport } from "./state-report/read.ts";

function reportSummaryMessage(
  unfinishedCount: number,
  pendingCount: number,
  conditionCount: number,
): string {
  const parts = [
    `${String(unfinishedCount)} unfinished change${unfinishedCount === 1 ? "" : "s"}`,
  ];
  if (pendingCount > 0) {
    parts.push(
      `${String(pendingCount)} pending erasure${pendingCount === 1 ? "" : "s"}`,
    );
  }
  if (conditionCount > 0) {
    parts.push(
      `${String(conditionCount)} store condition${conditionCount === 1 ? "" : "s"}`,
    );
  }
  return `${parts.join("; ")}.`;
}

export function stateReportFor<const Cli extends string>(
  cli: Cli,
  ingestion: Pick<IngestionOption, "state">,
  environment: Readonly<Record<string, string | undefined>>,
  suite?: SuiteFolder,
) {
  const identity = stateReportIdentity(cli);
  return command({
    identity,
    route: ["state", "report"],
    summary: "List the changes that never finished.",
    group: "State" satisfies WikiHelpGroup,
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
            text: "For each unfinished push, push the same batch again: an identical re-send is harmless and heals it. For each pending or unconfirmed erasure, run ingestion-batch push --wiki <root> --resume-erase <requestId>. For each unfinished reflection add, nothing is blocked and the next capture closes it: run the same capture again today, or on a later day read captured in the check-in for that week and capture the words again only if they are absent. For each unfinished chapter apply, run the same chapter apply command again with the same draft, or rerun chapter apply --wiki <root> --record <id> --repair. For each unfinished chapter reopen, run the same command again. For each unfinished weekly-log apply, run the same weekly-log apply command again with the same draft. For each unfinished brief refresh, run the same brief refresh command again. For an unfinished note create or note file, inspect the reported note path on disk by hand. For an unfinished note edit apply, run note edit apply again with the same --edit-file and fingerprints, or restore the note from git, then run state report.",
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
    plain: statePlainLines,
    run: async (_input, context) => {
      const read = await readStateReport({
        ingestion,
        environment,
        cli,
        ...(suite === undefined ? {} : { suite }),
      });
      if (read.kind === "refused")
        return context.result(preconditionUnmet(identity), {
          message: read.message,
          data: null,
          effects: noEffects,
        });
      const { unfinished, pendingErasures, storeConditions } = read;
      return context.result(
        {
          commandIdentity: identity,
          causeCode: "SUCCESS_UNCHANGED" satisfies keyof typeof commonCauses,
        },
        {
          message: reportSummaryMessage(
            unfinished.length,
            pendingErasures.length,
            storeConditions.length,
          ),
          data: { unfinished, pendingErasures, storeConditions },
          effects: noEffects,
        },
      );
    },
  });
}

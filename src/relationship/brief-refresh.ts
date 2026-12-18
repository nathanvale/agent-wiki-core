import { changing, commonCauses } from "agent-cli-kernel";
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
import type { WikiHelpGroup } from "../shared/wiki-command.ts";
import { unchangedFaultAnswer } from "./chapter-apply/settle.ts";
import { briefRefreshPlainLines } from "./brief-refresh/plain/rules.ts";
import type {
  BriefRefreshCommandOptions,
  RecordRefreshPlan,
} from "./brief-refresh/prepare.ts";
import {
  type BriefRefreshRun,
  prepareBriefRefresh,
} from "./brief-refresh/records.ts";
import {
  type BriefRefreshMode,
  type BriefRefreshRecordOutcome,
  type RescueKeptLines,
  oneLineFinding,
} from "./brief-refresh/rules.ts";
import { briefRefreshStations } from "./brief-refresh/stations.ts";
import { briefRefreshOwnerRequired } from "./brief-refresh/unattended.ts";
import { wikiWriteCauseOf } from "./wiki-write-stations.ts";
import {
  type RecordStepAnswer,
  generatedBlocksWriteEffect,
  runBriefRefreshTransaction,
} from "./brief-refresh/transaction.ts";
import { resolve } from "node:path";
import { refusalLine } from "../shared/refusal-line.ts";

const recordOption = stringOption(
  "--record",
  "Record ID of one filed record whose generated blocks to rebuild.",
  false,
);

function flagOption<const Name extends string>(name: Name, summary: string) {
  return {
    name,
    aliases: [],
    summary,
    required: false,
    repeatable: false,
    value: null,
  } as const;
}

const allOption = flagOption(
  "--all",
  "Rebuild the generated blocks of every listed record that has a relationship section, a log row or a future scheduled item.",
);

const rescueOption = flagOption(
  "--rescue",
  "Keep a hand edit to a generated block as a captured reflection and an owner-note log row, then rebuild the block.",
);

function rescueKeptLinesOf(rescue: RescueKeptLines): RescueKeptLines {
  return {
    heading: rescue.heading,
    locator: rescue.locator,
    keptLines: rescue.keptLines,
  };
}

function outcomeOf(
  plan: RecordRefreshPlan,
  result: RecordStepAnswer | undefined,
): BriefRefreshRecordOutcome {
  if (plan.kind === "refused") {
    return {
      status: "refused",
      record: plan.recordId,
      finding: oneLineFinding(plan.message),
    };
  }
  if (result !== undefined && result.kind !== "committed") {
    const message =
      result.kind === "preflight-refused"
        ? unchangedFaultAnswer(result.fault).message
        : result.message;
    return {
      status: "refused",
      record: plan.recordId,
      finding: oneLineFinding(message),
    };
  }
  if (plan.kind === "unchanged") {
    return { status: "unchanged", record: plan.recordId };
  }
  const [firstRescue, ...restRescues] = plan.rescues;
  if (firstRescue === undefined) {
    return {
      status: "written",
      record: plan.recordId,
      headingsWritten: plan.headingsWritten,
    };
  }
  return {
    status: "rescued",
    record: plan.recordId,
    headingsWritten: plan.headingsWritten,
    kept: [
      rescueKeptLinesOf(firstRescue),
      ...restRescues.map(rescueKeptLinesOf),
    ],
  };
}

function refusalBeforeWrite(result: RecordStepAnswer | undefined) {
  if (result?.kind === "preflight-refused") {
    return unchangedFaultAnswer(result.fault);
  }
  if (result?.kind === "store-refused") {
    return {
      causeCode: "DOMAIN_WIKI_WRITE_REFUSED" as const,
      message: result.message,
      data: null,
    };
  }
  return unchangedFaultAnswer(null);
}

function summaryOf(records: readonly BriefRefreshRecordOutcome[]): string {
  const count = (status: BriefRefreshRecordOutcome["status"]) =>
    String(records.filter((record) => record.status === status).length);
  return `Brief refresh: written ${count("written")}, rescued ${count("rescued")}, unchanged ${count("unchanged")}, refused ${count("refused")}.`;
}

function replyData(
  run: BriefRefreshRun,
  records: readonly BriefRefreshRecordOutcome[],
) {
  return {
    records,
    today: run.today,
    scheduledCoveredTo: run.scheduledCoveredTo,
  };
}

function modeOf(parsed: {
  readonly "--record"?: string | undefined;
  readonly "--all"?: boolean | undefined;
}): BriefRefreshMode | null {
  const recordId = parsed["--record"]?.trim();
  if (recordId !== undefined) {
    return recordId === "" ? null : { kind: "record", recordId };
  }
  return parsed["--all"] === true ? { kind: "all" } : null;
}

export function briefRefreshFor<const Cli extends string>(
  cli: Cli,
  options: BriefRefreshCommandOptions,
) {
  const identity: `${Cli}.brief.refresh` = `${cli}.brief.refresh`;
  return changing({
    identity,
    route: ["brief", "refresh"],
    summary:
      "Rebuild The story so far and Coming up from the weekly log, the item store and the clock, for one record or all.",
    group: "Relationships" satisfies WikiHelpGroup,
    input: {
      ...noInput,
      options: [
        wikiOption,
        recordOption,
        allOption,
        rescueOption,
        unattendedOption,
      ],
      constraints: [{ kind: "exclusive", members: ["--record", "--all"] }],
    },
    capabilities: { diagnostics: true },
    effectClass: "external",
    effects: [generatedBlocksWriteEffect],
    ifNoResult: options.state.descriptor.ifNoResult,
    heldLockCause: "DOMAIN_WIKI_WRITE_HELD",
    unresolvedCaseCause: "DOMAIN_WIKI_WRITE_UNRESOLVED",
    stations: briefRefreshStations(cli, identity),
    plain: briefRefreshPlainLines,
    run: async (parsed, context) => {
      const refusal = briefRefreshOwnerRequired(identity, parsed, options);
      if (refusal !== null) return context.result(...refusal);
      const mode = modeOf(parsed);
      if (mode === null) {
        return context.result(preconditionUnmet(identity), {
          message: refusalLine({
            problem:
              "Brief refresh needs either a non-blank --record <ID> or --all.",
            repair:
              "pass --record <record_id> to rebuild one record, or --all to rebuild every record.",
          }),
          data: null,
          effects: noEffects,
        });
      }
      const rescue = parsed["--rescue"] === true;
      const rootOutcome = await withWikiRoot(
        parsed["--wiki"],
        async (wikiRoot) => ({
          wikiRoot,
          prepared: await prepareBriefRefresh({
            identity,
            wikiRoot,
            mode,
            rescue,
            options,
          }),
        }),
        surfaceProfileFor(options.noteSurface, resolve(parsed["--wiki"])),
      );
      if (!rootOutcome.ok) {
        return context.result(preconditionUnmet(identity), rootOutcome.refusal);
      }
      const { wikiRoot, prepared } = rootOutcome.value;
      if (prepared.kind === "refused") {
        return context.result(
          { commandIdentity: identity, causeCode: prepared.causeCode },
          { message: prepared.message, data: null, effects: noEffects },
        );
      }
      const run = prepared.run;
      const single = mode.kind === "record" ? run.plans[0] : undefined;
      if (single?.kind === "refused") {
        return context.result(
          { commandIdentity: identity, causeCode: single.causeCode },
          { message: single.message, data: null, effects: noEffects },
        );
      }
      const publishing = run.plans.flatMap((plan) =>
        plan.kind === "refused" ? [] : [plan],
      );
      const { txOutcome, results } = await runBriefRefreshTransaction({
        identity,
        stateContext: context.state,
        wikiRoot,
        plans: publishing,
        selection: run.selection,
        capture: run.capture,
        options,
        isolateRecords: mode.kind === "all",
      });
      if (txOutcome.kind !== "ran") {
        const causeCode = wikiWriteCauseOf(txOutcome.kind);
        return context.result(
          { commandIdentity: identity, causeCode },
          {
            message: refusalLine({
              problem: `Brief refresh refused (${txOutcome.kind}).`,
              repair: "run state report and retry.",
            }),
            data:
              causeCode === "DOMAIN_WIKI_WRITE_UNAVAILABLE"
                ? { retryAfterMs: null }
                : null,
            effects: noEffects,
          },
        );
      }
      if (txOutcome.proof.transactionState === "unchanged") {
        const refusal = refusalBeforeWrite(
          single === undefined ? undefined : results.get(single.recordId),
        );
        return context.result(
          { commandIdentity: identity, causeCode: refusal.causeCode },
          { message: refusal.message, data: refusal.data, effects: noEffects },
        );
      }
      const records = run.plans.map((plan) =>
        outcomeOf(plan, results.get(plan.recordId)),
      );
      if (txOutcome.proof.transactionState !== "completed") {
        return context.result(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_WIKI_WRITE_UNCONFIRMED",
          },
          {
            message: refusalLine({
              problem: "Brief refresh started and did not confirm.",
              repair:
                "run state report, then run the same brief refresh command again.",
            }),
            data: null,
            transaction: txOutcome.proof,
          },
        );
      }
      return context.result(
        {
          commandIdentity: identity,
          causeCode: "SUCCESS_COMPLETED" satisfies keyof typeof commonCauses,
        },
        {
          message: summaryOf(records),
          data: replyData(run, records),
          transaction: txOutcome.proof,
        },
      );
    },
  });
}

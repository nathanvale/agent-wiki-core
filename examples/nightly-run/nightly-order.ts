import { join } from "node:path";
import { type ChildEnd, settledUnlessAborted } from "./process-group.ts";
import {
  type ChildAnswer,
  type StepOutcome,
  outcomeOfEnd,
  ownerRequiredCause,
  uncitedReadOf,
} from "./step-answer.ts";

export type NightlyStep =
  | "self-test"
  | "push"
  | "read-uncited"
  | "append"
  | "refresh"
  | "check"
  | "morning-line";

export type DraftRows = (input: {
  readonly record: string;
  readonly uncitedCount: number;
  readonly plan: string;
  readonly environment: Readonly<Record<string, string>>;
  readonly signal: AbortSignal;
  readonly draftFile: string;
}) => Promise<"drafted" | "nothing-to-draft">;

export type NightlyStepRun = {
  readonly step: NightlyStep;
  readonly subject: string;
  readonly outcome: StepOutcome;
};

export type StepEnd =
  | { readonly kind: "go-on" }
  | { readonly kind: "ends"; readonly firstLine: string };

export type NightlyContext = {
  readonly wiki: readonly string[];
  readonly batchFiles: readonly string[];
  readonly runFolder: string;
  readonly environment: Readonly<Record<string, string>>;
  readonly draftRows: DraftRows;
  readonly draftDeadlineMilliseconds: number | undefined;
  readonly stop: AbortSignal;
  readonly steps: NightlyStepRun[];
  readonly child: (argv: readonly string[]) => Promise<ChildEnd>;
};

const defaultDraftDeadlineMilliseconds = 30 * 60 * 1000;
const goOn: StepEnd = { kind: "go-on" };
const draftRepair =
  "Repair: check the drafting agent's own log, make it write the draft file before its deadline, then run the nightly order again.";

function errorText(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

async function draftOutcomeOf(input: {
  readonly draftRows: DraftRows;
  readonly request: Omit<Parameters<DraftRows>[0], "signal">;
  readonly deadlineMilliseconds: number;
  readonly stop: AbortSignal;
}): Promise<StepOutcome | "drafted"> {
  const deadline = new AbortController();
  const timer = setTimeout(() => {
    deadline.abort();
  }, input.deadlineMilliseconds);
  const signal = AbortSignal.any([input.stop, deadline.signal]);
  try {
    const settled = await settledUnlessAborted(
      () => input.draftRows({ ...input.request, signal }),
      signal,
    );
    switch (settled.kind) {
      case "fulfilled":
        return settled.value === "drafted"
          ? "drafted"
          : { kind: "completed", causeCode: null };
      case "rejected":
        return {
          kind: "refused",
          causeCode: null,
          repair: `drafting rows for ${input.request.record} failed: ${errorText(settled.reason).replace(/[.]$/u, "")}. ${draftRepair}`,
        };
      case "aborted":
        return input.stop.aborted ? { kind: "stopped" } : { kind: "timed-out" };
      default: {
        const unhandled: never = settled;
        return unhandled;
      }
    }
  } finally {
    clearTimeout(timer);
  }
}

function morningLineOf(end: ChildEnd): string | null {
  if (
    end.kind !== "ended" ||
    end.exitCode !== 0 ||
    end.stdout.truncated ||
    end.stderrTruncated
  ) {
    return null;
  }
  const [firstLine] = end.stdout.text.split("\n");
  return firstLine === undefined || firstLine.trim() === "" ? null : firstLine;
}

async function ask(
  context: NightlyContext,
  step: NightlyStep,
  subject: string,
  argv: readonly string[],
): Promise<ChildAnswer | null> {
  const { outcome, answer } = outcomeOfEnd(await context.child(argv));
  context.steps.push({ step, subject, outcome });
  return answer;
}

async function appendRecord(
  context: NightlyContext,
  record: string,
  count: number,
  draftFile: string,
): Promise<void> {
  const recordArgs = [...context.wiki, "--record", record];
  const plan = await context.child([
    "weekly-log",
    "plan",
    ...recordArgs,
    "--json",
  ]);
  const planRead = outcomeOfEnd(plan).outcome;
  if (plan.kind !== "ended" || planRead.kind !== "completed") {
    context.steps.push({ step: "append", subject: record, outcome: planRead });
    return;
  }
  const drafted = await draftOutcomeOf({
    draftRows: context.draftRows,
    request: {
      record,
      uncitedCount: count,
      plan: plan.stdout.text,
      environment: context.environment,
      draftFile,
    },
    deadlineMilliseconds:
      context.draftDeadlineMilliseconds ?? defaultDraftDeadlineMilliseconds,
    stop: context.stop,
  });
  if (drafted !== "drafted") {
    context.steps.push({ step: "append", subject: record, outcome: drafted });
    return;
  }
  const draftArgs = [
    ...recordArgs,
    "--draft",
    draftFile,
    "--unattended",
    "--json",
  ];
  await ask(context, "append", record, ["weekly-log", "plan", ...draftArgs]);
  if (context.steps.at(-1)?.outcome.kind !== "completed") return;
  await ask(context, "append", record, ["weekly-log", "apply", ...draftArgs]);
}

export function nightlyOrderOf(context: NightlyContext): readonly {
  readonly step: NightlyStep;
  readonly run: () => Promise<StepEnd>;
}[] {
  const { wiki } = context;
  const uncited: { records: readonly { record: string; count: number }[] } = {
    records: [],
  };

  return [
    {
      step: "self-test",
      run: async () => {
        const answer = await ask(context, "self-test", "reflection add", [
          "reflection",
          "add",
          ...wiki,
          "--record",
          "nightly-self-test",
          "--text-file",
          join(context.runFolder, "no-such-file"),
          "--json",
        ]);
        return answer?.outcome === "refused" &&
          answer.causeCode === ownerRequiredCause
          ? goOn
          : {
              kind: "ends",
              firstLine:
                "No morning line: unattended mode did not reach the CLI.",
            };
      },
    },
    {
      step: "push",
      run: async () => {
        for (const batchFile of context.batchFiles) {
          if (context.stop.aborted) break;
          await ask(context, "push", batchFile, [
            "ingestion-batch",
            "push",
            ...wiki,
            "--batch",
            batchFile,
            "--unattended",
            "--json",
          ]);
        }
        return goOn;
      },
    },
    {
      step: "read-uncited",
      run: async () => {
        const { outcome, records } = uncitedReadOf(
          await context.child(["rhythm", "status", ...wiki, "--json"]),
        );
        context.steps.push({
          step: "read-uncited",
          subject: "rhythm status",
          outcome,
        });
        uncited.records = records;
        return goOn;
      },
    },
    {
      step: "append",
      run: async () => {
        for (const [index, { record, count }] of uncited.records.entries()) {
          if (context.stop.aborted) break;
          const draftFile = join(
            context.runFolder,
            `draft-${String(index)}.tsv`,
          );
          await appendRecord(context, record, count, draftFile);
        }
        return goOn;
      },
    },
    {
      step: "refresh",
      run: async () => {
        await ask(context, "refresh", "brief refresh", [
          "brief",
          "refresh",
          ...wiki,
          "--all",
          "--unattended",
          "--json",
        ]);
        return goOn;
      },
    },
    {
      step: "check",
      run: async () => {
        await ask(context, "check", "family check", [
          "family",
          "check",
          ...wiki,
          "--json",
        ]);
        if (context.stop.aborted) return goOn;
        await ask(context, "check", "note check", [
          "note",
          "check",
          ...wiki,
          "--json",
        ]);
        return goOn;
      },
    },
    {
      step: "morning-line",
      run: async () => {
        const line = morningLineOf(
          await context.child(["rhythm", "status", ...wiki]),
        );
        return {
          kind: "ends",
          firstLine:
            line ?? "No morning line: rhythm status gave no readable answer.",
        };
      },
    },
  ];
}

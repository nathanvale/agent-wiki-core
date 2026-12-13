import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type DraftRows,
  type NightlyContext,
  type StepEnd,
  type NightlyStep,
  type NightlyStepRun,
  nightlyOrderOf,
} from "./nightly-order.ts";
import { type CurrentChild, runChild, signalGroup } from "./process-group.ts";

type StopSignal = "SIGTERM" | "SIGINT";

type NightlyRunReport =
  | {
      readonly kind: "finished";
      readonly exitCode: 0 | 1;
      readonly lines: readonly [string, ...string[]];
      readonly steps: readonly NightlyStepRun[];
    }
  | {
      readonly kind: "stopped";
      readonly signal: StopSignal;
      readonly exitCode: 130 | 143;
      readonly steps: readonly NightlyStepRun[];
    };

const defaultStepDeadlineMilliseconds = 10 * 60 * 1000;
const usageLine =
  "Usage: bun --no-env-file nightly-run.ts --wiki <root> [--batch <file>]... -- <command that starts the wiki CLI>. Repair: name the wiki root and the CLI command, then run it again.";

function problemLinesOf(run: NightlyStepRun): readonly string[] {
  const { step, subject, outcome } = run;
  switch (outcome.kind) {
    case "completed":
    case "needs-owner":
      return [];
    case "refused":
      return [`${step}: ${outcome.repair}`];
    case "stopped":
      return [`${step} was stopped (${subject}).`];
    case "timed-out":
      return [`${step} did not end before its deadline (${subject}).`];
    case "no-answer":
      return [`${step} gave no readable answer (${subject}).`];
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

function childEnvironmentOf(
  environment: Readonly<Record<string, string | undefined>>,
): Readonly<Record<string, string>> {
  const defined: Record<string, string> = {};
  for (const [name, value] of Object.entries(environment)) {
    if (value !== undefined) defined[name] = value;
  }
  return { ...defined, WIKI_UNATTENDED: "1" };
}

function listenForStopSignals(
  stopRun: AbortController,
  current: CurrentChild,
): { readonly signal: () => StopSignal | null; readonly remove: () => void } {
  const stopping: { signal: StopSignal | null } = { signal: null };
  const remove = (): void => {
    process.removeListener("SIGTERM", onTerm);
    process.removeListener("SIGINT", onInt);
  };
  const onSignal = (signal: StopSignal): void => {
    if (stopping.signal === null) {
      stopping.signal = signal;
      stopRun.abort();
      return;
    }
    if (current.pid !== null) signalGroup(current.pid, "SIGKILL");
    remove();
    process.kill(process.pid, signal);
  };
  function onTerm(): void {
    onSignal("SIGTERM");
  }
  function onInt(): void {
    onSignal("SIGINT");
  }
  process.on("SIGTERM", onTerm);
  process.on("SIGINT", onInt);
  return { signal: () => stopping.signal, remove };
}

function reportAfterStep(input: {
  readonly step: NightlyStep;
  readonly end: StepEnd;
  readonly stopSignal: StopSignal | null;
  readonly stopAfter: NightlyStep | undefined;
  readonly steps: readonly NightlyStepRun[];
}): NightlyRunReport | null {
  const { step, end, stopSignal, steps } = input;
  if (stopSignal !== null) {
    return {
      kind: "stopped",
      signal: stopSignal,
      exitCode: stopSignal === "SIGINT" ? 130 : 143,
      steps,
    };
  }
  const firstLine =
    end.kind === "ends"
      ? end.firstLine
      : input.stopAfter === step
        ? `No morning line: the run stopped after ${step}.`
        : null;
  if (firstLine === null) return null;
  const problems = step === "self-test" ? [] : steps.flatMap(problemLinesOf);
  const morningLine = !firstLine.startsWith("No morning line:");
  return {
    kind: "finished",
    exitCode: morningLine && problems.length === 0 ? 0 : 1,
    lines: [firstLine, ...problems],
    steps,
  };
}

export async function runNightlyOrder(input: {
  readonly cliCommand: readonly string[];
  readonly wikiRoot: string;
  readonly batchFiles: readonly string[];
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly draftRows: DraftRows;
  readonly stopAfter?: NightlyStep;
  readonly stepDeadlineMilliseconds?: number;
  readonly draftDeadlineMilliseconds?: number;
}): Promise<NightlyRunReport> {
  const environment = childEnvironmentOf(input.environment);
  const stepDeadline =
    input.stepDeadlineMilliseconds ?? defaultStepDeadlineMilliseconds;
  const wiki = ["--wiki", input.wikiRoot];
  const stopRun = new AbortController();
  const current: CurrentChild = { pid: null };
  const steps: NightlyStepRun[] = [];
  const runFolder = await mkdtemp(join(tmpdir(), "nightly-run-"));
  const stopping = listenForStopSignals(stopRun, current);
  const context: NightlyContext = {
    wiki,
    batchFiles: input.batchFiles,
    runFolder,
    environment,
    draftRows: input.draftRows,
    draftDeadlineMilliseconds: input.draftDeadlineMilliseconds,
    stop: stopRun.signal,
    steps,
    child: (argv) =>
      runChild({
        command: [...input.cliCommand, ...argv],
        environment,
        deadlineMilliseconds: stepDeadline,
        stop: stopRun.signal,
        current,
      }),
  };
  try {
    for (const { step, run } of nightlyOrderOf(context)) {
      const end = await run();
      const report = reportAfterStep({
        step,
        end,
        stopSignal: stopping.signal(),
        stopAfter: input.stopAfter,
        steps,
      });
      if (report !== null) return report;
    }
    return {
      kind: "finished",
      exitCode: 1,
      lines: ["No morning line: the nightly order has no morning line step."],
      steps,
    };
  } finally {
    stopping.remove();
    await rm(runFolder, { recursive: true, force: true });
  }
}

type EntryArguments =
  | {
      readonly kind: "run";
      readonly wikiRoot: string;
      readonly batchFiles: readonly string[];
      readonly cliCommand: readonly string[];
    }
  | { readonly kind: "usage" };

const usage: EntryArguments = { kind: "usage" };

function entryArgumentsOf(argv: readonly string[]): EntryArguments {
  const commandStart = argv.indexOf("--");
  if (commandStart === -1) return usage;
  const cliCommand = argv.slice(commandStart + 1);
  const options = argv.slice(0, commandStart);
  const batchFiles: string[] = [];
  const wikiRoots: string[] = [];
  for (let index = 0; index < options.length; index += 2) {
    const option = options[index];
    const value = options[index + 1];
    if (option === undefined || value === undefined || value.startsWith("--"))
      return usage;
    switch (option) {
      case "--wiki":
        wikiRoots.push(value);
        break;
      case "--batch":
        batchFiles.push(value);
        break;
      default:
        return usage;
    }
  }
  const [wikiRoot] = wikiRoots;
  return wikiRoot === undefined ||
    wikiRoots.length > 1 ||
    cliCommand.length === 0
    ? usage
    : { kind: "run", wikiRoot, batchFiles, cliCommand };
}

if (import.meta.main) {
  const environment = { ...process.env };
  const entry = entryArgumentsOf(process.argv.slice(2));
  if (entry.kind === "usage") {
    await Bun.write(Bun.stderr, `${usageLine}\n`);
    process.exitCode = 2;
  } else {
    const report = await runNightlyOrder({
      cliCommand: entry.cliCommand,
      wikiRoot: entry.wikiRoot,
      batchFiles: entry.batchFiles,
      environment,
      draftRows: () => Promise.resolve("nothing-to-draft"),
    });
    if (report.kind === "finished") {
      await Bun.write(Bun.stdout, `${report.lines.join("\n")}\n`);
    }
    process.exitCode = report.exitCode;
  }
}

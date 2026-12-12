import { join } from "node:path";
import { parseArgs } from "node:util";
import type {
  DraftRows,
  NightlyStep,
} from "../../examples/nightly-run/nightly-order.ts";
import { runNightlyOrder } from "../../examples/nightly-run/nightly-run.ts";
import { root, runProcess, startProcess } from "../support/fixture-process.ts";
import { fullOutputBytes } from "./full-output-cli.ts";

const nightlySteps: readonly NightlyStep[] = [
  "self-test",
  "push",
  "read-uncited",
  "append",
  "refresh",
  "check",
  "morning-line",
];

const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
const fullOutputCliPath = join(root, "tests/fixtures/full-output-cli.ts");

const stopWrapperScript = [
  'pids="$1"; bun="$2"; cli="$3"; shift 3',
  'if [ "$1 $2" = "brief refresh" ]; then',
  "  trap 'echo stopping > \"$pids/stopping\"' TERM",
  '  echo "$$" > "$pids/wrapper.tmp" && mv "$pids/wrapper.tmp" "$pids/wrapper"',
  "  (trap '' TERM; exec sleep 600) &",
  "  grandchild=$!",
  '  echo "$grandchild" > "$pids/grandchild.tmp" && mv "$pids/grandchild.tmp" "$pids/grandchild"',
  '  while kill -0 "$grandchild" 2>/dev/null; do wait "$grandchild"; done',
  "else",
  '  exec "$bun" --no-env-file run "$cli" "$@"',
  "fi",
].join("\n");

const logColumns = [
  "id",
  "date",
  "week",
  "record",
  "kind",
  "what",
  "event",
  "evidence",
  "refs",
  "archetype",
  "level",
  "seal",
] as const;

type LogRowFields = Partial<Record<(typeof logColumns)[number], string>>;

export const nightlyDraftRows: Readonly<
  Record<string, readonly LogRowFields[]>
> = {
  person_ada: [
    { id: "L1", kind: "interaction", what: "Met at the garden gate." },
    { id: "L2", kind: "suggestion", what: "trip: Visit the coast." },
  ],
  person_grace: [
    { id: "L3", kind: "conflict", what: "Argued about the gate." },
  ],
};

function isoWeekOf(localDay: string): string {
  const day = new Date(`${localDay}T00:00:00Z`);
  const weekday = day.getUTCDay() === 0 ? 7 : day.getUTCDay();
  const thursday = new Date(day.getTime() + (4 - weekday) * 86_400_000);
  const year = thursday.getUTCFullYear();
  const firstDay = Date.UTC(year, 0, 1);
  const week = Math.ceil(
    ((thursday.getTime() - firstDay) / 86_400_000 + 1) / 7,
  );
  return `${String(year)}-W${String(week).padStart(2, "0")}`;
}

function firstUncitedOf(plan: string): {
  readonly locator: string;
  readonly localDay: string;
} {
  const parsed: unknown = JSON.parse(plan);
  const data: unknown = Reflect.get(
    Reflect.get(Object(parsed), "result"),
    "data",
  );
  const uncited: unknown = Reflect.get(Object(data), "uncited");
  const first: unknown = Array.isArray(uncited) ? uncited[0] : undefined;
  const locator: unknown = Reflect.get(Object(first), "locator");
  const localDay: unknown = Reflect.get(Object(first), "localDay");
  if (typeof locator !== "string" || typeof localDay !== "string") {
    throw new Error(
      "The plan named no uncited item. Repair: push a batch with an item in the record's chapter window before the drafting step.",
    );
  }
  return { locator, localDay };
}

function draftTextOf(record: string, plan: string): string | null {
  const rows = nightlyDraftRows[record];
  if (rows === undefined) return null;
  const { locator, localDay } = firstUncitedOf(plan);
  const filled = rows.map((row) => {
    const fields: LogRowFields = {
      date: localDay,
      week: isoWeekOf(localDay),
      record,
      evidence: locator,
      level: "normal",
      ...row,
    };
    return logColumns.map((column) => fields[column] ?? "-").join("\t");
  });
  return `${filled.join("\n")}\n`;
}

function stepOf(value: string | undefined): NightlyStep | undefined {
  if (value === undefined) return undefined;
  const step = nightlySteps.find((name) => name === value);
  if (step === undefined) {
    throw new Error(
      `Unknown --stop-after step "${value}". Repair: name one of ${nightlySteps.join(", ")}.`,
    );
  }
  return step;
}

function fullOutputCommand(
  stream: keyof typeof fullOutputBytes,
): readonly string[] {
  return [process.execPath, "--no-env-file", "run", fullOutputCliPath, stream];
}

function cliCommandOf(mode: string, pidFolder: string): readonly string[] {
  switch (mode) {
    case "consumer":
      return [process.execPath, "--no-env-file", "run", consumerCliPath];
    case "stop-wrapper":
      return [
        "/bin/sh",
        "-c",
        stopWrapperScript,
        "nightly-cli",
        pidFolder,
        process.execPath,
        consumerCliPath,
      ];
    case "full-stdout":
    case "full-stderr":
      return fullOutputCommand(mode === "full-stdout" ? "stdout" : "stderr");
    default:
      throw new Error(
        `Unknown --cli mode "${mode}". Repair: use consumer, stop-wrapper, full-stdout or full-stderr.`,
      );
  }
}

async function hangingDraft(
  input: Parameters<DraftRows>[0],
  pidFolder: string,
): Promise<never> {
  const { record, signal } = input;
  const running = startProcess({
    command: ["/bin/sh", "-c", 'echo "$$" >&2; exec sleep 600'],
    label: `Drafting agent for ${record}`,
    env: input.environment,
  });
  const pid = (await running.untilStderr("\n")).trim();
  await Bun.write(join(pidFolder, `draft-${record}`), pid);
  signal.addEventListener(
    "abort",
    () => {
      running.stop().catch(() => undefined);
    },
    { once: true },
  );
  return await new Promise<never>(() => undefined);
}

function draftRowsFor(options: {
  readonly mode: string;
  readonly wikiRoot: string;
  readonly faultRecord: string;
  readonly pidFolder: string;
  readonly chapterDraft: string;
  readonly agentAnswer: string;
}): DraftRows {
  return async (input) => {
    if (options.mode === "hang" && input.record === options.faultRecord) {
      return await hangingDraft(input, options.pidFolder);
    }
    if (options.mode === "reject" && input.record === options.faultRecord) {
      throw new Error("the drafting agent ended without a draft");
    }
    if (
      options.mode === "chapter-apply" ||
      options.mode === "chapter-apply-attended"
    ) {
      const agent = await runProcess({
        command: [
          process.execPath,
          "--no-env-file",
          "run",
          consumerCliPath,
          "chapter",
          "apply",
          "--wiki",
          options.wikiRoot,
          "--record",
          input.record,
          "--draft",
          options.chapterDraft,
          "--json",
        ],
        label: `Drafting agent's chapter apply for ${input.record}`,
        env:
          options.mode === "chapter-apply"
            ? input.environment
            : { ...input.environment, WIKI_UNATTENDED: "" },
      });
      await Bun.write(options.agentAnswer, JSON.stringify(agent));
      return "nothing-to-draft";
    }
    const text = draftTextOf(input.record, input.plan);
    if (text === null) return "nothing-to-draft";
    await Bun.write(input.draftFile, text);
    return "drafted";
  };
}

function millisecondsOf(value: string | undefined): number | undefined {
  return value === undefined ? undefined : Number(value);
}

if (import.meta.main) {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      wiki: { type: "string" },
      batch: { type: "string", multiple: true },
      "stop-after": { type: "string" },
      report: { type: "string" },
      draft: { type: "string" },
      cli: { type: "string" },
      "pid-folder": { type: "string" },
      "fault-record": { type: "string" },
      "chapter-draft": { type: "string" },
      "agent-answer": { type: "string" },
      "step-deadline": { type: "string" },
      "draft-deadline": { type: "string" },
    },
    strict: true,
  });
  if (values.wiki === undefined) {
    await Bun.write(
      Bun.stderr,
      "Missing --wiki. Repair: run bun run tests/fixtures/nightly-run-fixture.ts --wiki <root> [--batch <file>]...\n",
    );
    process.exitCode = 2;
  } else {
    const pidFolder = values["pid-folder"] ?? root;
    const stopAfter = stepOf(values["stop-after"]);
    const stepDeadline = millisecondsOf(values["step-deadline"]);
    const draftDeadline = millisecondsOf(values["draft-deadline"]);
    const report = await runNightlyOrder({
      cliCommand: cliCommandOf(values.cli ?? "consumer", pidFolder),
      wikiRoot: values.wiki,
      batchFiles: values.batch ?? [],
      environment: { ...process.env },
      draftRows: draftRowsFor({
        mode: values.draft ?? "rows",
        wikiRoot: values.wiki,
        faultRecord: values["fault-record"] ?? "",
        pidFolder,
        chapterDraft: values["chapter-draft"] ?? "",
        agentAnswer: values["agent-answer"] ?? join(pidFolder, "agent.json"),
      }),
      ...(stopAfter === undefined ? {} : { stopAfter }),
      ...(stepDeadline === undefined
        ? {}
        : { stepDeadlineMilliseconds: stepDeadline }),
      ...(draftDeadline === undefined
        ? {}
        : { draftDeadlineMilliseconds: draftDeadline }),
    });
    if (values.report !== undefined) {
      await Bun.write(values.report, JSON.stringify(report));
    }
    if (report.kind === "finished") {
      await Bun.write(Bun.stdout, `${report.lines.join("\n")}\n`);
    }
    process.exitCode = report.exitCode;
  }
}

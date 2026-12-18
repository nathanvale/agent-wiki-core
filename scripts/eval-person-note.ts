import { resolve } from "node:path";
import { refusalDocsUrl, refusalLine, runEntry } from "./refusal-entry.ts";
import { decodeStrict, readRootedText } from "./strict-text.ts";

const evalDocs = refusalDocsUrl({ page: "entry-refusal" });
import { stopProcess } from "./test-run.ts";

type EvalQuestion = {
  readonly number: number;
  readonly question: string;
  readonly goldAnswer: string;
};

type GradedRun = {
  readonly run: number;
  readonly score: number;
  readonly inventedFacts: readonly string[];
};

const totalQuestions = 14;
const answererCount = 3;
const minimumMeanScore = 7;
const defaultModelTimeoutMilliseconds = 120_000;

function readModelTimeoutMilliseconds(): number {
  const raw = process.env["WIKI_EVAL_MODEL_TIMEOUT_MS"]?.trim();
  if (raw === undefined || raw === "") {
    return defaultModelTimeoutMilliseconds;
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(
      `WIKI_EVAL_MODEL_TIMEOUT_MS must be a positive integer, got ${JSON.stringify(raw)}.`,
    );
  }
  return parsed;
}

const adaQuestions: readonly EvalQuestion[] = [
  {
    number: 1,
    question: "When am I next seeing Ada and what is the plan?",
    goldAnswer:
      "Sunday 6 December 2026 (2026-12-06) for Sunday coffee at Linden Hill.",
  },
  {
    number: 2,
    question: "What open loop do I still have with Ada?",
    goldAnswer:
      "Return her blue rain jacket that I borrowed on the Kestrel Ridge hike.",
  },
  {
    number: 3,
    question: "Who does Ada live with and where?",
    goldAnswer:
      "Her partner Jonah and their border collie Piper in Brampton Bay.",
  },
  {
    number: 4,
    question: "What confirmed health fact is recorded for Ada?",
    goldAnswer: "Severe peanut allergy (owner-confirmed on 2025-08-12).",
  },
  {
    number: 5,
    question:
      "What happened on 30 September 2026 and which chapter records it?",
    goldAnswer:
      "We hiked Kestrel Ridge in heavy rain, she lent me her blue rain jacket, and we had soup at Cedar Point; recorded in Q3 (2026-07 Q3 Jul to Sep).",
  },
  {
    number: 6,
    question: "What happened on 1 April 2026 and which chapter records it?",
    goldAnswer:
      "I helped her carry the second-hand kiln into the Elm Lane shed and stayed for dinner with Jonah; recorded in Q2 (2026-04 Q2 Apr to Jun).",
  },
  {
    number: 7,
    question:
      "How long has it been since our last recorded contact and what is our usual gap?",
    goldAnswer:
      "Nothing recorded for 41 days, usually 30 (last on record 2026-10-20).",
  },
  {
    number: 8,
    question:
      "What is the status and suggested moment of the current Q4 2026 chapter?",
    goldAnswer:
      "It is an unapproved draft closing 1 Jan, with suggested moment 'A quiet, steady quarter'.",
  },
  {
    number: 9,
    question: "What does Ada do for work and where?",
    goldAnswer: "She runs a small ceramic studio on Elm Lane.",
  },
  {
    number: 10,
    question: "How does Ada take her coffee?",
    goldAnswer: "Oat flat white, no sugar.",
  },
  {
    number: 11,
    question: "When is Ada's upcoming birthday in Coming up?",
    goldAnswer: "2026-12-18 (from Google Contacts).",
  },
  {
    number: 12,
    question: "What routine did we restart in Q1 2026?",
    goldAnswer:
      "Monthly Sunday walks along the Brampton Bay breakwater with Piper.",
  },
  {
    number: 13,
    question: "When did Ada move to Brampton Bay and what did I help with?",
    goldAnswer:
      "In September 2025; I helped pack their books and studio boxes.",
  },
  {
    number: 14,
    question: "How and when did we meet?",
    goldAnswer: "Through a community woodworking evening in January 2024.",
  },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const terminationSignals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

async function invokeModel(
  command: string,
  prompt: string,
  timeoutMilliseconds: number,
): Promise<string> {
  const child = Bun.spawn(["/bin/sh", "-c", command], {
    stdin: new TextEncoder().encode(prompt),
    stdout: "pipe",
    stderr: "pipe",
    detached: true,
  });
  let timedOut = false;
  const reapGroup = () => stopProcess(child.pid, true, "SIGKILL");
  const handleSignal = (signal: NodeJS.Signals) => {
    reapGroup();
    process.off(signal, handleSignal);
    process.kill(process.pid, signal);
  };
  const timer = setTimeout(() => {
    timedOut = true;
    reapGroup();
  }, timeoutMilliseconds);

  process.on("exit", reapGroup);
  for (const signal of terminationSignals) {
    process.on(signal, handleSignal);
  }

  try {
    const [exitCode, stdoutBuffer, stderrBuffer] = await Promise.all([
      child.exited,
      new Response(child.stdout).arrayBuffer(),
      new Response(child.stderr).arrayBuffer(),
    ]);
    if (timedOut) {
      throw new Error(
        `WIKI_EVAL_MODEL_COMMAND timed out after ${String(timeoutMilliseconds)} ms.`,
      );
    }
    if (exitCode !== 0) {
      const decodedStderr = decodeStrict(new Uint8Array(stderrBuffer));
      const stderrText =
        decodedStderr.kind === "ok"
          ? decodedStderr.text.trim()
          : "<non-UTF-8 stderr>";
      throw new Error(
        `WIKI_EVAL_MODEL_COMMAND exited ${String(exitCode)}: ${stderrText}`,
      );
    }
    const decodedStdout = decodeStrict(new Uint8Array(stdoutBuffer));
    if (decodedStdout.kind === "not-utf8") {
      throw new Error("WIKI_EVAL_MODEL_COMMAND stdout was not valid UTF-8.", {
        cause: decodedStdout.cause,
      });
    }
    return decodedStdout.text.trim();
  } finally {
    clearTimeout(timer);
    process.off("exit", reapGroup);
    for (const signal of terminationSignals) {
      process.off(signal, handleSignal);
    }
    reapGroup();
  }
}

function buildAnswererPrompt(noteText: string): string {
  const questionLines = adaQuestions.map(
    (entry) => `${String(entry.number)}. ${entry.question}`,
  );
  return [
    "Answer the 14 questions below using ONLY the person note provided.",
    "Do not invent facts. If the note does not state something, say it is not recorded.",
    "",
    "PERSON NOTE",
    noteText,
    "",
    "QUESTIONS",
    ...questionLines,
  ].join("\n");
}

function buildGraderPrompt(
  noteText: string,
  answers: readonly string[],
): string {
  const goldLines = adaQuestions.map(
    (entry) =>
      `${String(entry.number)}. Q: ${entry.question}\n   Gold: ${entry.goldAnswer}`,
  );
  const runSections = answers.map(
    (reply, index) => `RUN ${String(index + 1)} ANSWERS\n${reply}`,
  );
  return [
    "Grade three independent answerer runs against the 14 gold answers and the person note.",
    "Score each run out of 14 (0 to 14, half points allowed) and list any invented facts not supported by the note.",
    'Return ONLY JSON matching: {"runs":[{"run":1,"score":0,"inventedFacts":[]},{"run":2,"score":0,"inventedFacts":[]},{"run":3,"score":0,"inventedFacts":[]}]}',
    "",
    "PERSON NOTE",
    noteText,
    "",
    "GOLD ANSWERS",
    ...goldLines,
    "",
    ...runSections,
  ].join("\n");
}

function extractJsonObject(raw: string): string {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(raw);
  const candidate = (fenced?.[1] ?? raw).trim();
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end < start) {
    throw new Error("Grader reply did not contain a JSON object.");
  }
  return candidate.slice(start, end + 1);
}

function parseGradedRun(entry: unknown, index: number): GradedRun {
  if (!isRecord(entry)) {
    throw new Error(`Grader runs[${String(index)}] must be an object.`);
  }
  const run = entry["run"];
  const score = entry["score"];
  const rawInvented = entry["inventedFacts"];
  if (
    typeof run !== "number" ||
    typeof score !== "number" ||
    score < 0 ||
    score > totalQuestions
  ) {
    throw new Error(`Grader runs[${String(index)}] has invalid run or score.`);
  }
  if (
    !Array.isArray(rawInvented) ||
    !rawInvented.every((item) => typeof item === "string")
  ) {
    throw new Error(
      `Grader runs[${String(index)}].inventedFacts must be a string array.`,
    );
  }
  return { run, score, inventedFacts: rawInvented };
}

function parseGraderReply(raw: string): readonly GradedRun[] {
  const parsed: unknown = JSON.parse(extractJsonObject(raw));
  if (!isRecord(parsed) || !Array.isArray(parsed["runs"])) {
    throw new Error('Grader JSON must have a "runs" array.');
  }
  if (parsed["runs"].length !== answererCount) {
    throw new Error(
      `Grader JSON must contain exactly ${String(answererCount)} runs.`,
    );
  }
  return parsed["runs"].map((entry, index) => parseGradedRun(entry, index));
}

function formatRunLine(graded: GradedRun): string {
  const count = graded.inventedFacts.length;
  const detail = count === 0 ? "none" : graded.inventedFacts.join("; ");
  return `Run ${String(graded.run)}: ${String(graded.score)}/${String(totalQuestions)} | invented facts (${String(count)}): ${detail}`;
}

async function main(): Promise<number> {
  const command = process.env["WIKI_EVAL_MODEL_COMMAND"]?.trim() ?? "";
  if (command === "") {
    process.stderr.write(
      `${refusalLine({
        cause: "WIKI_EVAL_MODEL_COMMAND is not set.",
        repair:
          "set WIKI_EVAL_MODEL_COMMAND to a command that reads a prompt from stdin and writes its reply to stdout, then rerun bun run eval:person-note.",
        docs: evalDocs,
      })}\n`,
    );
    return 1;
  }

  const repoRoot = resolve(import.meta.dir, "..");
  const noteRead = readRootedText(
    repoRoot,
    "tests/fixtures/person-note-wiki/wiki/people/ada-mercer.md",
    1024 * 1024,
  );
  if (noteRead.kind !== "read") {
    throw new Error(
      noteRead.kind === "missing"
        ? "tests/fixtures/person-note-wiki/wiki/people/ada-mercer.md is missing."
        : noteRead.message,
    );
  }
  const noteText = noteRead.text;

  const timeoutMilliseconds = readModelTimeoutMilliseconds();
  const answererPrompt = buildAnswererPrompt(noteText);
  const answers: string[] = [];
  for (let index = 0; index < answererCount; index += 1) {
    answers.push(
      await invokeModel(command, answererPrompt, timeoutMilliseconds),
    );
  }

  const graderReply = await invokeModel(
    command,
    buildGraderPrompt(noteText, answers),
    timeoutMilliseconds,
  );
  const gradedRuns = parseGraderReply(graderReply);

  let scoreSum = 0;
  let totalInvented = 0;
  for (const graded of gradedRuns) {
    scoreSum += graded.score;
    totalInvented += graded.inventedFacts.length;
    process.stdout.write(`${formatRunLine(graded)}\n`);
  }

  const mean = scoreSum / gradedRuns.length;
  process.stdout.write(
    `Mean: ${mean.toFixed(2)}/${String(totalQuestions)} (gate: >= ${minimumMeanScore.toFixed(2)}/${String(totalQuestions)})\n`,
  );
  process.stdout.write(
    `Total invented facts: ${String(totalInvented)} (reported only, no gate)\n`,
  );

  return mean >= minimumMeanScore ? 0 : 1;
}

if (import.meta.main)
  await runEntry(
    {
      check: "eval:person-note",
      repair:
        "set WIKI_EVAL_MODEL_COMMAND and run bun run eval:person-note again from the repository root.",
      docs: refusalDocsUrl({ page: "entry-refusal" }),
    },
    main,
  );

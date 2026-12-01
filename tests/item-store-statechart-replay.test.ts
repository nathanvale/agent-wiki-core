import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { stateAddon } from "agent-cli-kernel/addons/state";
import { stateReportIdentity } from "agent-wiki-core/commands";
import { checkBatch } from "agent-wiki-core/ingestion";
import { itemFingerprint } from "../src/shared/item-store/fingerprints.ts";
import {
  chatBatch,
  chatItem,
  exampleDeclarationsOracle,
} from "./support/ingestion.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  pushArguments,
  storedIn,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { parseJsonRecord } from "./support/json.ts";
import { root, testTimeoutForCommands } from "./support/wiki.ts";

const crashPoints = [
  "case-open-nothing-saved",
  "saved-not-confirmed",
  "read-back-done-case-not-settled",
  "confirmed-reply-on-its-way",
] as const;
type CrashPoint = (typeof crashPoints)[number];

const batchOne = chatBatch([chatItem("message-1"), chatItem("message-2")]);
const batchTwo = chatBatch([
  chatItem("message-1"),
  chatItem("message-2", { channel: "group" }),
]);
const batches = [batchOne, batchTwo, batchOne] as const;

function expectedFingerprints(batch: unknown): Record<string, string> {
  const checked = checkBatch(batch, exampleDeclarationsOracle);
  if (!checked.ok) throw new Error("The replay batch is not valid.");
  return Object.fromEntries(
    checked.value.items.map((item) => [item.id, itemFingerprint(item)]),
  );
}

function replayWorld() {
  const stateHome = newStateHome();
  const wiki = ingestionWiki();
  const journal = stateAddon({
    root: join(stateHome, "fixture-wiki", "state"),
    report: stateReportIdentity("fixture-wiki"),
  });
  const seenOperations = new Set<string>();

  function push(batch: unknown, crashAt: CrashPoint | null) {
    const ran = Bun.spawnSync(
      [
        process.execPath,
        "run",
        join(root, "tests/fixtures/crash-consumer-cli.ts"),
        ...pushArguments(wiki, batch),
        "--json",
      ],
      {
        cwd: root,
        env: {
          ...process.env,
          XDG_STATE_HOME: stateHome,
          HOME: stateHome,
          FIXTURE_CRASH_AT: crashAt ?? "never",
        },
        stdout: "pipe",
        stderr: "pipe",
        timeout: 10_000,
        killSignal: "SIGKILL",
      },
    );
    const stdout = ran.stdout.toString();
    return {
      killed: ran.signalCode === "SIGKILL",
      exitCode: ran.exitCode,
      result:
        stdout.trim() === ""
          ? null
          : parseJsonRecord(
              JSON.stringify(parseJsonRecord(stdout, "envelope")["result"]),
              "result",
            ),
    };
  }

  function stored() {
    const path = storePathIn(stateHome, firstStoreId);
    return existsSync(path) && Bun.file(path).size > 0
      ? storedIn(stateHome)
      : null;
  }

  async function journalView() {
    const report = journal.report();
    const unfinished = report.ok ? report.unfinished : [];
    for (const entry of unfinished) seenOperations.add(entry.operationId);
    for (const receipt of stored()?.receipts ?? [])
      seenOperations.add(receipt.operationId);
    const statuses: Record<string, string> = {};
    for (const operationId of seenOperations) {
      const history = await journal.history(operationId);
      statuses[operationId] = history.ok
        ? history.history.status
        : history.reason;
    }
    return { open: unfinished.map((entry) => entry.operationId), statuses };
  }

  async function invariantProblems(): Promise<string[]> {
    const problems: string[] = [];
    const contents = stored();
    const view = await journalView();
    const receipts = new Set(
      (contents?.receipts ?? []).map((receipt) => receipt.operationId),
    );
    for (const [operationId, status] of Object.entries(view.statuses))
      if (status === "completed" && !receipts.has(operationId))
        problems.push(
          `ConfirmedHasReceipt: ${operationId} is completed with no receipt`,
        );
    const lastByItem = new Map<string, string>();
    for (const revision of contents?.revisions ?? []) {
      if (lastByItem.get(revision.id) === revision.fingerprint)
        problems.push(
          `ReSendAddsNoRevision: ${revision.id} repeats a revision`,
        );
      lastByItem.set(revision.id, revision.fingerprint);
    }
    if (view.open.length > 1)
      problems.push(
        `AtMostOneOpenCase: ${String(view.open.length)} open cases`,
      );
    return problems;
  }

  function currentFingerprints(): Record<string, string> {
    return Object.fromEntries(
      (stored()?.items ?? []).map((item) => [item.id, item.fingerprint]),
    );
  }

  return { push, invariantProblems, currentFingerprints, journalView, stored };
}

type ReplayWorld = ReturnType<typeof replayWorld>;
type Step = { readonly batch: number; readonly crashes: readonly CrashPoint[] };

async function runReplayStep(
  world: ReplayWorld,
  step: Step,
  problems: string[],
): Promise<string> {
  const batch = batches[step.batch];
  for (const crashAt of step.crashes) {
    const crashed = world.push(batch, crashAt);
    if (!crashed.killed)
      problems.push(
        `Crash at ${crashAt} did not kill the push (exit ${String(crashed.exitCode)}).`,
      );
    problems.push(...(await world.invariantProblems()));
  }
  const replied = world.push(batch, null);
  if (replied.exitCode !== 0)
    problems.push(
      `Retry of batch ${String(step.batch + 1)} exited ${String(replied.exitCode)} with ${String(replied.result?.["causeCode"])}.`,
    );
  else if (
    JSON.stringify(world.currentFingerprints()) !==
    JSON.stringify(expectedFingerprints(batch))
  )
    problems.push(
      "ConfirmedMeansStored: the store's current items differ from the confirmed batch.",
    );
  problems.push(...(await world.invariantProblems()));
  const view = await world.journalView();
  const newest = (world.stored()?.receipts ?? []).at(-1)?.operationId ?? "";
  return view.statuses[newest] ?? "missing";
}

function checkFinishedCleanly(
  world: ReplayWorld,
  finalOpen: readonly string[],
  lastOperationStatus: string,
  problems: string[],
): void {
  if (
    JSON.stringify(world.currentFingerprints()) !==
    JSON.stringify(expectedFingerprints(batches[2]))
  )
    problems.push(
      "FinishedCleanly: the current revisions are not the last batch.",
    );
  if (lastOperationStatus !== "completed")
    problems.push(
      `FinishedCleanly: the last push is ${lastOperationStatus}, not completed.`,
    );
  if (finalOpen.length !== 0)
    problems.push(
      `FinishedCleanly: ${String(finalOpen.length)} cases still open.`,
    );
}

async function replay(steps: readonly Step[]) {
  const world = replayWorld();
  const problems: string[] = [];
  let lastOperationStatus = "none";
  for (const step of steps) {
    lastOperationStatus = await runReplayStep(world, step, problems);
  }
  const final = await world.journalView();
  checkFinishedCleanly(world, final.open, lastOperationStatus, problems);
  return {
    problems,
    statuses: Object.values(final.statuses).toSorted(),
    revisions: world.stored()?.revisions.length ?? 0,
    receipts: world.stored()?.receipts.length ?? 0,
  };
}

const expectedJournal: Readonly<
  Record<CrashPoint, readonly [readonly string[], number]>
> = {
  "case-open-nothing-saved": [
    ["closed", "completed", "completed", "completed"],
    3,
  ],
  "saved-not-confirmed": [["closed", "completed", "completed", "completed"], 4],
  "read-back-done-case-not-settled": [
    ["closed", "completed", "completed", "completed"],
    4,
  ],
  "confirmed-reply-on-its-way": [
    ["completed", "completed", "completed", "completed"],
    4,
  ],
};

const noCrash: readonly Step[] = [
  { batch: 0, crashes: [] },
  { batch: 1, crashes: [] },
  { batch: 2, crashes: [] },
];

function withCrashes(step: number, crashes: readonly CrashPoint[]): Step[] {
  return noCrash.map((entry, index) =>
    index === step ? { ...entry, crashes } : entry,
  );
}

describe("item-store statechart replay: batch 1, edited batch 2, batch 1 again", () => {
  test(
    "with no crash the five invariants hold and three revisions of the edited item are kept",
    async () => {
      expect(await replay(noCrash)).toEqual({
        problems: [],
        statuses: ["completed", "completed", "completed"],
        revisions: 4,
        receipts: 3,
      });
    },
    testTimeoutForCommands(3),
  );

  for (const crashAt of crashPoints)
    for (const step of [0, 1, 2])
      test(
        `a crash at "${crashAt}" during push ${String(step + 1)}, then a retry, keeps the five invariants`,
        async () => {
          const replayed = await replay(withCrashes(step, [crashAt]));
          expect(replayed.problems).toEqual([]);
          expect(replayed.revisions).toBe(4);
          expect<unknown>([replayed.statuses, replayed.receipts]).toEqual(
            expectedJournal[crashAt],
          );
        },
        testTimeoutForCommands(4),
      );

  test(
    "two crashes on one push (saved, then nothing saved) keep the five invariants",
    async () => {
      const replayed = await replay(
        withCrashes(1, ["saved-not-confirmed", "case-open-nothing-saved"]),
      );
      expect(replayed.problems).toEqual([]);
      expect(replayed.revisions).toBe(4);
    },
    testTimeoutForCommands(5),
  );
});

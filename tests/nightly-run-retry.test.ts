import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type FixtureProcessRun,
  root,
  runFixtureCliProcess,
  testTimeoutForCommands,
} from "./support/fixture-process.ts";
import { parseJsonRecord } from "./support/json.ts";
import {
  type NightlyRunFixture,
  type StoreRows,
  calendarBatchFile,
  chatBatchFile,
  logTextOf,
  nightlyBatchFiles,
  nightlyEndState,
  nightlyChildrenPerRun,
  nightlyRunFixture,
  notePathOf,
  runNightlyFixture,
  stepsOf,
  storeRowsOf,
} from "./support/nightly-run.ts";

const ownWordsBatch = join(
  root,
  "examples/ingestion/valid/reflection-own-words.json",
);

function exitCodeText(run: FixtureProcessRun): number | string {
  return run.kind === "exited" ? run.exitCode : run.kind;
}

function invalidBatchFile(folder: string): string {
  const path = join(folder, "invalid.json");
  writeFileSync(
    path,
    `${JSON.stringify({
      version: 1,
      source: "chat",
      window: { from: "2025-11-01T00:00:00Z", through: "2025-12-01T00:00:00Z" },
      records: ["person_ada"],
      items: [
        {
          id: "undeclared",
          kind: "no-such-kind",
          record: "person_ada",
          locator: "chat:undeclared",
          occurred: "2025-11-12T09:00:00Z",
          channel: "direct",
        },
      ],
    })}\n`,
    "utf8",
  );
  return path;
}

async function attendedPush(
  fixture: NightlyRunFixture,
  batchFile: string,
): Promise<FixtureProcessRun> {
  return await runFixtureCliProcess({
    script: "consumer-cli.ts",
    argv: [
      "ingestion-batch",
      "push",
      "--wiki",
      fixture.wiki,
      "--batch",
      batchFile,
      "--json",
    ],
    env: fixture.environment,
  });
}

function receiptCounts(rows: StoreRows) {
  return rows.receipts.map((receipt) => ({
    added: receipt.added,
    revised: receipt.revised,
  }));
}

describe("the nightly order example, run again and run after a failure", () => {
  test(
    "an own-words batch is skipped as needing the owner and stores no reflection, the other batch is stored and the run exits 0; pushed attended outside the run, the same batch is stored",
    async () => {
      const fixture = nightlyRunFixture([
        { recordId: "person_ada_example", name: "Ada Example" },
      ]);
      const result = await runNightlyFixture(fixture, {
        batchFiles: [chatBatchFile(fixture.folder), ownWordsBatch],
      });
      expect(
        exitCodeText(result.run),
        `${result.run.stderr}${result.run.stdout}`,
      ).toBe(0);
      expect(stepsOf(result)).toContainEqual({
        step: "push",
        subject: ownWordsBatch,
        outcome: { kind: "needs-owner", causeCode: "DOMAIN_OWNER_REQUIRED" },
      });
      const sources = storeRowsOf(fixture.stateHome).revisions.map(
        (row) => row.source,
      );
      expect(sources).toEqual(["chat", "chat"]);
      const attended = await attendedPush(fixture, ownWordsBatch);
      expect(
        exitCodeText(attended),
        `${attended.stderr}${attended.stdout}`,
      ).toBe(0);
      expect(
        storeRowsOf(fixture.stateHome).revisions.map((row) => row.source),
      ).toContain("reflection");
    },
    testTimeoutForCommands(nightlyChildrenPerRun + 1),
  );

  test(
    "a second run with nothing new changes no note, log or block byte and no item or revision, adds one empty receipt per batch and exits 0; a third run after one new batch stores it and rebuilds one brief",
    async () => {
      const fixture = nightlyRunFixture();
      const batchFiles = nightlyBatchFiles(fixture.folder);
      const first = await runNightlyFixture(fixture, { batchFiles });
      expect(
        exitCodeText(first.run),
        `${first.run.stderr}${first.run.stdout}`,
      ).toBe(0);
      const afterFirst = nightlyEndState(fixture);
      const receiptsBefore = receiptCounts(storeRowsOf(fixture.stateHome));
      const second = await runNightlyFixture(fixture, { batchFiles });
      expect(
        exitCodeText(second.run),
        `${second.run.stderr}${second.run.stdout}`,
      ).toBe(0);
      expect(nightlyEndState(fixture)).toEqual(afterFirst);
      expect(receiptCounts(storeRowsOf(fixture.stateHome))).toEqual([
        ...receiptsBefore,
        { added: 0, revised: 0 },
        { added: 0, revised: 0 },
      ]);
      const adaBefore = readFileSync(notePathOf(fixture.wiki, "ada-mercer"));
      const graceBefore = readFileSync(
        notePathOf(fixture.wiki, "grace-hopper"),
      );
      const later = calendarBatchFile(fixture.folder, "later.json", [
        {
          id: "cal-grace-2",
          record: "person_grace",
          occurred: "2026-05-18T09:00:00Z",
        },
      ]);
      const third = await runNightlyFixture(fixture, {
        batchFiles: [...batchFiles, later],
      });
      expect(
        exitCodeText(third.run),
        `${third.run.stderr}${third.run.stdout}`,
      ).toBe(0);
      expect(
        storeRowsOf(fixture.stateHome).revisions.map((row) => row.locator),
      ).toContain("calendar:cal-grace-2");
      expect(readFileSync(notePathOf(fixture.wiki, "ada-mercer"))).toEqual(
        adaBefore,
      );
      expect(
        readFileSync(notePathOf(fixture.wiki, "grace-hopper")),
      ).not.toEqual(graceBefore);
    },
    testTimeoutForCommands(3 * nightlyChildrenPerRun),
  );

  test(
    "with the second batch invalid the first is stored, the second is refused with its findings, the later steps still run, line 2 is the refused push's repair text and the run exits 1; the valid pair exits 0",
    async () => {
      const fixture = nightlyRunFixture();
      const invalid = invalidBatchFile(fixture.folder);
      const result = await runNightlyFixture(fixture, {
        batchFiles: [chatBatchFile(fixture.folder), invalid],
      });
      expect(
        exitCodeText(result.run),
        `${result.run.stderr}${result.run.stdout}`,
      ).toBe(1);
      expect(
        storeRowsOf(fixture.stateHome).revisions.map((row) => row.locator),
      ).toEqual(["chat:ada-1", "chat:grace-1"]);
      const direct = await attendedPush(nightlyRunFixture(), invalid);
      const message = String(
        parseJsonRecord(direct.stdout, "push stdout")["message"],
      );
      expect(message).toContain("undeclared-kind");
      expect(result.lines[0]).toStartWith("Problems: ");
      expect(result.lines.slice(1)).toEqual([`push: ${message}`]);
      expect(
        stepsOf(result).map((step) => [step.step, step.outcome.kind]),
      ).toEqual([
        ["self-test", "needs-owner"],
        ["push", "completed"],
        ["push", "refused"],
        ["read-uncited", "completed"],
        ["append", "completed"],
        ["append", "completed"],
        ["append", "needs-owner"],
        ["refresh", "completed"],
        ["check", "completed"],
        ["check", "completed"],
      ]);
      expect(logTextOf(fixture.wiki)).toContain("chat:ada-1");
      const valid = nightlyRunFixture();
      const pair = await runNightlyFixture(valid, {
        batchFiles: nightlyBatchFiles(valid.folder),
      });
      expect(
        exitCodeText(pair.run),
        `${pair.run.stderr}${pair.run.stdout}`,
      ).toBe(0);
    },
    testTimeoutForCommands(2 * nightlyChildrenPerRun + 1),
  );

  test.each(["append", "push"] as const)(
    "a run stopped after %s, then a full run, ends in the same items, revisions, log rows and notes as one unbroken run on a twin fixture, with one receipt per pushed batch per run",
    async (step) => {
      const broken = nightlyRunFixture();
      const brokenBatches = nightlyBatchFiles(broken.folder);
      const stopped = await runNightlyFixture(broken, {
        batchFiles: brokenBatches,
        argv: ["--stop-after", step],
      });
      expect(stopped.lines).toEqual([
        `No morning line: the run stopped after ${step}.`,
      ]);
      expect(
        exitCodeText(stopped.run),
        `${stopped.run.stderr}${stopped.run.stdout}`,
      ).toBe(1);
      const resumed = await runNightlyFixture(broken, {
        batchFiles: brokenBatches,
      });
      expect(
        exitCodeText(resumed.run),
        `${resumed.run.stderr}${resumed.run.stdout}`,
      ).toBe(0);
      const unbroken = nightlyRunFixture();
      const whole = await runNightlyFixture(unbroken, {
        batchFiles: nightlyBatchFiles(unbroken.folder),
      });
      expect(
        exitCodeText(whole.run),
        `${whole.run.stderr}${whole.run.stdout}`,
      ).toBe(0);
      expect(nightlyEndState(broken)).toEqual(nightlyEndState(unbroken));
      expect(storeRowsOf(broken.stateHome).receipts).toHaveLength(4);
      expect(storeRowsOf(unbroken.stateHome).receipts).toHaveLength(2);
    },
    testTimeoutForCommands(3 * nightlyChildrenPerRun),
  );

  test(
    "with XDG_STATE_HOME unset and HOME relative the run prints the state folder refusal after the morning line and exits 1; with XDG_STATE_HOME set it exits 0",
    async () => {
      const fixture = nightlyRunFixture();
      const withoutStateHome = Object.fromEntries(
        Object.entries(fixture.environment).filter(
          ([name]) => name !== "XDG_STATE_HOME",
        ),
      );
      const result = await runNightlyFixture(fixture, {
        batchFiles: nightlyBatchFiles(fixture.folder),
        environment: { ...withoutStateHome, HOME: "relative-home" },
      });
      expect(
        exitCodeText(result.run),
        `${result.run.stderr}${result.run.stdout}`,
      ).toBe(1);
      expect(result.lines[0]).toStartWith("Problems: ");
      expect(result.lines.slice(1).join("\n")).toContain(
        "The state folder cannot be resolved",
      );
      const set = await runNightlyFixture(fixture, {
        batchFiles: nightlyBatchFiles(fixture.folder),
      });
      expect(exitCodeText(set.run), `${set.run.stderr}${set.run.stdout}`).toBe(
        0,
      );
    },
    testTimeoutForCommands(2 * nightlyChildrenPerRun),
  );
});

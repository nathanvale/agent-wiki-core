import { describe, expect, test } from "bun:test";
import { fixtureProcessRunOf } from "./support/fixture-process.ts";
import {
  endedProcessOf,
  parseProcessEnvelope,
  processEnding,
} from "./support/ingestion-wiki.ts";

const whole = { text: "ok", truncated: false } as const;
const cut = { text: "partial", truncated: true } as const;

describe("settling a fixture process whose output passed the capture limit", () => {
  test("a clean exit with whole output is an exited run", () => {
    expect(
      fixtureProcessRunOf({
        label: "Probe",
        timeout: null,
        signalCode: null,
        exitCode: 0,
        stdout: whole,
        stderr: { text: "", truncated: false },
      }),
    ).toEqual({ kind: "exited", exitCode: 0, stdout: "ok", stderr: "" });
  });

  test("an ending with neither an exit code nor a signal is refused, naming the process", () => {
    expect(() =>
      fixtureProcessRunOf({
        label: "Probe",
        timeout: null,
        signalCode: null,
        exitCode: null,
        stdout: whole,
        stderr: whole,
      }),
    ).toThrow(
      "Probe ended with neither an exit code nor a signal. Repair: check the pinned Bun's Subprocess exitCode and signalCode, then rerun bun run test tests/fixture-process.test.ts.",
    );
  });

  test.each([
    { stdout: cut, stderr: whole, streams: "stdout" },
    { stdout: whole, stderr: cut, streams: "stderr" },
    { stdout: cut, stderr: cut, streams: "stdout and stderr" },
  ])(
    "truncated $streams is refused, naming the stream, the limit and a Repair",
    ({ stdout, stderr, streams }) => {
      expect(() =>
        fixtureProcessRunOf({
          label: "Probe",
          timeout: null,
          signalCode: null,
          exitCode: 0,
          stdout,
          stderr,
        }),
      ).toThrow(
        `Probe ${streams} passed the 1000000-byte capture limit. Repair: reduce what the command writes, or raise captureByteLimit in tests/support/process-output.ts.`,
      );
    },
  );
});

const endingSeed = 419_001;

function endingCases(seed: number) {
  let state = seed >>> 0;
  const nextWord = (): string => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    return `cause-${state.toString(36)}`;
  };
  const exitCodes = [0, 1, 3, null] as const;
  const signalCodes = [null, "SIGKILL", "SIGTERM"] as const;
  const stdouts = ["", "not json", '{"half":', "[]"] as const;
  return exitCodes.flatMap((exitCode) =>
    signalCodes.flatMap((signalCode) =>
      stdouts.map((stdout) => ({
        exitCode,
        signalCode,
        stdout,
        stderr: `${nextWord()} ${nextWord()}\n`,
      })),
    ),
  );
}

describe("a fixture process whose output cannot be read names how it ended", () => {
  test(`generated endings (seed ${String(endingSeed)}): an unreadable envelope names the exit code, the signal and the stderr`, () => {
    const cases = endingCases(endingSeed);
    expect(cases).toHaveLength(48);
    for (const run of cases) {
      expect(() => parseProcessEnvelope(run)).toThrow(
        `fixture CLI stdout (exit code ${String(run.exitCode)}, signal ${run.signalCode ?? "none"}, stderr: ${run.stderr.trim()})`,
      );
    }
  });

  test("an empty stderr is named as empty rather than left blank", () => {
    expect(() =>
      parseProcessEnvelope({
        exitCode: 1,
        signalCode: null,
        stdout: "",
        stderr: "",
      }),
    ).toThrow("(exit code 1, signal none, stderr: (empty))");
  });

  test("a failed exit-code assertion on a process ending prints its stderr", () => {
    const run = {
      exitCode: 1,
      signalCode: null,
      stdout: "",
      stderr: "store is busy\n",
    };
    expect(() =>
      expect(processEnding(run)).toMatchObject({ exitCode: 3 }),
    ).toThrow("store is busy");
  });

  test("a failed exit-code assertion on a process ending prints the cause code of a JSON envelope too long for the matcher to show whole", () => {
    const stdout = `${JSON.stringify({
      contractVersion: "3.0.0",
      message:
        "The item store cannot be used: the store is busy. Repair: wait for the running write to finish, or run state report to inspect it.",
      result: {
        causeCode: "DOMAIN_INGESTION_UNAVAILABLE",
        transactionState: "unchanged",
        nextSteps: Array.from(
          { length: 20 },
          (_, index) => `step ${String(index)}: run state report`,
        ),
        sourceRecords: Array.from({ length: 20 }, (_, index) => ({
          sourceId: `chat-${String(index)}`,
          storedRecords: 0,
        })),
        countsComplete: true,
        closed: true,
      },
    })}\n`;
    expect(stdout.length).toBeGreaterThan(1_200);
    expect(() =>
      expect(
        processEnding({
          exitCode: 3,
          signalCode: null,
          stdout,
          stderr: "paused before transaction\n",
        }),
      ).toMatchObject({ exitCode: 0, signalCode: null }),
    ).toThrow('"causeCode": "DOMAIN_INGESTION_UNAVAILABLE"');
  });

  test("a failed exit-code assertion on a process ending prints a short JSON stdout that is not an envelope", () => {
    expect(() =>
      expect(
        processEnding({
          exitCode: 1,
          signalCode: null,
          stdout:
            '{"ok":false,"operationId":"op-busy-writer","busy":false,"code":"store-error","durationMilliseconds":4}\n',
          stderr: "",
        }),
      ).toMatchObject({ exitCode: 3, signalCode: null, causeCode: null }),
    ).toThrow('"code":"store-error"');
  });

  test("a signalled fixture run keeps its signal and has no exit code", () => {
    expect(
      endedProcessOf({
        kind: "signalled",
        signalCode: "SIGKILL",
        stdout: "",
        stderr: "killed",
      }),
    ).toEqual({
      exitCode: null,
      signalCode: "SIGKILL",
      stdout: "",
      stderr: "killed",
    });
  });

  test("a timed-out fixture run is refused, naming its stderr", () => {
    expect(() =>
      endedProcessOf({
        kind: "timed-out",
        holder: "child",
        timeoutMilliseconds: 150,
        stdout: "",
        stderr: "still waiting",
      }),
    ).toThrow(
      "Fixture process timed out after 150 ms while still running, so its whole process group was stopped. Repair: find the wait it never left, or raise its timeoutMilliseconds. stderr: still waiting",
    );
  });
});

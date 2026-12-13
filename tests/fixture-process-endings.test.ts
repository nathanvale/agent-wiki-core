import { describe, expect, test } from "bun:test";
import {
  captureProcess,
  runProcess,
  startProcess,
} from "./support/fixture-process.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

function shellCommand(script: string, timeoutMilliseconds: number) {
  return {
    command: ["/bin/sh", "-c", script],
    label: "Probe shell",
    env: process.env,
    timeoutMilliseconds,
  } as const;
}

describe("a paused child that writes past the capture limit before its barrier is stopped and refused", () => {
  test(
    "the refusal names the capture limit, the barrier and the stream, at the cap rather than at the timeout",
    async () => {
      const running = startProcess(
        shellCommand("head -c 1000001 /dev/zero >&2; sleep 600", 60_000),
      );
      const failure = await running.untilStderr("paused").then(
        () => "reached",
        (error: unknown) =>
          error instanceof Error ? error.message : String(error),
      );
      expect(failure).toBe(
        'Probe shell passed the 1000000-byte capture limit before "paused". Repair: reduce what it writes to stderr before its pause point, or raise captureByteLimit in tests/support/process-output.ts.',
      );
    },
    testTimeoutForCommands(1),
  );
});

const endingsSeed = 793_669;
const generatedSignals = ["SIGKILL", "SIGTERM", "SIGHUP", "SIGUSR1"] as const;

function generatedEndings(seed: number, count: number) {
  let state = seed >>> 0;
  const next = (): number => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    return state;
  };
  return Array.from({ length: count }, (_, index) => {
    const pick = next();
    if (index % 3 === 2) {
      const signalCode =
        generatedSignals[pick % generatedSignals.length] ?? "SIGKILL";
      return {
        script: `echo out-${String(index)}; echo err-${String(index)} >&2; kill -${signalCode.slice(3)} $$`,
        expected: {
          kind: "signalled",
          signalCode,
          stdout: `out-${String(index)}\n`,
          stderr: `err-${String(index)}\n`,
        },
      } as const;
    }
    const exitCode = pick % 126;
    return {
      script: `echo out-${String(index)}; echo err-${String(index)} >&2; exit ${String(exitCode)}`,
      expected: {
        kind: "exited",
        exitCode,
        stdout: `out-${String(index)}\n`,
        stderr: `err-${String(index)}\n`,
      },
    } as const;
  });
}

describe("every way a child ends reads the same through each fixture process form", () => {
  test(
    `generated endings (seed ${String(endingsSeed)}): captureProcess, runProcess and startProcess report each exit code or signal with the child's whole output`,
    async () => {
      const endings = generatedEndings(endingsSeed, 12);
      expect(
        endings.filter((ending) => ending.expected.kind === "signalled"),
      ).toHaveLength(4);
      for (const { script, expected } of endings) {
        const command = shellCommand(script, 5_000);
        const running = startProcess(command);
        await running.send("");
        expect(
          {
            captured: captureProcess(command),
            ran: await runProcess(command),
            started: await running.ending(),
          },
          script,
        ).toEqual({ captured: expected, ran: expected, started: expected });
      }
    },
    testTimeoutForCommands(4),
  );
});

describe("a start that cannot spawn its child", () => {
  test(
    "throws at once and leaves no timer armed, so nothing fires while a later child runs past its limit",
    async () => {
      const missing = "/no/such/fixture-executable";
      const failure = (() => {
        try {
          startProcess({
            command: [missing],
            label: "Missing executable",
            env: process.env,
            timeoutMilliseconds: 1,
          });
          return "started";
        } catch (error) {
          return error instanceof Error ? error.constructor.name : "thrown";
        }
      })();
      const later = await runProcess(shellCommand("sleep 0.2", 5_000));
      expect({ failure, later }).toEqual({
        failure: "Error",
        later: { kind: "exited", exitCode: 0, stdout: "", stderr: "" },
      });
    },
    testTimeoutForCommands(1),
  );
});

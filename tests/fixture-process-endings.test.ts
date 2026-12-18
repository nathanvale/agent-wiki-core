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
        'Probe shell before "paused" failed while reading stderr: it passed the 1000000-byte output limit, so the child was stopped. Repair: make the child write less, or raise outputLimitBytes. Repair: rerun; if it repeats, check what holds or closes the child\'s pipes.',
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

describe("a paused child's stderr is read whole up to its barrier", () => {
  test(
    "a character split across two writes reads back whole, so a barrier that holds it is reached",
    async () => {
      const running = startProcess(
        shellCommand(
          "printf '\\303' >&2; sleep 0.2; printf '\\251 paused\\n' >&2; read line",
          10_000,
        ),
      );
      try {
        expect(await running.untilStderr("é paused")).toBe("é paused\n");
      } finally {
        await running.stop();
      }
    },
    testTimeoutForCommands(1),
  );

  test(
    "a barrier whose last byte is exactly the 1,000,000th is reached with all 1,000,000 bytes",
    async () => {
      const running = startProcess(
        shellCommand(
          "head -c 999994 /dev/zero | tr '\\0' a >&2; printf paused >&2; read line",
          10_000,
        ),
      );
      try {
        const text = await running.untilStderr("paused");
        expect({
          bytes: text.length,
          endsWithBarrier: text.endsWith("paused"),
        }).toEqual({ bytes: 1_000_000, endsWithBarrier: true });
      } finally {
        await running.stop();
      }
    },
    testTimeoutForCommands(1),
  );
});

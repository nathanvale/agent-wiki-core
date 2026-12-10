import { describe, expect, test } from "bun:test";
import { fixtureProcessRunOf } from "./support/fixture-process.ts";

const whole = { text: "ok", truncated: false } as const;
const cut = { text: "partial", truncated: true } as const;

describe("settling a fixture process whose output passed the capture limit", () => {
  test("a clean exit with whole output is an exited run", () => {
    expect(
      fixtureProcessRunOf({
        timedOut: false,
        signalCode: null,
        exitCode: 0,
        stdout: whole,
        stderr: { text: "", truncated: false },
      }),
    ).toEqual({ kind: "exited", exitCode: 0, stdout: "ok", stderr: "" });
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
          timedOut: false,
          signalCode: null,
          exitCode: 0,
          stdout,
          stderr,
        }),
      ).toThrow(
        `Fixture process output passed the 1000000-byte capture limit on ${streams}. Repair: reduce the command's output, or raise fixtureOutputByteLimit in tests/support/fixture-process.ts.`,
      );
    },
  );
});

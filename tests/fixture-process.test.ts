import { describe, expect, test } from "bun:test";
import {
  fixtureProcessRunOf,
  readUntilBarrier,
} from "./support/fixture-process.ts";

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

function streamOf(chunks: readonly string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

async function barrierRefusal(
  chunks: readonly string[],
  barrier: string,
): Promise<string | null> {
  return readUntilBarrier(streamOf(chunks), barrier).then(
    () => null,
    (error: unknown) =>
      error instanceof Error ? error.message : String(error),
  );
}

describe("reading a paused fixture process up to its barrier", () => {
  test("stderr that reaches the barrier returns everything read so far", async () => {
    expect(
      await readUntilBarrier(streamOf(["warming up\n", "paused\n"]), "paused"),
    ).toBe("warming up\npaused\n");
  });

  test("a fixture that ends before the barrier is refused with a Repair and the stderr it wrote", async () => {
    expect(await barrierRefusal(["boom\n"], "paused in transaction")).toBe(
      'Fixture process ended before "paused in transaction". Repair: check that FIXTURE_PAUSE_AT names a pause point that tests/fixtures/crash-consumer-cli.ts still writes "paused in transaction" for, or raise timeoutMilliseconds if it was still running; stderr so far: boom\n',
    );
  });

  test("a fixture that writes past the capture limit before the barrier is refused with a Repair", async () => {
    expect(await barrierRefusal(["x".repeat(1_000_001)], "paused")).toBe(
      'Fixture process passed the 1000000-byte capture limit before "paused". Repair: reduce what the fixture writes to stderr before its pause point, or raise fixtureOutputByteLimit in tests/support/fixture-process.ts.',
    );
  });
});

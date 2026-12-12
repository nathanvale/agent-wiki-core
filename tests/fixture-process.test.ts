import { describe, expect, test } from "bun:test";
import {
  readCappedText,
  readCapturedText,
  readToBarrier,
} from "./support/process-output.ts";
import {
  fixtureProcessRunOf,
  readUntilBarrier,
} from "./support/fixture-process.ts";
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

function streamOf(chunks: readonly string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

function pauseAt(barrier: string) {
  return {
    barrier,
    label: "Paused fixture",
    giveUp: new AbortController().signal,
    howEnded: async () => await Promise.resolve("exit code 1"),
  } as const;
}

async function barrierRefusal(
  chunks: readonly string[],
  barrier: string,
): Promise<string | null> {
  return readUntilBarrier(streamOf(chunks), pauseAt(barrier)).then(
    () => null,
    (error: unknown) =>
      error instanceof Error ? error.message : String(error),
  );
}

describe("reading a paused fixture process up to its barrier", () => {
  test("stderr that reaches the barrier returns everything read so far", async () => {
    const before = await readUntilBarrier(
      streamOf(["warming up\n", "paused\n"]),
      pauseAt("paused"),
    );
    expect(new TextDecoder().decode(before)).toBe("warming up\npaused\n");
  });

  test("a fixture that ends before the barrier is refused with a Repair and the stderr it wrote", async () => {
    expect(await barrierRefusal(["boom\n"], "paused in transaction")).toBe(
      'Paused fixture ended (exit code 1) before "paused in transaction". Repair: read its stderr below for what ended it, check that it still writes "paused in transaction" at its pause point (for tests/fixtures/crash-consumer-cli.ts, that FIXTURE_PAUSE_AT names one), or raise timeoutMilliseconds if it was still running; stderr so far: boom\n',
    );
  });

  test("a read whose stream never closes ends when the caller gives up", async () => {
    const giveUp = new AbortController();
    const open = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("still starting\n"));
      },
    });
    const read = readToBarrier(open, {
      barrier: "paused",
      maxBytes: 1_000,
      giveUp: giveUp.signal,
    });
    giveUp.abort();
    expect(await read).toEqual({ kind: "ended", text: "still starting\n" });
  });

  test("a fixture that writes past the capture limit before the barrier is refused with a Repair", async () => {
    expect(await barrierRefusal(["x".repeat(1_000_001)], "paused")).toBe(
      'Paused fixture passed the 1000000-byte capture limit before "paused". Repair: reduce what it writes to stderr before its pause point, or raise captureByteLimit in tests/support/process-output.ts.',
    );
  });
});

function byteStreamOf(
  chunks: readonly Uint8Array[],
): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}

const mixedWidthText = "a£€😀b£";

function wholeCharacterPrefix(text: string, maxBytes: number): string {
  let kept = "";
  for (const character of Array.from(text)) {
    if (new TextEncoder().encode(kept + character).byteLength > maxBytes) {
      break;
    }
    kept += character;
  }
  return kept;
}

describe("capturing child output on whole UTF-8 characters under a byte cap", () => {
  test(`every cap and every chunk split of "${mixedWidthText}" keeps the longest whole-character prefix and says whether it cut`, async () => {
    const bytes = new TextEncoder().encode(mixedWidthText);
    for (let maxBytes = 0; maxBytes <= bytes.byteLength; maxBytes += 1) {
      for (let split = 0; split <= bytes.byteLength; split += 1) {
        const captured = await readCappedText(
          byteStreamOf([bytes.subarray(0, split), bytes.subarray(split)]),
          { maxBytes },
        );
        const label = `cap ${String(maxBytes)}, split ${String(split)}`;
        expect(captured, label).toEqual({
          text: wholeCharacterPrefix(mixedWidthText, maxBytes),
          truncated: maxBytes < bytes.byteLength,
        });
      }
    }
  });

  test("a capture of exactly 1,000,000 bytes reads whole, and one more byte is refused naming its label and a Repair", async () => {
    const atLimit = new Uint8Array(1_000_000).fill(0x78);
    expect(
      await readCapturedText(byteStreamOf([atLimit]), {
        label: "Probe stdout",
      }),
    ).toBe("x".repeat(1_000_000));

    const refusal = await readCapturedText(
      byteStreamOf([atLimit, new Uint8Array([0x78])]),
      { label: "Probe stdout" },
    ).then(
      () => null,
      (error: unknown) =>
        error instanceof Error ? error.message : String(error),
    );
    expect(refusal).toBe(
      "Probe stdout passed the 1000000-byte capture limit. Repair: reduce what the command writes, or raise captureByteLimit in tests/support/process-output.ts.",
    );
  });

  test("a pause barrier whose last byte is exactly the 1,000,000th is reached, and one byte more is over the limit", async () => {
    const barrier = "paused before rename";
    const barrierBytes = new TextEncoder().encode(barrier);
    const filler = (length: number) => new Uint8Array(length).fill(0x78);

    const atLimit = await readToBarrier(
      byteStreamOf([filler(1_000_000 - barrierBytes.byteLength), barrierBytes]),
      { barrier, maxBytes: 1_000_000, giveUp: new AbortController().signal },
    );
    expect(atLimit.kind).toBe("reached");
    expect(atLimit.kind === "reached" ? atLimit.bytes.byteLength : 0).toBe(
      1_000_000,
    );

    const overLimit = await readToBarrier(
      byteStreamOf([filler(1_000_001 - barrierBytes.byteLength), barrierBytes]),
      { barrier, maxBytes: 1_000_000, giveUp: new AbortController().signal },
    );
    expect(overLimit).toEqual({ kind: "over-limit" });
  });

  test("a character split across the barrier chunk reads back whole once the rest of the stream is read", async () => {
    const bytes = new TextEncoder().encode("paused é then more");
    const accentStart = new TextEncoder().encode("paused ").byteLength;
    const stream = byteStreamOf([
      bytes.subarray(0, accentStart + 1),
      bytes.subarray(accentStart + 1),
    ]);

    const before = await readUntilBarrier(stream, pauseAt("paused"));
    const captured = await readCappedText(stream, {
      maxBytes: 1_000,
      before,
    });
    expect(captured).toEqual({ text: "paused é then more", truncated: false });
  });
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

import { describe, expect, test } from "bun:test";
import { chmodSync, closeSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runPartyKeyPrompt } from "../examples/ingestion/party-key-prompt.ts";
import { readPartyKeySecretFromFile } from "../examples/ingestion/party-key-secret.ts";
import { expectNoLeak } from "./support/output-checks.ts";
import { testFolder } from "./support/test-folder.ts";

const repoRoot = join(import.meta.dir, "..");
const promptScriptPath = join(
  repoRoot,
  "examples",
  "ingestion",
  "party-key-prompt.ts",
);
const verifyHelperScriptPath = join(
  repoRoot,
  "scripts",
  "verify-party-key-example.ts",
);
const fixedSecretHex =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const expectedPhoneKey =
  "pk1_a8a5b75c2d3dc6cae384eef0b5ded56ee3f676225998b093393190e74d240810";

function hexToBytesOracle(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

function withSecretFolder(
  run: (folder: string) => Promise<void> | void,
): Promise<void> {
  const folder = testFolder("party-key-refusal-");
  return Promise.resolve()
    .then(() => run(folder))
    .finally(() => {
      rmSync(folder, { recursive: true, force: true });
    });
}

async function runScriptClosedStdin(
  scriptPath: string,
  args: readonly string[],
  timeoutMilliseconds = 2_000,
): Promise<{
  readonly exitCode: number | null;
  readonly signalCode: NodeJS.Signals | number | null;
  readonly stdout: string;
  readonly stderr: string;
}> {
  const child = Bun.spawn([process.execPath, "run", scriptPath, ...args], {
    cwd: repoRoot,
    env: { ...process.env },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  let timedOut = false;
  const timeoutHandle = setTimeout(
    () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      timedOut = true;
      child.kill("SIGKILL");
    },
    Math.min(timeoutMilliseconds, 2_147_483_647),
  );
  try {
    const [stdout, stderr] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    if (timedOut) {
      throw new Error(
        `Script timed out after ${String(timeoutMilliseconds)} ms: ${scriptPath}`,
      );
    }
    return {
      exitCode: child.exitCode,
      signalCode: child.signalCode,
      stdout,
      stderr,
    };
  } finally {
    clearTimeout(timeoutHandle);
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await child.exited;
    }
  }
}

describe("spec H check 9: example party key refusals fail closed with cause and repair", () => {
  test("refuses malformed calling codes before reading the handle while accepting +61", async () => {
    const secretBytes = hexToBytesOracle(fixedSecretHex);
    const localHandle = "0400 000 001";

    let okStdout = "";
    let okStderr = "";
    const okExit = await runPartyKeyPrompt({
      kind: "phone",
      defaultCallingCode: "+61",
      readSecret: () => ({ ok: true, secret: secretBytes }),
      readHandle: () => Promise.resolve(localHandle),
      writeStdout: (text) => {
        okStdout += text;
      },
      writeStderr: (text) => {
        okStderr += text;
      },
    });
    expect(okExit).toBe(0);
    expect(okStdout).toBe(`${expectedPhoneKey}\n`);
    expect(okStderr).toBe("");

    const badCallingCodes = ["+", "61", "+61a", "++61", "+ 61", " "];
    for (const badCode of badCallingCodes) {
      let stdout = "";
      let stderr = "";
      let readHandleCalled = false;
      const exitCode = await runPartyKeyPrompt({
        kind: "phone",
        defaultCallingCode: badCode,
        readSecret: () => ({ ok: true, secret: secretBytes }),
        readHandle: () => {
          readHandleCalled = true;
          return Promise.resolve("0412345678");
        },
        writeStdout: (text) => {
          stdout += text;
        },
        writeStderr: (text) => {
          stderr += text;
        },
      });

      expect(exitCode).toBe(1);
      expect(readHandleCalled).toBe(false);
      expect(stdout).toBe("");
      expect(stderr.toLowerCase()).toContain("calling code");
      expect(stderr).toContain("Repair:");
      expectNoLeak(stdout, ["0412345678", fixedSecretHex], {
        context: `malformed calling code stdout (${badCode})`,
      });
      expectNoLeak(stderr, ["0412345678", fixedSecretHex], {
        context: `malformed calling code stderr (${badCode})`,
      });
    }
  });

  test("refuses closed standard input without hanging and prints cause and repair", async () => {
    await withSecretFolder(async (folder) => {
      const secretPath = join(folder, "secret.hex");
      writeFileSync(secretPath, `${fixedSecretHex}\n`, { mode: 0o600 });
      chmodSync(secretPath, 0o600);

      const run = await runScriptClosedStdin(
        promptScriptPath,
        ["email", "--secret-file", secretPath],
        2_000,
      );

      expect(run.signalCode).toBeNull();
      expect(run.exitCode).toBe(1);
      expect(run.stdout).toBe("");
      expect(run.stderr.toLowerCase()).toContain("closed");
      expect(run.stderr).toContain("Repair:");
      expectNoLeak(run.stdout, [fixedSecretHex], {
        context: "closed stdin stdout",
      });
      expectNoLeak(run.stderr, [fixedSecretHex], {
        context: "closed stdin stderr",
      });
    });
  });

  test("refuses invalid prompt CLI arguments with cause, repair, usage and exit 2 without echoing handles", async () => {
    const cases: readonly {
      readonly label: string;
      readonly argv: readonly string[];
      readonly expectedCause: string;
      readonly forbidden: readonly string[];
    }[] = [
      {
        label: "missing kind",
        argv: [],
        expectedCause: "handle kind",
        forbidden: [fixedSecretHex],
      },
      {
        label: "invalid kind carrying a handle",
        argv: ["ada@example.com"],
        expectedCause: "handle kind",
        forbidden: ["ada@example.com", fixedSecretHex],
      },
      {
        label: "unknown flag",
        argv: ["email", "--bogus", "ada@example.com"],
        expectedCause: "--bogus",
        forbidden: ["ada@example.com", fixedSecretHex],
      },
      {
        label: "missing flag value",
        argv: ["email", "--calling-code"],
        expectedCause: "--calling-code",
        forbidden: [fixedSecretHex],
      },
      {
        label: "unexpected positional handle",
        argv: ["email", "ada@example.com"],
        expectedCause: "positional",
        forbidden: ["ada@example.com", fixedSecretHex],
      },
    ];

    for (const testCase of cases) {
      const run = await runScriptClosedStdin(
        promptScriptPath,
        testCase.argv,
        2_000,
      );

      expect(run.signalCode).toBeNull();
      expect(run.exitCode).toBe(2);
      expect(run.stdout).toBe("");
      expect(run.stderr.toLowerCase()).toContain(testCase.expectedCause);
      expect(run.stderr).toContain("Repair:");
      expect(run.stderr).toContain("Usage: party-key-prompt.ts");
      expectNoLeak(run.stdout, testCase.forbidden, {
        context: `prompt usage stdout (${testCase.label})`,
      });
      expectNoLeak(run.stderr, testCase.forbidden, {
        context: `prompt usage stderr (${testCase.label})`,
      });
    }
  });

  test("catches post-open filesystem read errors as unreadable and closes the descriptor", async () => {
    await withSecretFolder(async (folder) => {
      const secretPath = join(folder, "secret.hex");
      writeFileSync(secretPath, `${fixedSecretHex}\n`, { mode: 0o600 });
      chmodSync(secretPath, 0o600);

      const errorMessage = `EIO reading ${secretPath} (${fixedSecretHex})`;
      const failingRead = (): number => {
        const error: NodeJS.ErrnoException = new Error(errorMessage);
        error.code = "EIO";
        throw error;
      };
      let closedFd: number | null = null;
      const trackingClose = (fd: number): void => {
        closedFd = fd;
        closeSync(fd);
      };

      const outcome = readPartyKeySecretFromFile(secretPath, {
        readSync: failingRead,
        closeSync: trackingClose,
      });

      expect(outcome).toEqual({ ok: false, reason: "unreadable" });
      expect(closedFd).not.toBeNull();
      expectNoLeak(JSON.stringify(outcome), [errorMessage, fixedSecretHex], {
        context: "post-open EIO outcome",
      });

      let stdout = "";
      let stderr = "";
      const exitCode = await runPartyKeyPrompt({
        kind: "email",
        readSecret: () =>
          readPartyKeySecretFromFile(secretPath, {
            readSync: failingRead,
            closeSync: trackingClose,
          }),
        readHandle: () => Promise.resolve("ada@example.com"),
        writeStdout: (text) => {
          stdout += text;
        },
        writeStderr: (text) => {
          stderr += text;
        },
      });

      expect(exitCode).toBe(1);
      expect(stdout).toBe("");
      expect(stderr).toContain("unreadable");
      expect(stderr).toContain("Repair:");
      expectNoLeak(stdout, ["ada@example.com", fixedSecretHex], {
        context: "post-open EIO prompt stdout",
      });
      expectNoLeak(stderr, ["ada@example.com", errorMessage, fixedSecretHex], {
        context: "post-open EIO prompt stderr",
      });
    });
  });

  test("refuses excess arguments in verify helper before reading the secret", async () => {
    await withSecretFolder(async (folder) => {
      const secretPath = join(folder, "secret.hex");
      writeFileSync(secretPath, `${fixedSecretHex}\n`, { mode: 0o600 });
      chmodSync(secretPath, 0o600);
      const missingPath = join(folder, "absent.hex");

      for (const [label, path] of [
        ["valid secret", secretPath],
        ["missing secret", missingPath],
      ] as const) {
        const run = await runScriptClosedStdin(
          verifyHelperScriptPath,
          [path, "phone", "0400000001", "+61", "extra-arg-token"],
          2_000,
        );

        expect(run.signalCode).toBeNull();
        expect(run.exitCode).toBe(2);
        expect(run.stdout).toBe("");
        expect(run.stderr.toLowerCase()).toContain("too many arguments");
        expect(run.stderr).toContain("Repair:");
        expectNoLeak(
          run.stdout,
          ["0400000001", fixedSecretHex, "extra-arg-token"],
          { context: `verify helper excess args stdout (${label})` },
        );
        expectNoLeak(
          run.stderr,
          ["0400000001", fixedSecretHex, "extra-arg-token"],
          { context: `verify helper excess args stderr (${label})` },
        );
      }
    });
  });

  test("refuses missing arguments in verify helper with cause, repair, usage and exit 2", async () => {
    const cases: readonly {
      readonly label: string;
      readonly argv: readonly string[];
      readonly expectedCause: string;
    }[] = [
      {
        label: "no arguments",
        argv: [],
        expectedCause: "missing required arguments",
      },
      {
        label: "missing kind and handle",
        argv: ["secret.hex"],
        expectedCause: "handle kind",
      },
      {
        label: "missing handle",
        argv: ["secret.hex", "email"],
        expectedCause: "handle",
      },
    ];

    for (const testCase of cases) {
      const run = await runScriptClosedStdin(
        verifyHelperScriptPath,
        testCase.argv,
        2_000,
      );

      expect(run.signalCode).toBeNull();
      expect(run.exitCode).toBe(2);
      expect(run.stdout).toBe("");
      expect(run.stderr.toLowerCase()).toContain(testCase.expectedCause);
      expect(run.stderr).toContain("Repair:");
      expect(run.stderr).toContain("Usage: verify-party-key-example.ts");
      expectNoLeak(run.stdout, ["ada@example.com", fixedSecretHex], {
        context: `verify helper missing args stdout (${testCase.label})`,
      });
      expectNoLeak(run.stderr, ["ada@example.com", fixedSecretHex], {
        context: `verify helper missing args stderr (${testCase.label})`,
      });
    }
  });
});

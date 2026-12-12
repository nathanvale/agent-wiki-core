import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { partyKey } from "agent-wiki-core/ingestion";
import { contactValues } from "agent-wiki-core/notes";
import { runPartyKeyPrompt } from "../examples/ingestion/party-key-prompt.ts";
import {
  decodePartyKeySecret,
  readPartyKeySecretFromFile,
  readPartyKeySecretFromKeychain,
} from "../examples/ingestion/party-key-secret.ts";
import { readPeopleList } from "../src/shared/item-store/people-list.ts";
import { expectNoLeak } from "./support/output-checks.ts";
import { testFolder } from "./support/test-folder.ts";
import { makeNamedPipe, runBunEvalAsync } from "./support/wiki.ts";
import { exitCodeOf } from "./support/fixture-process.ts";

const repoRoot = join(import.meta.dir, "..");
const examplePeopleListPath = join(
  repoRoot,
  "examples",
  "ingestion",
  "people-list.json",
);

const fixedSecretHex =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const expectedPhoneKey =
  "pk1_a8a5b75c2d3dc6cae384eef0b5ded56ee3f676225998b093393190e74d240810";
const expectedEmailKey =
  "pk1_020e0d0e43e7650fce442e155a00d36cf1214025cb787c1f83f3dbc2e258afcf";

function hexToBytesOracle(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

function generatedHexSecret(seed: number): string {
  const alphabet = "0123456789abcdef";
  let state = (seed * 1103515245 + 12345) >>> 0;
  let hex = "";
  for (let index = 0; index < 64; index += 1) {
    state = (state * 1103515245 + 12345) >>> 0;
    const nibble = (state >>> 16) & 0x0f;
    hex += alphabet[nibble] ?? "0";
  }
  return hex;
}

function withSecretFolder(
  run: (folder: string) => Promise<void> | void,
): Promise<void> {
  const folder = testFolder("party-key-secret-");
  return Promise.resolve()
    .then(() => run(folder))
    .finally(() => {
      rmSync(folder, { recursive: true, force: true });
    });
}

describe("spec H check 9: example secret readers agree and refuse every other form without echo", () => {
  test("keychain reader and owner-only file reader return equal bytes and equal partyKey with or without one trailing newline", async () => {
    await withSecretFolder(async (folder) => {
      const plainPath = join(folder, "secret-plain.hex");
      const newlinePath = join(folder, "secret-newline.hex");
      writeFileSync(plainPath, fixedSecretHex, { mode: 0o600 });
      chmodSync(plainPath, 0o600);
      writeFileSync(newlinePath, `${fixedSecretHex}\n`, { mode: 0o600 });
      chmodSync(newlinePath, 0o600);

      const expectedBytes = hexToBytesOracle(fixedSecretHex);

      const keychainPlain = await readPartyKeySecretFromKeychain({
        service: "example-wiki",
        name: "party-key-secret",
        get: () => Promise.resolve(fixedSecretHex),
      });
      const keychainNewline = await readPartyKeySecretFromKeychain({
        service: "example-wiki",
        name: "party-key-secret",
        get: () => Promise.resolve(`${fixedSecretHex}\n`),
      });
      const filePlain = readPartyKeySecretFromFile(plainPath);
      const fileNewline = readPartyKeySecretFromFile(newlinePath);

      expect(keychainPlain).toEqual({ ok: true, secret: expectedBytes });
      expect(keychainNewline).toEqual({ ok: true, secret: expectedBytes });
      expect(filePlain).toEqual({ ok: true, secret: expectedBytes });
      expect(fileNewline).toEqual({ ok: true, secret: expectedBytes });

      if (
        !keychainPlain.ok ||
        !keychainNewline.ok ||
        !filePlain.ok ||
        !fileNewline.ok
      ) {
        return;
      }

      const keys = [
        keychainPlain.secret,
        keychainNewline.secret,
        filePlain.secret,
        fileNewline.secret,
      ].map((secret) =>
        partyKey({
          kind: "email",
          handle: "ada@example.com",
          secret,
        }),
      );

      for (const outcome of keys) {
        expect(outcome.ok).toBe(true);
        if (outcome.ok) {
          expect(String(outcome.key)).toBe(expectedEmailKey);
        }
      }
    });
  });

  test("generated 64-character lower-case hex secrets agree across both readers and every malformed class is refused without echoing input", async () => {
    await withSecretFolder(async (folder) => {
      for (let seed = 1; seed <= 12; seed += 1) {
        const hex = generatedHexSecret(seed);
        const withNewline = seed % 2 === 0 ? `${hex}\n` : hex;
        const secretPath = join(folder, `gen-${String(seed)}.hex`);
        writeFileSync(secretPath, withNewline, { mode: 0o600 });
        chmodSync(secretPath, 0o600);

        const fromKeychain = await readPartyKeySecretFromKeychain({
          service: "example-wiki",
          name: "party-key-secret",
          get: () => Promise.resolve(withNewline),
        });
        const fromFile = readPartyKeySecretFromFile(secretPath);

        expect(fromKeychain).toEqual({
          ok: true,
          secret: hexToBytesOracle(hex),
        });
        expect(fromFile).toEqual(fromKeychain);
      }

      const invalidCases: readonly string[] = [
        "",
        "\n",
        fixedSecretHex.slice(0, 62),
        fixedSecretHex.slice(0, 63),
        `${fixedSecretHex}0`,
        `${fixedSecretHex}00`,
        fixedSecretHex.toUpperCase(),
        `${fixedSecretHex.slice(0, 63)}A`,
        `${fixedSecretHex.slice(0, 63)}g`,
        `${fixedSecretHex}\n\n`,
        `${fixedSecretHex}\r\n`,
        ` ${fixedSecretHex}`,
        `${fixedSecretHex} `,
        `${fixedSecretHex.slice(0, 32)}\n${fixedSecretHex.slice(32)}`,
        "not-a-hex-secret-token-for-refusal-check",
      ];

      for (const [index, bad] of invalidCases.entries()) {
        const badPath = join(folder, `bad-${String(index)}.hex`);
        writeFileSync(badPath, bad, { mode: 0o600 });
        chmodSync(badPath, 0o600);

        const decoded = decodePartyKeySecret(bad);
        const fromKeychain = await readPartyKeySecretFromKeychain({
          service: "example-wiki",
          name: "party-key-secret",
          get: () => Promise.resolve(bad),
        });
        const fromFile = readPartyKeySecretFromFile(badPath);

        expect(decoded).toEqual({ ok: false, reason: "format" });
        expect(fromKeychain).toEqual({ ok: false, reason: "format" });
        expect(fromFile).toEqual({ ok: false, reason: "format" });

        if (bad.trim().length >= 8) {
          expectNoLeak(JSON.stringify(decoded), [bad]);
          expectNoLeak(JSON.stringify(fromKeychain), [bad]);
          expectNoLeak(JSON.stringify(fromFile), [bad]);
        }
      }
    });
  });

  test("refuses missing keychain entry, missing file, non-owner-only permissions and symlinks", async () => {
    await withSecretFolder(async (folder) => {
      const missingKeychain = await readPartyKeySecretFromKeychain({
        service: "example-wiki",
        name: "party-key-secret",
        get: () => Promise.resolve(null),
      });
      expect(missingKeychain).toEqual({ ok: false, reason: "missing" });

      expect(readPartyKeySecretFromFile(join(folder, "absent.hex"))).toEqual({
        ok: false,
        reason: "missing",
      });

      for (const mode of [0o644, 0o640, 0o604, 0o660]) {
        const openPath = join(folder, `mode-${mode.toString(8)}.hex`);
        writeFileSync(openPath, fixedSecretHex, { mode });
        chmodSync(openPath, mode);
        expect(readPartyKeySecretFromFile(openPath)).toEqual({
          ok: false,
          reason: "permissions",
        });
      }

      const realPath = join(folder, "real.hex");
      const linkPath = join(folder, "link.hex");
      writeFileSync(realPath, fixedSecretHex, { mode: 0o600 });
      chmodSync(realPath, 0o600);
      symlinkSync(realPath, linkPath);
      expect(readPartyKeySecretFromFile(linkPath)).toEqual({
        ok: false,
        reason: "unreadable",
      });
    });
  });

  test("refuses a rejecting keychain read as unreadable without leaking the error text", async () => {
    const errorMessage = "keychain denied for example-wiki/party-key-secret";
    const failingGet = () => Promise.reject(new Error(errorMessage));

    const outcome = await readPartyKeySecretFromKeychain({
      service: "example-wiki",
      name: "party-key-secret",
      get: failingGet,
    });

    expect(outcome).toEqual({ ok: false, reason: "unreadable" });
    expectNoLeak(JSON.stringify(outcome), [errorMessage, "keychain denied"], {
      context: "keychain refusal outcome",
    });

    let stdout = "";
    let stderr = "";
    const exitCode = await runPartyKeyPrompt({
      kind: "email",
      readSecret: () =>
        readPartyKeySecretFromKeychain({
          service: "example-wiki",
          name: "party-key-secret",
          get: failingGet,
        }),
      readHandle: () => Promise.resolve("ada@example.com"),
      writeStdout: (text) => {
        stdout += text;
      },
      writeStderr: (text) => {
        stderr += text;
      },
    });

    expect(exitCode, `${stderr}${stdout}`).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toContain("unreadable");
    expect(stderr).toContain("Repair:");
    expectNoLeak(stderr, [errorMessage, "keychain denied", "ada@example.com"], {
      context: "keychain prompt refusal stderr",
    });
  });

  test("refuses a FIFO secret path with no writer as unreadable instead of blocking", async () => {
    await withSecretFolder(async (folder) => {
      const pipePath = join(folder, "secret.fifo");
      makeNamedPipe(pipePath);

      const readerModulePath = join(
        repoRoot,
        "examples",
        "ingestion",
        "party-key-secret.ts",
      );
      const script = `import { readPartyKeySecretFromFile } from ${JSON.stringify(readerModulePath)}; process.stdout.write(JSON.stringify(readPartyKeySecretFromFile(${JSON.stringify(pipePath)})));`;
      const run = await runBunEvalAsync(script);

      expect(run).toMatchObject({ kind: "exited" });

      expect(
        exitCodeOf(run, "party key eval"),
        `${run.stderr}${run.stdout}`,
      ).toBe(0);
      expect(run.stderr).toBe("");
      const parsed: unknown = JSON.parse(run.stdout);
      expect(parsed).toEqual({ ok: false, reason: "unreadable" });
    });
  });
});

describe("spec H check 9: example party key prompt snippet prints only the party key with no leaks", () => {
  test("prints only the party key and one newline and leaks no handle spelling or secret bytes", async () => {
    const handleSpellings = [
      "+61 400 000 001",
      "+61400000001",
      "0400 000 001",
      "0400000001",
    ];
    const secretBytes = hexToBytesOracle(fixedSecretHex);
    const secretBase64 = Buffer.from(secretBytes).toString("base64");

    let stdout = "";
    let stderr = "";
    const exitCode = await runPartyKeyPrompt({
      kind: "phone",
      defaultCallingCode: "+61",
      readSecret: () => ({ ok: true, secret: secretBytes }),
      readHandle: () => Promise.resolve(handleSpellings[0] ?? ""),
      writeStdout: (text) => {
        stdout += text;
      },
      writeStderr: (text) => {
        stderr += text;
      },
    });

    expect(exitCode, `${stderr}${stdout}`).toBe(0);
    expect(stdout).toBe(`${expectedPhoneKey}\n`);
    expect(stderr).toBe("");

    const leakValues = [
      ...handleSpellings.map((value, index) => ({
        label: `handle[${String(index)}]`,
        value,
      })),
      { label: "secret-hex", value: fixedSecretHex },
      { label: "secret-base64", value: secretBase64 },
    ];
    expectNoLeak(stdout, leakValues, { context: "snippet stdout" });
    expectNoLeak(stderr, leakValues, { context: "snippet stderr" });
  });

  test("refusal output on unusable handle or unreadable secret leaks neither handle nor secret", async () => {
    const badHandle = "not-a-phone-0491570156";
    const secretBytes = hexToBytesOracle(fixedSecretHex);
    let stdout = "";
    let stderr = "";

    const handleExit = await runPartyKeyPrompt({
      kind: "phone",
      defaultCallingCode: "+61",
      readSecret: () => ({ ok: true, secret: secretBytes }),
      readHandle: () => Promise.resolve(badHandle),
      writeStdout: (text) => {
        stdout += text;
      },
      writeStderr: (text) => {
        stderr += text;
      },
    });

    expect(handleExit).toBe(1);
    expect(stdout).toBe("");
    expect(stderr.length).toBeGreaterThan(0);
    expectNoLeak(stderr, [badHandle, "0491570156", fixedSecretHex], {
      context: "handle refusal stderr",
    });

    let secretStdout = "";
    let secretStderr = "";
    const secretExit = await runPartyKeyPrompt({
      kind: "email",
      readSecret: () => ({ ok: false, reason: "format" }),
      readHandle: () => Promise.resolve("ada@example.com"),
      writeStdout: (text) => {
        secretStdout += text;
      },
      writeStderr: (text) => {
        secretStderr += text;
      },
    });

    expect(secretExit).toBe(1);
    expect(secretStdout).toBe("");
    expect(secretStderr.length).toBeGreaterThan(0);
    expectNoLeak(secretStderr, ["ada@example.com", fixedSecretHex], {
      context: "secret refusal stderr",
    });
  });
});

describe("spec H check 9: shipped content strict contact check on example people list", () => {
  test("example people list parses cleanly and passes the strict contact check on every row record, while a planted phone number fails", () => {
    const exampleDir = join(repoRoot, "examples", "ingestion");
    const loaded = readPeopleList(exampleDir);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.rows.length).toBeGreaterThan(0);

    for (const row of loaded.rows) {
      expect(contactValues(row.record, { mode: "strict" })).toEqual([]);
    }

    const rawText = readFileSync(examplePeopleListPath, "utf8");
    const parsed: unknown = JSON.parse(rawText);
    expect(typeof parsed).toBe("object");

    const scratch = testFolder("people-list-contact-");
    try {
      const planted = {
        version: 1,
        rows: [
          {
            party: expectedEmailKey,
            record: "person_0491570156",
          },
        ],
      };
      writeFileSync(
        join(scratch, "people-list.json"),
        `${JSON.stringify(planted, null, 2)}\n`,
      );

      expect(
        contactValues(planted.rows[0]?.record ?? "", { mode: "strict" }).length,
      ).toBeGreaterThan(0);
      const refused = readPeopleList(scratch);
      expect(refused.ok).toBe(false);
      if (!refused.ok) {
        expect(refused.findings).toEqual([
          { position: "rows.0.record", kind: "contact-value" },
        ]);
      }
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});

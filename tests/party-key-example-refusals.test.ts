import { describe, expect, test } from "bun:test";
import { runPartyKeyPrompt } from "../examples/ingestion/party-key-prompt.ts";
import { expectNoLeak } from "./support/output-checks.ts";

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
});

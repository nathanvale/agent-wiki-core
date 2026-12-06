import { expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { testFolder } from "./support/test-folder.ts";
import { spawnCoreCliPlain } from "./support/wiki.ts";

test("status reports that the command-line tool runs, from any folder", () => {
  const elsewhere = testFolder("cli-");
  try {
    const child = spawnCoreCliPlain(["status", "--json"], {
      workingDirectory: elsewhere,
    });
    expect({
      exitCode: child.exitCode,
      stderr: child.stderr,
    }).toEqual({ exitCode: 0, stderr: "" });
    expect(JSON.parse(child.stdout)).toMatchObject({
      result: {
        commandIdentity: "agent-wiki-core.status",
        causeCode: "SUCCESS_UNCHANGED",
        data: { ready: true },
      },
    });
  } finally {
    rmSync(elsewhere, { recursive: true });
  }
});

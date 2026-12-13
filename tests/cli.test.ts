import { expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { testFolder } from "./support/test-folder.ts";
import {
  root,
  runBunEvalAsync,
  spawnCoreCliPlain,
  testTimeoutForCommands,
} from "./support/wiki.ts";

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

test(
  "importing src/cli.ts with a command's arguments prints nothing and exits 0, where running it runs that command",
  async () => {
    const elsewhere = testFolder("cli-");
    try {
      const cli = join(root, "src/cli.ts");
      const ran = spawnCoreCliPlain(["status", "--json"], {
        workingDirectory: elsewhere,
      });
      const imported = await runBunEvalAsync(
        `process.argv = [process.execPath, ${JSON.stringify(cli)}, "status", "--json"]; await import(${JSON.stringify(cli)});`,
        { cwd: elsewhere },
      );
      expect(
        {
          ran: {
            exitCode: ran.exitCode,
            stderr: ran.stderr,
            namesStatus: ran.stdout.includes('"agent-wiki-core.status"'),
          },
          imported,
        },
        "Repair: keep the last statement of src/cli.ts under if (import.meta.main), then rerun bun run test tests/cli.test.ts.",
      ).toEqual({
        ran: { exitCode: 0, stderr: "", namesStatus: true },
        imported: { kind: "exited", exitCode: 0, stdout: "", stderr: "" },
      });
    } finally {
      rmSync(elsewhere, { recursive: true });
    }
  },
  testTimeoutForCommands(2),
);

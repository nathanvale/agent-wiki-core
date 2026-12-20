import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readStringArray } from "./json.ts";
import { testFolder } from "./test-folder.ts";

type ObsidianCliFixture = {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly readCalls: () => readonly (readonly string[])[];
};

type CapturedSavedViewRow = {
  readonly path: string;
  readonly Note: string;
};

export function obsidianCliFixture(scriptBody: string): ObsidianCliFixture {
  const binFolder = testFolder("obsidian-fake-bin-");
  const logPath = join(binFolder, "calls.jsonl");
  const scriptPath = join(binFolder, "obsidian");
  const source = [
    `#!${process.execPath}`,
    'import { appendFileSync } from "node:fs";',
    `appendFileSync(${JSON.stringify(logPath)}, JSON.stringify(process.argv.slice(2)) + "\\n");`,
    scriptBody,
  ].join("\n");
  writeFileSync(scriptPath, `${source}\n`, "utf8");
  chmodSync(scriptPath, 0o755);

  const existingPath = process.env["PATH"] ?? "";
  return {
    env: {
      ...process.env,
      PATH: `${binFolder}:${existingPath}`,
    },
    readCalls: () => {
      try {
        const text = readFileSync(logPath, "utf8").trim();
        if (text === "") return [];
        return text
          .split("\n")
          .map((line) => readStringArray(JSON.parse(line), "fake call log"));
      } catch {
        return [];
      }
    },
  };
}

export function capturedSavedViewRows(
  paths: readonly string[],
): readonly CapturedSavedViewRow[] {
  return paths.map((notePath) => ({
    path: notePath,
    Note: `[[${notePath}]]`,
  }));
}

export function obsidianLocalCheckFixture(options: {
  readonly vaultPath: string;
  readonly version?: string;
  readonly rowsByView: Readonly<
    Record<string, readonly CapturedSavedViewRow[]>
  >;
}): ObsidianCliFixture {
  const versionText = options.version ?? "1.15.1";
  return obsidianCliFixture(`
const args = process.argv.slice(2);
const rowsByView = ${JSON.stringify(options.rowsByView)};
if (args[1] === "vault" && args[2] === "info=path") {
  process.stdout.write(${JSON.stringify(`${options.vaultPath}\n`)});
} else if (args[1] === "version") {
  process.stdout.write(${JSON.stringify(`${versionText}\n`)});
} else if (args[1] === "base:query") {
  const pathArg = (args.find((a) => a.startsWith("path=")) ?? "").slice(5);
  const viewArg = (args.find((a) => a.startsWith("view=")) ?? "").slice(5);
  const rows = rowsByView[pathArg + "::" + viewArg];
  if (rows === undefined) {
    process.stdout.write("Error: View not found: " + viewArg + "\\nAvailable views: Projects board\\n");
  } else {
    process.stdout.write(JSON.stringify(rows) + "\\n");
  }
} else {
  process.stderr.write("unexpected args: " + args.join(" "));
  process.exitCode = 1;
}
`);
}

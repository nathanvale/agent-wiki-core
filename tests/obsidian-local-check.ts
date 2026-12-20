import {
  formatLocalIsoDate,
  formatObsidianLocalCheckReport,
  obsidianLocalCheckUsage,
  readObsidianLocalCheckEnv,
  runObsidianLocalCheck,
} from "./support/obsidian-local-check.ts";

function main(argv: readonly string[]): number {
  if (argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(`${obsidianLocalCheckUsage()}\n`);
    return 0;
  }

  const envRead = readObsidianLocalCheckEnv(process.env);
  if (!envRead.ok) {
    process.stderr.write(
      `${envRead.message}\n\n${obsidianLocalCheckUsage()}\n`,
    );
    return 1;
  }

  const report = runObsidianLocalCheck({
    vaultId: envRead.vaultId,
    fixtureFolder: envRead.fixtureFolder,
    todayIsoDate: formatLocalIsoDate(new Date()),
    env: process.env,
  });
  const output = formatObsidianLocalCheckReport(report);
  if (report.ok) {
    process.stdout.write(`${output}\n`);
    return 0;
  }
  process.stderr.write(`${output}\n`);
  return 1;
}

if (import.meta.main) {
  process.exitCode = main(process.argv.slice(2));
}

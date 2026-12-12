export const fullOutputBytes = {
  stdout: 5 * 1024 * 1024,
  stderr: 1024 * 1024,
} as const;

const ownerRequiredAnswer = {
  message:
    "reflection add needs the owner, and the WIKI_UNATTENDED environment variable marks this run as unattended. Repair: Run this with the owner present.",
  result: {
    outcome: "refused",
    causeCode: "DOMAIN_OWNER_REQUIRED",
    data: null,
  },
};

if (import.meta.main) {
  const [mode, ...route] = process.argv.slice(2);
  if (route[0] === "reflection" && route[1] === "add") {
    await Bun.write(Bun.stdout, `${JSON.stringify(ownerRequiredAnswer)}\n`);
    process.exitCode = 3;
  } else if (mode === "stdout") {
    await Bun.write(Bun.stdout, "x".repeat(fullOutputBytes.stdout));
  } else if (mode === "stderr") {
    await Bun.write(Bun.stderr, "x".repeat(fullOutputBytes.stderr));
  } else {
    await Bun.write(
      Bun.stderr,
      "Usage: full-output-cli.ts stdout|stderr <route>. Repair: name the stream to fill, then the route.\n",
    );
    process.exitCode = 2;
  }
}

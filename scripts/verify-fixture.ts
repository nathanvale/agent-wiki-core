import { cpSync, existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const [fixtureFolder, scratchFolder] = process.argv.slice(2);

if (fixtureFolder === undefined || scratchFolder === undefined) {
  process.stderr.write(
    "usage: bun run scripts/verify-fixture.ts <fixture folder> <scratch folder>\n",
  );
  process.exit(2);
}

if (!statSync(fixtureFolder, { throwIfNoEntry: false })?.isDirectory()) {
  process.stderr.write(`No fixture folder at ${fixtureFolder}.\n`);
  process.exit(3);
}

for (const entry of readdirSync(fixtureFolder)) {
  const destination = join(scratchFolder, entry);
  if (existsSync(destination)) {
    process.stderr.write(
      `${destination} already exists; a scenario copies its fixture into an empty scratch folder once.\n`,
    );
    process.exit(3);
  }
  cpSync(join(fixtureFolder, entry), destination, {
    recursive: true,
    errorOnExist: true,
    force: false,
  });
}

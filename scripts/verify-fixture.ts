import { cpSync, lstatSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const [fixtureFolder, scratchFolder] = process.argv.slice(2);

if (fixtureFolder === undefined || scratchFolder === undefined) {
  process.stderr.write(
    "usage: bun run scripts/verify-fixture.ts <fixture folder> <scratch folder>. Repair: pass both the source fixture folder and the empty scratch destination folder.\n",
  );
  process.exit(2);
}

if (!statSync(fixtureFolder, { throwIfNoEntry: false })?.isDirectory()) {
  process.stderr.write(
    `No fixture folder at ${fixtureFolder}. Repair: point the scenario at an existing folder under verify/fixtures or create ${fixtureFolder}.\n`,
  );
  process.exit(3);
}

for (const entry of readdirSync(fixtureFolder)) {
  const source = join(fixtureFolder, entry);
  const destination = join(scratchFolder, entry);
  if (lstatSync(destination, { throwIfNoEntry: false }) !== undefined) {
    process.stderr.write(
      `${destination} already exists; a scenario copies its fixture into an empty scratch folder once. Repair: start from an empty scratch folder or remove ${destination} before copying the fixture.\n`,
    );
    process.exit(3);
  }
  try {
    cpSync(source, destination, {
      recursive: true,
      errorOnExist: true,
      force: false,
      verbatimSymlinks: true,
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    process.stderr.write(
      `Failed to copy ${source} to ${destination}: ${detail}. Repair: check permissions and free space on the scratch folder, then rerun the scenario.\n`,
    );
    process.exit(3);
  }
}

import { cpSync, lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { refusalDocsUrl, refusalLine, runEntry } from "./refusal-entry.ts";

const verifyFixtureDocs = refusalDocsUrl({ page: "entry-refusal" });

function fail(message: string, exitCode: number): number {
  process.stderr.write(`${message}\n`);
  return exitCode;
}

function findSymbolicLink(folder: string): string | undefined {
  for (const entry of readdirSync(folder)) {
    const candidate = join(folder, entry);
    const stats = lstatSync(candidate);
    if (stats.isSymbolicLink()) return candidate;
    if (stats.isDirectory()) {
      const nested = findSymbolicLink(candidate);
      if (nested !== undefined) return nested;
    }
  }
  return undefined;
}

function validateFixtureFolder(fixtureFolder: string): string | undefined {
  const stats = lstatSync(fixtureFolder, { throwIfNoEntry: false });
  if (stats === undefined) {
    return refusalLine({
      cause: `No fixture folder at ${fixtureFolder}.`,
      repair: `point the scenario at an existing folder under verify/fixtures or create ${fixtureFolder}.`,
      docs: verifyFixtureDocs,
    });
  }
  if (stats.isSymbolicLink()) {
    return refusalLine({
      cause: `Fixture folder ${fixtureFolder} is a symbolic link; fixtures must be real directories.`,
      repair: `replace ${fixtureFolder} with a real directory under verify/fixtures.`,
      docs: verifyFixtureDocs,
    });
  }
  if (!stats.isDirectory()) {
    return refusalLine({
      cause: `Fixture path ${fixtureFolder} is not a directory.`,
      repair: "point the scenario at a directory under verify/fixtures.",
      docs: verifyFixtureDocs,
    });
  }
  const symlink = findSymbolicLink(fixtureFolder);
  if (symlink !== undefined) {
    return refusalLine({
      cause: `Fixture folder contains symbolic link ${symlink}; symbolic links are not allowed in fixtures.`,
      repair: `remove or replace ${symlink} with a real file or directory.`,
      docs: verifyFixtureDocs,
    });
  }
  return undefined;
}

function copyFixtureEntries(
  fixtureFolder: string,
  scratchFolder: string,
): string | undefined {
  const entries = readdirSync(fixtureFolder);
  for (const entry of entries) {
    const destination = join(scratchFolder, entry);
    if (lstatSync(destination, { throwIfNoEntry: false }) !== undefined) {
      return refusalLine({
        cause: `${destination} already exists; a scenario copies its fixture into an empty scratch folder once.`,
        repair: `start from an empty scratch folder or remove ${destination} before copying the fixture.`,
        docs: verifyFixtureDocs,
      });
    }
  }
  for (const entry of entries) {
    cpSync(join(fixtureFolder, entry), join(scratchFolder, entry), {
      recursive: true,
      errorOnExist: true,
      force: false,
      verbatimSymlinks: true,
    });
  }
  return undefined;
}

function main(): number {
  const [fixtureFolder, scratchFolder] = process.argv.slice(2);
  if (fixtureFolder === undefined || scratchFolder === undefined) {
    return fail(
      refusalLine({
        cause:
          "usage: bun run scripts/verify-fixture.ts <fixture folder> <scratch folder>.",
        repair:
          "pass both the source fixture folder and the empty scratch destination folder.",
        docs: verifyFixtureDocs,
      }),
      2,
    );
  }
  try {
    const problem =
      validateFixtureFolder(fixtureFolder) ??
      copyFixtureEntries(fixtureFolder, scratchFolder);
    if (problem !== undefined) return fail(problem, 3);
    return 0;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return fail(
      refusalLine({
        cause: `Failed to copy fixture ${fixtureFolder} to ${scratchFolder}: ${detail}.`,
        repair:
          "check paths, permissions, and free space on the fixture and scratch folders, then rerun the scenario.",
        docs: verifyFixtureDocs,
      }),
      3,
    );
  }
}

if (import.meta.main)
  await runEntry(
    {
      check: "verify:fixture",
      repair:
        "pass both the source fixture folder and the empty scratch destination folder, then rerun the scenario.",
      docs: refusalDocsUrl({ page: "entry-refusal" }),
    },
    main,
  );

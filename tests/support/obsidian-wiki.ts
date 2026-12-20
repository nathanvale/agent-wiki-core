import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expectedObsidianIgnoredFilesOracle } from "./example-oracles.ts";
import { familyWikiFixture, runCoreCli } from "./family-wiki.ts";
import { collectFilesRecursively, compareCodeUnits } from "./files.ts";
import { git } from "./git-fixture.ts";
import { readObject } from "./json.ts";
import { root } from "./wiki.ts";

const aboutThisPlaceholder = "{{research-about-this}}";
const fixtureWikiDir = join(root, "tests/fixtures/obsidian-wiki/wiki");
const examplesObsidianDir = join(root, "examples/obsidian");
const examplesSavedViewsDir = join(root, "examples/saved-views");

const obsidianGitignore = [
  ...expectedObsidianIgnoredFilesOracle.map((file) => `.obsidian/${file}`),
  "",
].join("\n");

function readExampleEntry(name: string): Record<string, unknown> {
  const run = runCoreCli(["family", "example", name]);
  if (
    run.exitCode !== 0 ||
    run.envelope.result.commandIdentity !== "agent-wiki-core.family.example" ||
    run.envelope.result.causeCode !== "SUCCESS_UNCHANGED" ||
    run.envelope.result.data === null
  ) {
    throw new Error(
      `family example ${name} failed (exit=${String(run.exitCode)}): ${run.envelope.message}`,
    );
  }
  return readObject(
    run.envelope.result.data["entry"],
    `family example ${name} data.entry`,
    (record) => record,
  );
}

function readFolderFiles(
  sourceDir: string,
  targetPrefix: string,
): Record<string, string> {
  const files: Record<string, string> = {};
  for (const relativePath of collectFilesRecursively(sourceDir)) {
    files[`${targetPrefix}/${relativePath}`] = readFileSync(
      join(sourceDir, relativePath),
      "utf8",
    );
  }
  return files;
}

function collectObsidianWikiFiles(): {
  readonly table: Record<string, unknown>;
  readonly notes: Record<string, string>;
  readonly extraFiles: Record<string, string>;
} {
  const table = {
    baseTag: "example-wiki",
    families: [readExampleEntry("research"), readExampleEntry("project")],
  };
  const obsidianFiles = readFolderFiles(examplesObsidianDir, ".obsidian");
  const savedViewFiles = readFolderFiles(examplesSavedViewsDir, "saved-views");
  const aboutThisView = savedViewFiles["saved-views/research-about-this.base"];
  if (aboutThisView === undefined) {
    throw new Error("Missing examples/saved-views/research-about-this.base.");
  }

  const rawNotes = readFolderFiles(fixtureWikiDir, "wiki");
  const notes: Record<string, string> = {};
  for (const [notePath, text] of Object.entries(rawNotes)) {
    notes[notePath] = text.replace(
      aboutThisPlaceholder,
      aboutThisView.trimEnd(),
    );
  }

  const extraFiles: Record<string, string> = {
    ".gitignore": obsidianGitignore,
    "src/README.txt":
      "Root code folder fixture for Obsidian file-list hiding.\n",
    ...obsidianFiles,
    ...savedViewFiles,
  };

  return { table, notes, extraFiles };
}

function writeObsidianWiki(folder: string): {
  readonly built: string;
  readonly trackedPaths: readonly string[];
} {
  const { table, notes, extraFiles } = collectObsidianWikiFiles();
  const built = familyWikiFixture({
    folder,
    table,
    notes,
    extraFiles,
  });
  const trackedPaths = [
    "family-table.json",
    ...Object.keys(notes),
    ...Object.keys(extraFiles),
  ].sort(compareCodeUnits);
  return { built, trackedPaths };
}

export function buildObsidianWiki(folder: string): string {
  return writeObsidianWiki(folder).built;
}

function buildObsidianWikiRepository(folder: string): string {
  const { built, trackedPaths } = writeObsidianWiki(folder);
  git(built, "init", "--quiet", "--initial-branch=main");
  git(built, "add", "--", ...trackedPaths);
  git(built, "commit", "--quiet", "-m", "Initialize obsidian fixture wiki");
  return built;
}

if (import.meta.main) {
  const target = process.argv[2];
  if (target === undefined || target.trim() === "") {
    process.stderr.write(
      "Usage: bun tests/support/obsidian-wiki.ts <folder>\n",
    );
    process.exitCode = 2;
  } else {
    const built = buildObsidianWikiRepository(resolve(target));
    process.stdout.write(`${built}\n`);
  }
}

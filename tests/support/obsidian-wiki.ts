import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { familyWikiFixture, runCoreCli } from "./family-wiki.ts";
import { git } from "./git-fixture.ts";
import { readObject } from "./json.ts";
import { root } from "./wiki.ts";

const cliTimeoutMilliseconds = 10_000;
const aboutThisPlaceholder = "{{research-about-this}}";
const fixtureWikiDir = join(root, "tests/fixtures/obsidian-wiki/wiki");
const examplesObsidianDir = join(root, "examples/obsidian");
const examplesSavedViewsDir = join(root, "examples/saved-views");

const obsidianGitignore = [
  ".obsidian/workspace.json",
  ".obsidian/workspaces.json",
  ".obsidian/workspace-mobile.json",
  ".obsidian/graph.json",
  ".obsidian/bookmarks.json",
  "",
].join("\n");

function compareCodeUnits(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function readExampleEntry(name: string): Record<string, unknown> {
  const run = runCoreCli(["family", "example", name], cliTimeoutMilliseconds);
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
  const entries = readdirSync(sourceDir, { withFileTypes: true }).sort(
    (left, right) => compareCodeUnits(left.name, right.name),
  );
  for (const entry of entries) {
    const sourcePath = join(sourceDir, entry.name);
    const targetPath = `${targetPrefix}/${entry.name}`;
    if (entry.isDirectory()) {
      for (const [nestedPath, text] of Object.entries(
        readFolderFiles(sourcePath, targetPath),
      )) {
        files[nestedPath] = text;
      }
    } else if (entry.isFile()) {
      files[targetPath] = readFileSync(sourcePath, "utf8");
    }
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
    process.exit(2);
  }
  const built = buildObsidianWikiRepository(resolve(target));
  process.stdout.write(`${built}\n`);
}

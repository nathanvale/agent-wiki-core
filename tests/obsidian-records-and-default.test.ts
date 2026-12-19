import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { sectionAccessFor } from "agent-wiki-core/commands";
import type { WikiCoreOptions } from "agent-wiki-core/commands";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import type { SurfaceMount } from "agent-wiki-core/notes";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { collectFilesRecursively } from "./support/files.ts";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import {
  ingestionWiki,
  newStateHome,
  pushArguments,
} from "./support/ingestion-wiki.ts";
import { noteWithSection } from "./support/obsidian-note-surface.ts";
import {
  putFixtureBlock,
  readFamilyCheckFindings,
} from "./support/seal-check.ts";
import { root, spawnCoreCliPlain } from "./support/wiki.ts";

const allowedFileCheckCommandModules = new Set([
  "src/family/check-read.ts",
  "src/family/templates.ts",
  "src/note/check-run.ts",
]);

const wikiReadHelperPattern =
  /\b(?:readRecords|readFolderNotes|readWikiMarkdownTexts|readRenameInputs|ownedMarkdownFiles|walkWikiFiles|walkWikiOrThrow|readRootedTextOptional|readRootedTextRequired|readRootedBytesOptional|readBytesInWiki|readTextIfExists)\b/;

const directFsReadPattern =
  /(?:from\s+["']node:fs(?:\/promises)?["']|\bBun\.file\b)/;

const wikiFolderReferencePattern =
  /(?<!\bpath\s*:\s*parsedFacts\.data\.)\bwikiRoot\b(?!\s*:\s*z\.)|["'`]wiki\//;

function sourceReadsWikiFolder(source: string): boolean {
  if (wikiReadHelperPattern.test(source)) {
    return true;
  }
  return (
    directFsReadPattern.test(source) && wikiFolderReferencePattern.test(source)
  );
}

const expectedCoreHelpLines = [
  "Usage: agent-wiki-core <command> [options]",
  "Inspect, check, and update a wiki through its declared routes.",
  "",
  "Start here (for AI agents):",
  "  Run any command with --help to inspect its options and results, and add --json for structured",
  "  output.",
  "  agent-wiki-core family list --wiki <root>                                     List declared",
  "                                                                                families, folders,",
  "                                                                                tags, and accepted",
  "                                                                                renames from",
  "                                                                                family-table.json.",
  "  agent-wiki-core note edit example                                             Print a valid",
  "                                                                                --edit-file JSON",
  "                                                                                example for note",
  "                                                                                edit plan and apply.",
  "  agent-wiki-core note edit plan --wiki <root> --record <id> --edit-file <path>",
  "                                                                                Preview header or",
  "                                                                                section line edits",
  "                                                                                to a filed note",
  "                                                                                without writing.",
  "  agent-wiki-core note check --wiki <root>                                      Check wiki Markdown",
  "                                                                                and family templates",
  "                                                                                with rumdl without",
  "                                                                                writing.",
  "  agent-wiki-core family check --wiki <root>                                    Check every record",
  "                                                                                against the note",
  "                                                                                contract and its",
  "                                                                                family rules.",
  "  agent-wiki-core state report                                                  List unfinished",
  "                                                                                changes and any",
  "                                                                                pending recovery",
  "                                                                                steps.",
  "",
  "Families:",
  "  family check    Check every record in the wiki against the note contract and its family's heading",
  "                  rule.",
  "  family drift    Compare installed family templates against the wiki's family table.",
  "  family example  Print a shipped example family entry with its fingerprint, ready to paste into",
  "                  family-table.json.",
  "  family list     List the families, reserved families, tags, folders and renames in the wiki's",
  "                  family table.",
  "  family render   Render templates or one: --family, --variant, --title.",
  "",
  "Notes:",
  "  note check            Check Markdown in the wiki folder and family templates with pinned rumdl,",
  "                        reporting findings with repairs. It writes nothing.",
  "  note create           Create a new record from its family template at its expected path.",
  "  note edit apply       Apply a planned owner-confirmed header or section line edit to a filed note.",
  "  note edit example     Print a valid --edit-file JSON example for note edit plan and apply.",
  "  note edit plan        Plan owner-confirmed header or section line edits to a filed note without",
  "                        writing.",
  "  note file             Fill required header fields on an unfiled note and move it to its family",
  "                        folder.",
  "  note record-id apply  Apply a planned initial record ID write to a family-folder note.",
  "  note record-id plan   Plan initial record ID writes for family-folder notes without writing.",
  "",
  "State:",
  "  state report  List the changes that never finished.",
  "",
  "Commands:",
  "  status  Report that this command-line tool runs.",
  "",
  "Options:",
  "  --json                         Emit one machine-readable result.",
  "  --help                         Show help.",
  "  --version                      Show the version.",
  "  --discover                     Discover commands.",
  "  --discover-all                 Discover all commands.",
  "  --discover-command <identity>  Discover one command.",
].join("\n");

describe("spec Z check 6: records resolved through the surface and no direct wiki/ read in command modules", () => {
  test("ingestion-batch push resolves through surface.list() without reading wiki/ on disk and reports record-shared and record-not-filed at spec B positions", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({ notes: {} });
    const mounts: SurfaceMount[] = [];
    const surface = memoryNoteSurface({
      records: [
        {
          recordId: "person_surface_only",
          family: "person",
          title: "Surface Only",
          sections: {},
        },
      ],
      refusedRecords: [
        {
          recordId: "person_shared_surface",
          fault: {
            kind: "ambiguous-record",
            repair: "Remove the duplicate record_id.",
          },
        },
      ],
    });
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: (mount) => {
        mounts.push(mount);
        return surface;
      },
    });

    const okBatch = chatBatch(
      [chatItem("m-ok", { record: "person_surface_only" })],
      { records: ["person_surface_only"] },
    );
    const okRun = await cli.inProcess(pushArguments(wiki, okBatch));
    expect(okRun.kind).toBe("envelope");
    if (okRun.kind !== "envelope") return;
    expect(okRun.exitCode, okRun.envelope.message).toBe(0);
    expect(mounts).toHaveLength(1);
    expect(mounts[0]?.families).toEqual(["person", "research"]);

    const refusedBatch = chatBatch(
      [
        chatItem("m-shared", { record: "person_shared_surface" }),
        chatItem("m-missing", { record: "person_not_on_surface" }),
      ],
      { records: ["person_shared_surface", "person_not_on_surface"] },
    );
    const refusedRun = await cli.inProcess(pushArguments(wiki, refusedBatch));
    expect(refusedRun.kind).toBe("envelope");
    if (refusedRun.kind !== "envelope") return;
    expect(refusedRun.exitCode, refusedRun.envelope.message).toBe(3);
    expect(refusedRun.envelope.result.causeCode).toBe(
      "DOMAIN_INGESTION_BATCH_REFUSED",
    );
    expect(refusedRun.envelope.result.data).toEqual({
      findings: [
        { position: "records.0", kind: "record-shared" },
        { position: "records.1", kind: "record-not-filed" },
      ],
      accepts: { version: 1, addition: 5 },
    });
  });

  test("source scan finds no read of the wiki/ folder in a command module outside the Obsidian adapter and the file checks spec Z names", () => {
    const commandFolders = [
      "src/family",
      "src/ingestion",
      "src/note",
      "src/note-section",
    ];
    const commandFiles = ["src/commands/mount.ts"];
    const scanned: string[] = [];
    const offending: string[] = [];

    for (const folder of commandFolders) {
      const folderPath = join(root, folder);
      const files = collectFilesRecursively(folderPath);
      for (const relativeFile of files) {
        if (!relativeFile.endsWith(".ts")) continue;
        const filePath = join(folderPath, relativeFile);
        commandFiles.push(relative(root, filePath).replaceAll("\\", "/"));
      }
    }

    for (const rel of commandFiles) {
      if (allowedFileCheckCommandModules.has(rel)) continue;
      scanned.push(rel);
      const source = readFileSync(join(root, rel), "utf8");
      if (sourceReadsWikiFolder(source)) {
        offending.push(rel);
      }
    }

    expect(scanned).toContain("src/ingestion/prepare.ts");
    expect(scanned).toContain("src/commands/mount.ts");
    expect(offending).toEqual([]);
  });

  test("source scan catches direct node:fs reads, readRootedText* and readBytesInWiki and allows only spec Z file-check modules", () => {
    const expectedAllowed = [
      "src/family/check-read.ts",
      "src/family/templates.ts",
      "src/note/check-run.ts",
    ];
    expect([...allowedFileCheckCommandModules].toSorted()).toEqual(
      expectedAllowed,
    );
    const forbiddenSamples = [
      'import { readFileSync } from "node:fs";\nreadFileSync(join(wikiRoot, "wiki/people/ada.md"), "utf8");',
      'import { readFile } from "node:fs/promises";\nreadFile(join(wikiRoot, "wiki/people/ada.md"), "utf8");',
      'readRootedTextOptional(wikiRoot, "wiki/people/ada.md");',
      'readRootedTextRequired(wikiRoot, "wiki/people/ada.md");',
      'readBytesInWiki(wikiRoot, "wiki/people/ada.md");',
      'import { readdirSync } from "node:fs";\nreaddirSync(wikiRoot);',
      'import { readdirSync } from "node:fs";\nreaddirSync(parsed.data.wikiRoot);',
      'import { readdirSync } from "node:fs";\nreaddirSync(mount.wikiRoot);',
      'import { readdirSync } from "node:fs";\nreaddirSync(ready ? wikiRoot : other);',
      'import { readdirSync } from "node:fs";\nconst p = parsedFacts.data.wikiRoot;\nreaddirSync(p);',
    ];
    for (const sample of forbiddenSamples) {
      expect(sourceReadsWikiFolder(sample)).toBe(true);
    }
    const reportedPathSamples = [
      'import { readdirSync } from "node:fs";\nconst facts = z.object({ wikiRoot: z.string() });\nreaddirSync(itemStoreFolder);',
      'import { readdirSync } from "node:fs";\nconst entry = { path: parsedFacts.data.wikiRoot };\nreaddirSync(itemStoreFolder);',
    ];
    for (const sample of reportedPathSamples) {
      expect(sourceReadsWikiFolder(sample)).toBe(false);
    }
  });
});

describe("spec Z check 8: Obsidian default surface, --help unchanged, and no section read with ingestion off", () => {
  test("with no noteSurface option, wikiCoreFor mounts the Obsidian adapter so writes and seal checks run on a wiki with a store", async () => {
    const stateHome = newStateHome();
    const noteRelativePath = "wiki/people/ada.md";
    const wiki = ingestionWiki({
      notes: {
        [noteRelativePath]: noteWithSection(
          "person_ada_example",
          "Fixture blocks",
          "",
        ),
      },
    });
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      commandOwnedSections: ["Fixture blocks"],
    });

    await putFixtureBlock(cli, wiki, {
      key: "2027-03 March",
      plain: "### 2027-03 March\nDefault Obsidian surface body.",
      appearance: "draft",
    });

    const cleanRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(cleanRun.kind).toBe("envelope");
    if (cleanRun.kind !== "envelope") return;
    expect(cleanRun.exitCode, cleanRun.envelope.message).toBe(0);
    expect(
      readFamilyCheckFindings(cleanRun.envelope.result.data).filter(
        (finding) => finding.check === "seal" || finding.check === "surface",
      ),
    ).toEqual([]);

    const notePath = join(wiki, noteRelativePath);
    const tampered = readFileSync(notePath, "utf8").replace(
      "Default Obsidian surface body.",
      "Hand-edited Obsidian surface body.",
    );
    writeFileSync(notePath, tampered);

    const brokenRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(brokenRun.kind).toBe("envelope");
    if (brokenRun.kind !== "envelope") return;
    expect(brokenRun.exitCode, brokenRun.envelope.message).toBe(0);
    const sealFindings = readFamilyCheckFindings(
      brokenRun.envelope.result.data,
    ).filter((finding) => finding.check === "seal");
    expect(sealFindings).toHaveLength(1);
    expect(sealFindings[0]?.kind).toBe("seal-broken");
  });

  test("with no noteSurface, no store and no commandOwnedSections, family check does not refuse on duplicate record_id", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      storeId: null,
      notes: {
        "wiki/people/ada-one.md": noteWithSection(
          "person_dup_example",
          "Notes",
          "",
        ),
        "wiki/people/ada-two.md": noteWithSection(
          "person_dup_example",
          "Notes",
          "",
        ),
      },
    });
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      commandOwnedSections: [],
    });

    const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(
      readFamilyCheckFindings(run.envelope.result.data).some(
        (finding) => finding.kind === "duplicate-record-id",
      ),
    ).toBe(true);
  });

  test("with ingestion off, family check reads no section even when noteSurface and commandOwnedSections are configured", async () => {
    const wiki = ingestionWiki();
    let listCount = 0;
    const surface = memoryNoteSurface({
      records: [
        {
          recordId: "person_ada_example",
          family: "person",
          title: "Ada Example",
          sections: {
            "Fixture blocks": "### 2027-03 March\nShould not be read.",
          },
        },
      ],
    });
    const observedSurface = {
      ...surface,
      get profile() {
        return surface.profile;
      },
      list(options?: Parameters<typeof surface.list>[0]) {
        listCount += 1;
        return surface.list(options);
      },
    };
    const cli = fixtureWiki({
      environment: {},
      ingestion: false,
      noteSurface: () => observedSurface,
      commandOwnedSections: ["Fixture blocks"],
    });

    const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(listCount).toBe(0);
    expect(surface.readCount()).toBe(0);
  });

  test("SurfaceMount.families is the enabled families when ingestion is on and every family of the family table when ingestion is off", () => {
    const wiki = ingestionWiki();
    const mounts: SurfaceMount[] = [];
    const surface = memoryNoteSurface({ records: [] });

    const withoutIngestion: WikiCoreOptions = {
      repoRoot: root,
      environment: {},
      noteSurface: (mount) => {
        mounts.push(mount);
        return surface;
      },
    };
    sectionAccessFor(withoutIngestion, wiki);
    expect(mounts[0]?.families).toEqual(["person", "research", "project"]);

    const withIngestion = fixtureWiki({
      environment: { XDG_STATE_HOME: newStateHome() },
      ingestion: true,
      noteSurface: (mount) => {
        mounts.push(mount);
        return surface;
      },
    });
    withIngestion.sectionAccessFor(wiki);
    expect(mounts[1]?.families).toEqual(["person", "research"]);
  });

  test("core CLI --help output is unchanged", () => {
    const child = spawnCoreCliPlain(["--help"], {
      extraEnv: { COLUMNS: "100" },
    });
    expect(child.exitCode, child.stderr).toBe(0);
    expect(child.stderr).toBe("");
    expect(child.stdout.trimEnd()).toBe(expectedCoreHelpLines);
  });
});

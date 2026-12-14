import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  batchJsonSchemaFile,
  generatedBatchJsonSchema,
} from "../scripts/generate-batch-json-schema.ts";
import { generatedErasureJsonSchema } from "../scripts/generate-erasure-json-schema.ts";
import { generatedNoteEditJsonSchema } from "../scripts/generate-note-edit-json-schema.ts";
import { erasureJsonSchemaFile } from "../src/ingestion/erasure/rules.ts";
import { noteEditJsonSchemaFile } from "../src/note/edit/parse/rules.ts";
import {
  auditFileOptions,
  fileOptionManifest,
  findUndocumentedRoutes,
  isFileBackedOption,
  readAllReferenceFiles,
  readRepoJson,
  readSkillCorpusText,
  readSurfaceCommands,
} from "./support/cli-docs-conformance.ts";
import {
  auditReferenceJsonBlocks,
  auditWorkedExampleNotes,
} from "./support/cli-docs-examples.ts";
import { testFolder } from "./support/test-folder.ts";
import { root } from "./support/wiki.ts";

describe("S4: route-to-skill completeness, file-option manifest, schema drift, and Markdown example checks", () => {
  test("every mounted non-status route in recorded-surface.json is documented in skills/wiki and a dropped route fails RED", () => {
    const { routes } = readSurfaceCommands();
    expect(routes.length).toBe(25);
    const skillCorpus = readSkillCorpusText();
    expect(findUndocumentedRoutes({ routes, skillCorpus })).toEqual([]);

    const strippedCorpus = skillCorpus.replaceAll("state report", "omitted");
    expect(
      findUndocumentedRoutes({ routes, skillCorpus: strippedCorpus }),
    ).toEqual(["state report"]);
  });

  test("exhaustive file-option manifest classifies all 11 file-backed options and rejects an unclassified synthetic JSON option", () => {
    const { options } = readSurfaceCommands();
    const matchedFileOptions = options.filter(isFileBackedOption);
    expect(matchedFileOptions.length).toBe(11);
    expect(auditFileOptions({ options, manifest: fileOptionManifest })).toEqual(
      [],
    );

    const withSynthetic = [
      ...options,
      {
        route: "note check",
        name: "--config-file",
        summary: "Path to a JSON config file.",
      },
    ];
    expect(
      auditFileOptions({
        options: withSynthetic,
        manifest: fileOptionManifest,
      }),
    ).toEqual(["unclassified file-backed option: note check|--config-file"]);
  });

  test("committed JSON Schemas match their Zod generators without drift", () => {
    expect(readRepoJson(noteEditJsonSchemaFile)).toEqual(
      generatedNoteEditJsonSchema(),
    );
    expect(readRepoJson(erasureJsonSchemaFile)).toEqual(
      generatedErasureJsonSchema(),
    );
    expect(readRepoJson(batchJsonSchemaFile)).toEqual(
      generatedBatchJsonSchema(),
    );
  });

  test("every fenced JSON block in skills/wiki/references/*.md is classified and valid, with locator and syntax negative controls", () => {
    const referenceFiles = readAllReferenceFiles();
    expect(auditReferenceJsonBlocks(referenceFiles)).toEqual([]);

    const brokenJsonFiles = {
      ...referenceFiles,
      "notes-and-families.md": (
        referenceFiles["notes-and-families.md"] ?? ""
      ).replace('"status"', '"status" BROKEN'),
    };
    const syntaxFailures = auditReferenceJsonBlocks(brokenJsonFiles);
    expect(syntaxFailures.length).toBe(1);
    expect(syntaxFailures[0]).toContain(
      "notes-and-families.md|## Editing an existing note",
    );

    const brokenLocatorFiles = {
      ...referenceFiles,
      "ingestion-and-connectors.md": (
        referenceFiles["ingestion-and-connectors.md"] ?? ""
      ).replace('"source-id"', '"unknown-identity"'),
    };
    const locatorFailures = auditReferenceJsonBlocks(brokenLocatorFiles);
    expect(locatorFailures.length).toBe(1);
    expect(locatorFailures[0]).toContain(
      "ingestion-and-connectors.md|## Locator scheme grammar and opaque codes",
    );

    const renamedLocatorFiles = {
      ...referenceFiles,
      "ingestion-and-connectors.md": (
        referenceFiles["ingestion-and-connectors.md"] ?? ""
      ).replace('"locator":', '"locatorScheme":'),
    };
    const renamedLocatorFailures =
      auditReferenceJsonBlocks(renamedLocatorFiles);
    expect(renamedLocatorFailures.length).toBe(1);
    expect(renamedLocatorFailures[0]).toContain(
      "ingestion-and-connectors.md|## Locator scheme grammar and opaque codes",
    );
    expect(renamedLocatorFailures[0]).toContain("locatorScheme");

    const emptyLocatorFiles = {
      ...referenceFiles,
      "ingestion-and-connectors.md": (
        referenceFiles["ingestion-and-connectors.md"] ?? ""
      ).replace(
        /```json\n\{\n\s+"locator":[\s\S]*?\n\}\n```/,
        "```json\n{}\n```",
      ),
    };
    const emptyLocatorFailures = auditReferenceJsonBlocks(emptyLocatorFiles);
    expect(emptyLocatorFailures.length).toBe(1);
    expect(emptyLocatorFailures[0]).toContain(
      "ingestion-and-connectors.md|## Locator scheme grammar and opaque codes",
    );
    expect(emptyLocatorFailures[0]).toContain(".locator");
  });

  test("both paired worked-example Markdown notes pass live familyCheckFor and mutated note heading or filename fails RED", async () => {
    const notesAndFamilies = readFileSync(
      join(root, "skills", "wiki", "references", "notes-and-families.md"),
      "utf8",
    );
    expect(
      await auditWorkedExampleNotes({
        file: "notes-and-families.md",
        markdown: notesAndFamilies,
      }),
    ).toEqual([]);

    const brokenHeading = notesAndFamilies.replace(
      "## Goal",
      "## Wrong Heading",
    );
    const headingFailures = await auditWorkedExampleNotes({
      file: "notes-and-families.md",
      markdown: brokenHeading,
    });
    expect(headingFailures.length).toBe(1);
    expect(headingFailures[0]).toContain(
      "notes-and-families.md|### Variant worked example",
    );

    const brokenFilename = notesAndFamilies.replace(
      "`wiki/projects/garden-shed.md`",
      "`wiki/projects/Garden Shed.md`",
    );
    const filenameFailures = await auditWorkedExampleNotes({
      file: "notes-and-families.md",
      markdown: brokenFilename,
    });
    expect(filenameFailures.length).toBe(1);
    expect(filenameFailures[0]).toContain(
      "notes-and-families.md|## Worked example",
    );
    expect(filenameFailures[0]).toContain("name-mismatch");
  });

  test("catches malformed JSON in tilde and 4-backtick fences, unclosed EOF fences, and wiki path traversal", async () => {
    const referenceFiles = readAllReferenceFiles();
    const editBlockPattern = /```json\n\{\n\s+"headerWrites":[\s\S]*?\n\}\n```/;
    const tildeBroken = {
      ...referenceFiles,
      "notes-and-families.md": (
        referenceFiles["notes-and-families.md"] ?? ""
      ).replace(editBlockPattern, '~~~json\n{"headerWrites": BROKEN}\n~~~'),
    };
    const tildeFailures = auditReferenceJsonBlocks(tildeBroken);
    expect(tildeFailures.length).toBe(1);
    expect(tildeFailures[0]).toContain(
      "notes-and-families.md|## Editing an existing note",
    );
    expect(tildeFailures[0]).not.toContain("missing expected JSON block");

    const fourTickBroken = {
      ...referenceFiles,
      "notes-and-families.md": (
        referenceFiles["notes-and-families.md"] ?? ""
      ).replace(editBlockPattern, '````json\n{"headerWrites": BROKEN}\n````'),
    };
    const fourTickFailures = auditReferenceJsonBlocks(fourTickBroken);
    expect(fourTickFailures.length).toBe(1);
    expect(fourTickFailures[0]).toContain(
      "notes-and-families.md|## Editing an existing note",
    );
    expect(fourTickFailures[0]).not.toContain("missing expected JSON block");

    const unclosedFenceFiles = {
      ...referenceFiles,
      "privacy-and-repair.md": `${referenceFiles["privacy-and-repair.md"] ?? ""}\n## Trailing\n\n\`\`\`json\n{"unclosed": true\n`,
    };
    const unclosedFailures = auditReferenceJsonBlocks(unclosedFenceFiles);
    expect(unclosedFailures.some((item) => item.includes("unclosed"))).toBe(
      true,
    );

    const notesAndFamilies = readFileSync(
      join(root, "skills", "wiki", "references", "notes-and-families.md"),
      "utf8",
    );
    const traversalMarkdown = notesAndFamilies.replace(
      "`wiki/projects/garden-shed.md`",
      "`wiki/../../escape.md`",
    );
    const escapeParent = testFolder("docs-escape-");
    let createdCount = 0;
    const traversalFailures = await auditWorkedExampleNotes({
      file: "notes-and-families.md",
      markdown: traversalMarkdown,
      createWikiDir: () => {
        createdCount += 1;
        const dir = join(escapeParent, `sandbox-${String(createdCount)}`);
        mkdirSync(dir, { recursive: true });
        return dir;
      },
    });
    expect(traversalFailures.length).toBe(1);
    expect(traversalFailures[0]).toContain("Repair:");
    expect(existsSync(join(escapeParent, "escape.md"))).toBe(false);
  });
});

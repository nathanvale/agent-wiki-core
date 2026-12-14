import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020";
import { parseNoteEditChanges } from "agent-wiki-core/notes";
import { generatedErasureJsonSchema } from "../scripts/generate-erasure-json-schema.ts";
import { generatedNoteEditJsonSchema } from "../scripts/generate-note-edit-json-schema.ts";
import {
  erasureJsonSchemaFile,
  erasureRequestSchema,
  erasureSchemaId,
  parseErasureRequestText,
} from "../src/ingestion/erasure/rules.ts";
import { noteEditExample } from "../src/note/edit/example.ts";
import {
  noteEditJsonSchemaFile,
  noteEditSchemaId,
} from "../src/note/edit/parse/rules.ts";
import {
  parseJsonRecord,
  readList,
  readRecord,
  readString,
} from "./support/json.ts";
import {
  makeNoteEditCli,
  makeNoteEditWiki,
  readPlanFingerprints,
  writeEditFile,
} from "./support/note-edit-cli.ts";
import { root } from "./support/wiki.ts";

const noteEditExamplesRoot = join(root, "examples", "note-edit");
const erasureExamplesRoot = join(root, "examples", "ingestion", "erasure");
const notesAndFamiliesPath = join(
  root,
  "skills",
  "wiki",
  "references",
  "notes-and-families.md",
);
const privacyAndRepairPath = join(
  root,
  "skills",
  "wiki",
  "references",
  "privacy-and-repair.md",
);

const exampleProjectNote = [
  "---",
  "family: project",
  'title: "Garden Shed"',
  'summary: "Build a cedar garden shed."',
  'created: "2026-10-01"',
  "tags: [example-wiki]",
  "status: seed",
  'updated: "2026-10-01"',
  "---",
  "",
  "## Overview",
  "",
  "- Frame the cedar roof.",
  "- Timber delivery tentative.",
  "- Check spare latch inventory.",
  "",
  "## Notes",
  "",
  "- Untouched working note.",
  "",
].join("\n");

function readJsonFile(filePath: string): Record<string, unknown> {
  return parseJsonRecord(readFileSync(filePath, "utf8"), filePath);
}

function listJsonFiles(directoryPath: string): readonly string[] {
  return readdirSync(directoryPath)
    .filter((entry) => entry.endsWith(".json"))
    .toSorted();
}

function extractSectionJsonBlocks(
  markdown: string,
  headingLine: string,
): readonly string[] {
  const lines = markdown.split("\n");
  const startIndex = lines.findIndex((line) => line.trim() === headingLine);
  if (startIndex === -1) {
    throw new Error(`Missing heading ${headingLine}`);
  }
  const rest = lines.slice(startIndex + 1);
  const nextHeadingIndex = rest.findIndex((line) => line.startsWith("## "));
  const sectionText = (
    nextHeadingIndex === -1 ? rest : rest.slice(0, nextHeadingIndex)
  ).join("\n");
  return [...sectionText.matchAll(/```json\n([\s\S]*?)\n```/g)].map(
    (match) => match[1] ?? "",
  );
}

const committedNoteEditSchema = readJsonFile(
  join(root, noteEditJsonSchemaFile),
);
const committedErasureSchema = readJsonFile(join(root, erasureJsonSchemaFile));
const noteEditSchemaAccepts = new Ajv2020({ strict: true }).compile(
  committedNoteEditSchema,
);
const generatedNoteEditSchemaAccepts = new Ajv2020({ strict: true }).compile(
  generatedNoteEditJsonSchema(),
);
const erasureSchemaAccepts = new Ajv2020({ strict: true }).compile(
  committedErasureSchema,
);

describe("S1: --edit-file and --erase JSON Schemas, corpora, and note edit example", () => {
  test("checked-in edit-file.schema.json and erasure-v1.schema.json match their Zod generators", () => {
    const generatedNoteEdit = generatedNoteEditJsonSchema();
    const generatedErasure = generatedErasureJsonSchema();

    expect(committedNoteEditSchema).toEqual(generatedNoteEdit);
    expect(committedNoteEditSchema["$id"]).toBe(noteEditSchemaId);
    expect(committedNoteEditSchema["$schema"]).toBe(
      "https://json-schema.org/draft/2020-12/schema",
    );

    expect(committedErasureSchema).toEqual(generatedErasure);
    expect(committedErasureSchema["$id"]).toBe(erasureSchemaId);
    expect(committedErasureSchema["$schema"]).toBe(
      "https://json-schema.org/draft/2020-12/schema",
    );
  });

  test("valid note-edit fixtures pass Ajv2020, parseNoteEditChanges, and live note edit plan", async () => {
    const validDir = join(noteEditExamplesRoot, "valid");
    const validFiles = listJsonFiles(validDir);
    expect(validFiles).toEqual([
      "header-and-sections.json",
      "header-only.json",
    ]);

    const wiki = makeNoteEditWiki({
      "wiki/projects/garden-shed.md": exampleProjectNote,
    });
    const cli = makeNoteEditCli({ stateOnly: true });

    for (const fileName of validFiles) {
      const filePath = join(validDir, fileName);
      const document = readJsonFile(filePath);
      expect(noteEditSchemaAccepts(document), fileName).toBe(true);
      expect(generatedNoteEditSchemaAccepts(document), fileName).toBe(true);
      expect(parseNoteEditChanges(document).ok, fileName).toBe(true);

      const planned = await cli.inProcess([
        "note",
        "edit",
        "plan",
        "--wiki",
        wiki,
        "--note",
        "wiki/projects/garden-shed.md",
        "--edit-file",
        filePath,
      ]);
      expect(planned.kind, fileName).toBe("envelope");
      if (planned.kind !== "envelope") return;
      expect(planned.exitCode, `${fileName}: ${planned.envelope.message}`).toBe(
        0,
      );
      expect(planned.envelope.result.causeCode, fileName).toBe(
        "SUCCESS_UNCHANGED",
      );
      expect(
        readPlanFingerprints(planned.envelope.result.data).status,
        fileName,
      ).toBe("ready");
    }
  });

  test("header-and-sections.json covers append omitting createIfMissing, append with false, replace, and remove", () => {
    const document = readJsonFile(
      join(noteEditExamplesRoot, "valid", "header-and-sections.json"),
    );
    const edits = readList(
      document["sectionLineEdits"],
      "header-and-sections.sectionLineEdits",
    ).map((entry, index) =>
      readRecord(
        entry,
        `header-and-sections.sectionLineEdits[${String(index)}]`,
      ),
    );

    const appendWithoutCreateOption = edits.filter(
      (entry) =>
        entry["kind"] === "append" && !Object.hasOwn(entry, "createIfMissing"),
    );
    const appendWithFalse = edits.filter(
      (entry) =>
        entry["kind"] === "append" && entry["createIfMissing"] === false,
    );
    const kinds = edits.map((entry) => entry["kind"]);

    expect(appendWithoutCreateOption.length).toBeGreaterThanOrEqual(1);
    expect(appendWithFalse.length).toBeGreaterThanOrEqual(1);
    expect(kinds).toContain("replace");
    expect(kinds).toContain("remove");
    expect(generatedNoteEditSchemaAccepts(document)).toBe(true);
  });

  test("pure noteEditExample matches header-and-sections.json and live note edit example runs through note edit plan", async () => {
    const headerAndSections = readJsonFile(
      join(noteEditExamplesRoot, "valid", "header-and-sections.json"),
    );
    expect(Object.isFrozen(noteEditExample)).toBe(true);
    expect<unknown>(noteEditExample).toEqual(headerAndSections);

    const wiki = makeNoteEditWiki({
      "wiki/projects/garden-shed.md": exampleProjectNote,
    });
    const cli = makeNoteEditCli({ stateOnly: true });
    const printed = await cli.inProcess(["note", "edit", "example"]);
    expect(printed.kind).toBe("envelope");
    if (printed.kind !== "envelope") return;
    expect(printed.exitCode, printed.envelope.message).toBe(0);
    expect(printed.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");

    const data = readRecord(
      printed.envelope.result.data,
      "note edit example data",
    );
    expect(readString(data["schemaId"], "schemaId")).toBe(noteEditSchemaId);
    expect(readString(data["schemaFile"], "schemaFile")).toBe(
      noteEditJsonSchemaFile,
    );
    const cliExample = readRecord(data["example"], "example");
    expect(cliExample).toEqual(headerAndSections);
    expect(noteEditSchemaAccepts(cliExample)).toBe(true);
    expect(parseNoteEditChanges(cliExample).ok).toBe(true);

    const editFile = writeEditFile(cliExample);
    const planned = await cli.inProcess([
      "note",
      "edit",
      "plan",
      "--wiki",
      wiki,
      "--note",
      "wiki/projects/garden-shed.md",
      "--edit-file",
      editFile,
    ]);
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    expect(planned.exitCode, planned.envelope.message).toBe(0);
    expect(readPlanFingerprints(planned.envelope.result.data).status).toBe(
      "ready",
    );
  });

  test("schema-and-parser rejected invalid note-edit fixtures fail both Ajv2020 and parseNoteEditChanges", () => {
    const invalidDir = join(noteEditExamplesRoot, "invalid");
    const schemaAndParserRejected = ["unknown-key.json", "unknown-kind.json"];
    const parserOnlyRejected = ["empty-edit.json", "heading-in-line.json"];
    expect(listJsonFiles(invalidDir)).toEqual(
      [...schemaAndParserRejected, ...parserOnlyRejected].toSorted(),
    );

    for (const fileName of schemaAndParserRejected) {
      const document = readJsonFile(join(invalidDir, fileName));
      expect(noteEditSchemaAccepts(document), fileName).toBe(false);
      const parsed = parseNoteEditChanges(document);
      expect(parsed.ok, fileName).toBe(false);
    }
  });

  test("parser-only rejected invalid note-edit fixtures pass Ajv2020 and fail parseNoteEditChanges and live note edit plan", async () => {
    const invalidDir = join(noteEditExamplesRoot, "invalid");
    const expectedRefusals: readonly {
      readonly fileName: string;
      readonly expectedMessage: RegExp;
    }[] = [
      {
        fileName: "empty-edit.json",
        expectedMessage:
          /Note edit input contains neither headerWrites nor sectionLineEdits/,
      },
      {
        fileName: "heading-in-line.json",
        expectedMessage:
          /sectionLineEdits\.0\.line: Edit line must be a non-empty, well-formed single line without Markdown headings/,
      },
    ];

    const wiki = makeNoteEditWiki({
      "wiki/projects/garden-shed.md": exampleProjectNote,
    });
    const cli = makeNoteEditCli({ stateOnly: true });

    for (const entry of expectedRefusals) {
      const filePath = join(invalidDir, entry.fileName);
      const document = readJsonFile(filePath);
      expect(noteEditSchemaAccepts(document), entry.fileName).toBe(true);

      const parsed = parseNoteEditChanges(document);
      expect(parsed.ok, entry.fileName).toBe(false);
      if (!parsed.ok) {
        expect(parsed.message, entry.fileName).toMatch(entry.expectedMessage);
      }

      const planned = await cli.inProcess([
        "note",
        "edit",
        "plan",
        "--wiki",
        wiki,
        "--note",
        "wiki/projects/garden-shed.md",
        "--edit-file",
        filePath,
      ]);
      expect(planned.kind, entry.fileName).toBe("envelope");
      if (planned.kind !== "envelope") return;
      expect(
        planned.exitCode,
        `${entry.fileName}: ${planned.envelope.message}`,
      ).toBe(3);
      expect(planned.envelope.result.causeCode, entry.fileName).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );
      expect(planned.envelope.message, entry.fileName).toMatch(
        entry.expectedMessage,
      );
    }
  });

  test("valid and invalid erasure fixtures match Ajv2020 and erasureRequestSchema", () => {
    const validDir = join(erasureExamplesRoot, "valid");
    const invalidDir = join(erasureExamplesRoot, "invalid");
    expect(listJsonFiles(validDir)).toEqual(["record-erasure.json"]);
    expect(listJsonFiles(invalidDir)).toEqual([
      "unknown-key.json",
      "version-2.json",
    ]);

    const validPath = join(validDir, "record-erasure.json");
    const validRaw = readFileSync(validPath, "utf8");
    const validDoc = readJsonFile(validPath);
    expect(erasureSchemaAccepts(validDoc)).toBe(true);
    expect(erasureRequestSchema.safeParse(validDoc).success).toBe(true);
    expect(parseErasureRequestText(validRaw).ok).toBe(true);

    const invalidCases: readonly {
      readonly fileName: string;
      readonly expectedKind: "unknown-key" | "version";
    }[] = [
      { fileName: "unknown-key.json", expectedKind: "unknown-key" },
      { fileName: "version-2.json", expectedKind: "version" },
    ];
    for (const item of invalidCases) {
      const filePath = join(invalidDir, item.fileName);
      const raw = readFileSync(filePath, "utf8");
      const document = readJsonFile(filePath);
      expect(erasureSchemaAccepts(document), item.fileName).toBe(false);
      expect(
        erasureRequestSchema.safeParse(document).success,
        item.fileName,
      ).toBe(false);
      const parsed = parseErasureRequestText(raw);
      expect(parsed.ok, item.fileName).toBe(false);
      if (!parsed.ok) {
        expect(parsed.findings[0]?.kind, item.fileName).toBe(item.expectedKind);
      }
    }
  });
});

describe("S2: skill docs note edit example and worked-example paths", () => {
  test("notes-and-families --edit-file JSON block validates with Ajv2020 and parseNoteEditChanges and matches header-and-sections.json", () => {
    const reference = readFileSync(notesAndFamiliesPath, "utf8");
    const blocks = extractSectionJsonBlocks(
      reference,
      "## Editing an existing note",
    );
    expect(blocks.length).toBe(1);

    const blockText = blocks[0] ?? "";
    const document = parseJsonRecord(
      blockText,
      "notes-and-families.md ## Editing an existing note",
    );
    const canonical = readJsonFile(
      join(noteEditExamplesRoot, "valid", "header-and-sections.json"),
    );

    expect(noteEditSchemaAccepts(document)).toBe(true);
    expect(parseNoteEditChanges(document).ok).toBe(true);
    expect(document).toEqual(canonical);

    expect(reference).toContain("note edit plan");
    expect(reference).toContain("note edit apply");
    expect(reference).toContain("note edit example");
    expect(reference).toContain("--base-fingerprint");
    expect(reference).toContain("--after-fingerprint");
    expect(reference).toContain("--record");
    expect(reference).toContain("--note");
    expect(reference).toContain("wiki/events/spring-workshop.md");
    expect(reference).toContain("wiki/projects/garden-shed.md");
    expect(reference).not.toContain("wiki/events/Spring Workshop.md");
    expect(reference).not.toContain("wiki/projects/Garden Shed.md");
  });

  test("privacy-and-repair documents state report and unfinished-write recovery without dashes", () => {
    const page = readFileSync(privacyAndRepairPath, "utf8");
    expect(page).toContain("## Checking unfinished writes with state report");
    expect(page).toContain("state report");
    expect(page).toContain("--resume-erase");
    expect(page).toContain("note edit apply");
    expect(page).toContain(
      "If you restore the note from git first, rerun `note edit apply` with the same options afterward so the unfinished entry clears, then run `state report`.",
    );
    expect(page).not.toMatch(
      /or restore the note from git,\s*then run `state report`/i,
    );
    expect(page).not.toMatch(/[\u2013\u2014]/);
  });
});

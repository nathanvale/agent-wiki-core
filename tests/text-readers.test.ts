import { describe, expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadCoreExamples } from "../src/family/examples.ts";
import { renderFamilyTemplateFor } from "../src/family/template/rules.ts";
import { renderHeaderField } from "../src/note-surface/obsidian-header-renderings.ts";
import { headerParseRefusal } from "../src/note-surface/obsidian-header.ts";
import {
  extractCutOutputFiles,
  parseRumdlFindings,
} from "../src/note/rules.ts";
import {
  readArchetypeExtras,
  readFamilyTable,
} from "../src/shared/family-table.ts";
import { readItemStoreId } from "../src/shared/item-store/identity.ts";
import { parseHeaderOutcome } from "../src/shared/markdown-sections.ts";
import { readPendingTargets } from "../src/shared/section-settle.ts";
import { firstStoreId } from "./support/ingestion-wiki.ts";
import { fixedTestDay } from "./support/seal-check.ts";
import { testFolder } from "./support/test-folder.ts";
import {
  coveredTextReaderFiles,
  generatedHostileCases,
  hostileFamilyFieldName,
  hostileFamilyTable,
  hostileResumeIntentKey,
  hostileTextInputs,
  prepareHostilePush,
  publishHostileResume,
} from "./support/text-reader-inputs.ts";
import type { HostileTextRow } from "./support/text-reader-inputs.ts";

type ReaderCheck = {
  readonly id: string;
  readonly sourceFile: string;
  readonly knownDefectNotes?: Readonly<
    Partial<Record<HostileTextRow["id"], string>>
  >;
  readonly run: (row: HostileTextRow, workspace: string) => Promise<void>;
};

const syntaxFailureRows = new Set<HostileTextRow["id"]>([
  "cyclic-yaml-alias",
  "empty-file",
  "malformed-file",
]);

const resumableRows = new Set<HostileTextRow["id"]>([
  "proto-key",
  "constructor-key",
  "lone-surrogate",
  "crlf-line-ends",
]);

const familyTableExpectedRefusals: Readonly<
  Partial<Record<HostileTextRow["id"], string>>
> = {
  "proto-key": 'Unknown key "__proto__".',
  "constructor-key": 'Unknown key "constructor".',
  "cyclic-yaml-alias": "Invalid JSON",
  "empty-file": "Invalid JSON",
  "malformed-file": "Invalid JSON",
  "missing-field": 'Key "families" is required and must be an array.',
};

function assertNoPrototypePollution(): void {
  expect(Object.hasOwn(Object.prototype, "polluted")).toBe(false);
}

async function assertMemoryPublishResume(
  resume: string,
  expectedCheckpoints?: number,
): Promise<void> {
  const { outcome, checkpoints } = await publishHostileResume(resume);
  expect(outcome.kind).toBe("written");
  if (outcome.kind === "written") {
    expect(outcome.after.blocks[1]?.plain).toContain("Updated second.");
  }
  if (expectedCheckpoints !== undefined) {
    expect(checkpoints).toHaveLength(expectedCheckpoints);
    expect(checkpoints.at(-1)).toBe(
      JSON.stringify({
        intentKey: hostileResumeIntentKey,
        completedBlocks: 2,
        headerWritten: false,
      }),
    );
  }
}

const textReaderChecks: readonly ReaderCheck[] = [
  {
    id: "loadCoreExamples",
    sourceFile: "src/family/examples.ts",
    knownDefectNotes: {
      "lone-surrogate":
        "accepts lone surrogate in heading name; change this assertion to expect refusal when fixed",
    },
    run: (row, workspace) => {
      const filePath = join(workspace, `examples-${row.id}.json`);
      writeFileSync(filePath, row.familyTableText, "utf8");
      const result = loadCoreExamples(filePath);
      const expectedRefusal = familyTableExpectedRefusals[row.id];
      if (expectedRefusal !== undefined) {
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.message).toContain(filePath);
          expect(result.message).toContain(expectedRefusal);
        }
      } else {
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.families[0]?.family).toBe("note");
          if (row.id === "lone-surrogate") {
            expect(result.families[0]?.headings[0]?.name).toBe("Notes\uD800");
          }
        }
      }
      return Promise.resolve();
    },
  },
  {
    id: "renderFamilyTemplateFor",
    sourceFile: "src/family/template/rules.ts",
    knownDefectNotes: {
      "cyclic-yaml-alias":
        "accepts cyclic YAML field as quoted string; change this assertion to expect refusal when fixed",
      "malformed-file":
        "accepts malformed YAML field as quoted string; change this assertion to expect refusal when fixed",
    },
    run: (row) => {
      const outcome = renderFamilyTemplateFor(
        hostileFamilyTable(row.familyFieldValue),
        { family: "note", title: "Hostile Title", date: fixedTestDay },
      );
      expect(outcome.ok).toBe(true);
      if (outcome.ok) {
        const lines = outcome.rendered.template.split("\n");
        const headerLines = lines.slice(1, lines.indexOf("---", 1));
        expect(headerLines).toHaveLength(6);
        const fieldLine = headerLines.find((line) =>
          line.startsWith(`${hostileFamilyFieldName}:`),
        );
        expect(fieldLine).toBeDefined();
        expect(fieldLine).not.toContain("\r");
        if (row.id === "cyclic-yaml-alias") {
          expect(fieldLine).toBe(
            `${hostileFamilyFieldName}: "&a [*a, \\"Hostile Title\\"]"`,
          );
        } else if (row.id === "malformed-file") {
          expect(fieldLine).toBe(
            `${hostileFamilyFieldName}: "[unclosed, \\"Hostile Title\\""`,
          );
        } else if (row.id !== "empty-file") {
          expect(fieldLine).toContain("Hostile Title");
        }
      }
      return Promise.resolve();
    },
  },
  {
    id: "preparePush",
    sourceFile: "src/ingestion/prepare.ts",
    run: async (row, workspace) => {
      const result = await prepareHostilePush(
        row.batchText,
        workspace,
        `batch-${row.id}.json`,
      );
      if (row.id === "crlf-line-ends") {
        expect(result.kind).toBe("ready");
        if (result.kind === "ready") {
          expect(result.batch.items[0]?.id).toBe("reflection-c3");
        }
      } else if (syntaxFailureRows.has(row.id)) {
        expect(result.kind).toBe("refused");
        if (result.kind === "refused") {
          expect(result.message).toContain("not valid JSON");
          expect(result.message).toContain("Repair:");
        }
      } else {
        expect(result.kind).toBe("batch-refused");
        if (result.kind === "batch-refused") {
          if (row.id === "proto-key" || row.id === "constructor-key") {
            expect(result.findings).toEqual([
              { position: "$", kind: "unknown-key" },
            ]);
          } else if (row.id === "lone-surrogate") {
            expect(result.findings).toEqual([
              {
                position: "items.0.text",
                kind: "shape",
                id: "reflection-c3",
              },
            ]);
          } else {
            expect(result.findings).toEqual([
              { position: "source", kind: "shape" },
            ]);
          }
        }
      }
    },
  },
  {
    id: "memoryNoteSurface.publish",
    sourceFile: "src/note-surface-kit/memory-publish.ts",
    run: async (row) => {
      await assertMemoryPublishResume(
        row.resumeText,
        resumableRows.has(row.id) ? 1 : 2,
      );
    },
  },
  {
    id: "renderHeaderField",
    sourceFile: "src/note-surface/obsidian-header-renderings.ts",
    run: (row) => {
      const lines = renderHeaderField("title", row.scalarValue, false);
      expect(lines).toHaveLength(1);
      const rendered = lines[0] ?? "";
      expect(rendered.startsWith("title: ")).toBe(true);
      expect(rendered).not.toContain("\n");
      expect(rendered).not.toContain("\r");
      if (
        row.id === "cyclic-yaml-alias" ||
        row.id === "crlf-line-ends" ||
        row.id === "empty-file" ||
        row.id === "malformed-file" ||
        row.id === "missing-field"
      ) {
        expect(rendered.startsWith('title: "')).toBe(true);
      }
      return Promise.resolve();
    },
  },
  {
    id: "headerParseRefusal",
    sourceFile: "src/note-surface/obsidian-header.ts",
    knownDefectNotes: {
      "cyclic-yaml-alias":
        "returns null instead of refusing; change this assertion to expect a refusal string when fixed",
    },
    run: (row) => {
      const refusal = headerParseRefusal(row.rawNoteText);
      if (row.id === "empty-file" || row.id === "malformed-file") {
        expect(refusal).not.toBeNull();
        expect((refusal ?? "").length).toBeGreaterThan(0);
      } else {
        expect(refusal).toBeNull();
      }
      return Promise.resolve();
    },
  },
  {
    id: "parseRumdlFindings",
    sourceFile: "src/note/rules.ts",
    run: (row) => {
      expect(parseRumdlFindings(row.jsonText)).toBeNull();
      return Promise.resolve();
    },
  },
  {
    id: "extractCutOutputFiles",
    sourceFile: "src/note/rules.ts",
    run: (row, workspace) => {
      const files = extractCutOutputFiles(row.cutOutputText, workspace);
      if (
        row.id === "proto-key" ||
        row.id === "constructor-key" ||
        row.id === "crlf-line-ends"
      ) {
        expect(files).toEqual(["notes/a.md"]);
      } else if (row.id === "lone-surrogate") {
        expect(Array.isArray(files)).toBe(true);
      } else {
        expect(files).toEqual([]);
      }
      return Promise.resolve();
    },
  },
  {
    id: "readFamilyTable",
    sourceFile: "src/shared/family-table.ts",
    knownDefectNotes: {
      "lone-surrogate":
        "accepts lone surrogate in heading name; change this assertion to expect refusal when fixed",
    },
    run: (row, workspace) => {
      writeFileSync(
        join(workspace, "family-table.json"),
        row.familyTableText,
        "utf8",
      );
      const result = readFamilyTable(workspace);
      const expectedRefusal = familyTableExpectedRefusals[row.id];
      if (expectedRefusal !== undefined) {
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.detail).toContain(expectedRefusal);
        }
      } else {
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.table.families[0]?.family).toBe("note");
          if (row.id === "lone-surrogate") {
            expect(result.table.families[0]?.headings[0]?.name).toBe(
              "Notes\uD800",
            );
          }
        }
      }
      return Promise.resolve();
    },
  },
  {
    id: "readArchetypeExtras",
    sourceFile: "src/shared/family-table.ts",
    run: (row, workspace) => {
      writeFileSync(join(workspace, "archetypes.json"), row.jsonText, "utf8");
      const result = readArchetypeExtras(workspace);
      if (syntaxFailureRows.has(row.id)) {
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.detail).toContain("Invalid JSON");
        }
      } else {
        expect(result.ok).toBe(true);
        if (result.ok && result.table !== null) {
          expect(result.table.archetypes.size).toBe(0);
          expect(result.table.relationshipDefaults.size).toBe(0);
        }
      }
      return Promise.resolve();
    },
  },
  {
    id: "readItemStoreId",
    sourceFile: "src/shared/item-store/identity.ts",
    run: (row, workspace) => {
      writeFileSync(
        join(workspace, "item-store-id.json"),
        row.itemStoreIdText,
        "utf8",
      );
      const result = readItemStoreId(workspace);
      if (row.id === "crlf-line-ends") {
        expect(result).toEqual({ ok: true, storeId: firstStoreId });
      } else {
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.reason).toBe("invalid");
          expect(result.message).toContain("Repair:");
        }
      }
      return Promise.resolve();
    },
  },
  {
    id: "parseHeaderOutcome",
    sourceFile: "src/shared/markdown-sections.ts",
    knownDefectNotes: {
      "cyclic-yaml-alias":
        "returns ok instead of invalid; change this assertion to expect kind invalid when fixed",
    },
    run: (row) => {
      const outcome = parseHeaderOutcome(row.rawNoteText);
      if (row.id === "empty-file") {
        expect(outcome.kind).toBe("none");
      } else if (row.id === "malformed-file") {
        expect(outcome.kind).toBe("invalid");
        if (outcome.kind === "invalid") {
          expect(outcome.detail.length).toBeGreaterThan(0);
        }
      } else {
        expect(outcome.kind).toBe("ok");
        if (outcome.kind === "ok") {
          if (row.id === "crlf-line-ends") {
            expect(outcome.properties["title"]).toBe("Hello");
          } else if (row.id === "cyclic-yaml-alias") {
            expect(Object.hasOwn(outcome.properties, "a")).toBe(true);
          }
        }
      }
      return Promise.resolve();
    },
  },
  {
    id: "readPendingTargets",
    sourceFile: "src/shared/section-settle.ts",
    run: (row) => {
      expect(readPendingTargets(row.jsonText)).toBeNull();
      return Promise.resolve();
    },
  },
];

describe("text readers hostile input table", () => {
  test("coveredTextReaderFiles matches the unique sorted source files tested here", () => {
    const testedFiles = [
      ...new Set(textReaderChecks.map((reader) => reader.sourceFile)),
    ].toSorted((left, right) => (left < right ? -1 : left > right ? 1 : 0));
    expect(coveredTextReaderFiles).toEqual(testedFiles);
  });

  for (const reader of textReaderChecks) {
    for (const row of hostileTextInputs) {
      const defectNote = reader.knownDefectNotes?.[row.id];
      const title =
        defectNote === undefined
          ? `${reader.id} (${reader.sourceFile}) handles ${row.label}`
          : `${reader.id} (${reader.sourceFile}) handles ${row.label} (known defect: ${defectNote})`;
      test(title, async () => {
        const workspace = testFolder(`text-reader-${reader.id}-${row.id}-`);
        try {
          await reader.run(row, workspace);
          assertNoPrototypePollution();
        } finally {
          rmSync(workspace, { recursive: true, force: true });
        }
      });
    }
  }

  test("generated hostile input class never throws or pollutes Object.prototype across all readers", async () => {
    const workspace = testFolder("text-reader-generated-");
    try {
      for (const sample of generatedHostileCases()) {
        const examplesPath = join(workspace, "examples.json");
        writeFileSync(examplesPath, sample.jsonText, "utf8");
        expect(loadCoreExamples(examplesPath).ok).toBe(false);

        const pushOutcome = await prepareHostilePush(
          sample.jsonText,
          workspace,
          "batch.json",
        );
        expect(pushOutcome.kind).not.toBe("ready");

        await assertMemoryPublishResume(sample.jsonText);

        const renderedLines = renderHeaderField(
          "title",
          sample.scalarValue,
          false,
        );
        expect(renderedLines).toHaveLength(1);
        expect(renderedLines[0]).not.toContain("\n");
        expect(renderedLines[0]).not.toContain("\r");

        headerParseRefusal(sample.rawNoteText);
        expect(parseRumdlFindings(sample.jsonText)).toBeNull();
        expect(
          Array.isArray(extractCutOutputFiles(sample.cutOutputText, workspace)),
        ).toBe(true);

        writeFileSync(
          join(workspace, "family-table.json"),
          sample.jsonText,
          "utf8",
        );
        expect(readFamilyTable(workspace).ok).toBe(false);

        writeFileSync(
          join(workspace, "archetypes.json"),
          sample.jsonText,
          "utf8",
        );
        readArchetypeExtras(workspace);

        writeFileSync(
          join(workspace, "item-store-id.json"),
          sample.jsonText,
          "utf8",
        );
        expect(readItemStoreId(workspace).ok).toBe(false);

        parseHeaderOutcome(sample.rawNoteText);
        expect(readPendingTargets(sample.jsonText)).toBeNull();
        renderFamilyTemplateFor(hostileFamilyTable(sample.familyFieldValue), {
          family: "note",
          title: "Hostile Title",
          date: fixedTestDay,
        });
        assertNoPrototypePollution();
      }
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });
});

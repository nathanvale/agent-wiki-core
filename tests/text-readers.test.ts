import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stateAddon } from "agent-cli-kernel/addons/state";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { loadCoreExamples } from "../src/family/examples.ts";
import { renderFamilyTemplateFor } from "../src/family/template/rules.ts";
import { preparePush } from "../src/ingestion/prepare.ts";
import type { IngestionOption } from "../src/ingestion/option.ts";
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
import { stateReportIdentity } from "../src/shared/state-folders.ts";
import { exampleDeclarationsOracle } from "./support/ingestion.ts";
import { fixedTestDay } from "./support/seal-check.ts";
import { testFolder } from "./support/test-folder.ts";
import {
  coveredTextReaderFiles,
  generatedHostileCases,
  hostileFamilyFieldName,
  hostileFamilyTable,
  hostileTextInputs,
} from "./support/text-reader-inputs.ts";
import type { HostileTextRow } from "./support/text-reader-inputs.ts";

type ReaderCheck = {
  readonly id: string;
  readonly sourceFile: string;
  readonly expectedFailures?: ReadonlySet<HostileTextRow["id"]>;
  readonly run: (row: HostileTextRow, workspace: string) => Promise<void>;
};

const syntaxFailureRows = new Set<HostileTextRow["id"]>([
  "cyclic-yaml-alias",
  "empty-file",
  "malformed-file",
]);

const invalidYamlFieldRows = new Set<HostileTextRow["id"]>([
  "cyclic-yaml-alias",
  "malformed-file",
]);

const fixedClock = (): Date => new Date("2026-12-06T00:00:00Z");

function ingestionOptionFor(stateHome: string): IngestionOption {
  return {
    ...exampleDeclarationsOracle,
    state: stateAddon({
      root: stateHome,
      report: stateReportIdentity("wiki"),
    }),
    clock: fixedClock,
  };
}

function assertNoPrototypePollution(): void {
  expect(Object.hasOwn(Object.prototype, "polluted")).toBe(false);
}

async function runMemoryPublishResume(resume: string): Promise<void> {
  const surface = memoryNoteSurface({
    profile: {
      publication: "recoverable-steps",
    },
    records: [
      {
        recordId: "rec-1",
        family: "people",
        sections: {
          Relationship: "### 2026-01 January\n\nExisting line.\n",
        },
      },
    ],
  });
  const readOutcome = await surface.read("rec-1", "Relationship");
  expect(readOutcome.kind).toBe("read");
  if (readOutcome.kind !== "read") return;
  const prepared = surface.prepare({
    base: readOutcome.note,
    edit: [
      {
        kind: "put",
        block: {
          key: "2026-01 January",
          plain: "### 2026-01 January\n\nUpdated line.",
          appearance: { kind: "draft" },
        },
      },
    ],
    headerFields: [],
    privacy: "normal",
    intentKey: "intent-hostile",
    commandIdentity: "chapter.apply",
  });
  expect(prepared.kind).toBe("ok");
  if (prepared.kind !== "ok") return;
  const outcome = await surface.publish(prepared.prepared, {
    operationId: "op-hostile",
    commandIdentity: "chapter.apply",
    signal: new AbortController().signal,
    resume,
    checkpoint: async () => Promise.resolve(),
  });
  expect(outcome.kind).toBe("written");
  if (outcome.kind === "written") {
    expect(outcome.after.blocks[0]?.plain).toContain("Updated line.");
  }
}

const textReaderChecks: readonly ReaderCheck[] = [
  {
    id: "loadCoreExamples",
    sourceFile: "src/family/examples.ts",
    run: (row, workspace) => {
      const filePath = join(workspace, `examples-${row.id}.json`);
      writeFileSync(filePath, row.jsonText, "utf8");
      const result = loadCoreExamples(filePath);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.message).toContain(filePath);
        expect(result.message.length).toBeGreaterThan(filePath.length + 2);
        if (syntaxFailureRows.has(row.id)) {
          expect(result.message).toContain("Invalid JSON");
        }
      }
      return Promise.resolve();
    },
  },
  {
    id: "renderFamilyTemplateFor",
    sourceFile: "src/family/template/rules.ts",
    expectedFailures: invalidYamlFieldRows,
    run: (row) => {
      const outcome = renderFamilyTemplateFor(
        hostileFamilyTable(row.familyFieldValue),
        {
          family: "note",
          title: "Hostile Title",
          date: fixedTestDay,
        },
      );
      if (invalidYamlFieldRows.has(row.id)) {
        expect(outcome.ok).toBe(false);
        if (!outcome.ok) {
          expect(outcome.message).toContain(hostileFamilyFieldName);
          expect(outcome.message).toContain("Repair:");
        }
      } else {
        expect(outcome.ok).toBe(true);
        if (outcome.ok) {
          const lines = outcome.rendered.template.split("\n");
          const closeFenceIndex = lines.indexOf("---", 1);
          const headerLines = lines.slice(1, closeFenceIndex);
          expect(headerLines).toHaveLength(6);
          const fieldLine = headerLines.find((line) =>
            line.startsWith(`${hostileFamilyFieldName}:`),
          );
          expect(fieldLine).toBeDefined();
          expect(fieldLine).not.toContain("\r");
          if (row.id !== "empty-file") {
            expect(fieldLine).toContain("Hostile Title");
          }
        }
      }
      return Promise.resolve();
    },
  },
  {
    id: "preparePush",
    sourceFile: "src/ingestion/prepare.ts",
    run: async (row, workspace) => {
      const wikiRoot = join(workspace, "wiki");
      const stateHome = join(workspace, "state");
      mkdirSync(wikiRoot, { recursive: true });
      mkdirSync(stateHome, { recursive: true });
      const batchPath = join(workspace, `batch-${row.id}.json`);
      writeFileSync(batchPath, row.jsonText, "utf8");
      const surface = memoryNoteSurface({ records: [] });
      const result = await preparePush({
        cli: "wiki",
        wikiRoot,
        batchPath,
        ingestion: ingestionOptionFor(stateHome),
        environment: {
          XDG_STATE_HOME: stateHome,
        },
        surface,
      });
      expect(result.kind).not.toBe("ready");
      if (syntaxFailureRows.has(row.id)) {
        expect(result.kind).toBe("refused");
        if (result.kind === "refused") {
          expect(result.message).toContain("not valid JSON");
          expect(result.message).toContain("Repair:");
        }
      } else {
        expect(result.kind).toBe("batch-refused");
        if (result.kind === "batch-refused") {
          expect(result.findings.length).toBeGreaterThan(0);
        }
      }
    },
  },
  {
    id: "memoryNoteSurface.publish",
    sourceFile: "src/note-surface-kit/memory-publish.ts",
    run: async (row) => {
      await runMemoryPublishResume(row.jsonText);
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
    expectedFailures: new Set<HostileTextRow["id"]>(["cyclic-yaml-alias"]),
    run: (row) => {
      const refusal = headerParseRefusal(row.rawNoteText);
      if (syntaxFailureRows.has(row.id)) {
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
    run: (row, workspace) => {
      const wikiRoot = testFolder(`text-reader-ft-${row.id}-`);
      try {
        writeFileSync(
          join(wikiRoot, "family-table.json"),
          row.jsonText,
          "utf8",
        );
        const result = readFamilyTable(wikiRoot);
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.detail.length).toBeGreaterThan(0);
          if (syntaxFailureRows.has(row.id)) {
            expect(result.detail).toContain("Invalid JSON");
          }
        }
      } finally {
        rmSync(wikiRoot, { recursive: true, force: true });
      }
      expect(workspace.length).toBeGreaterThan(0);
      return Promise.resolve();
    },
  },
  {
    id: "readArchetypeExtras",
    sourceFile: "src/shared/family-table.ts",
    run: (row) => {
      const wikiRoot = testFolder(`text-reader-arch-${row.id}-`);
      try {
        writeFileSync(join(wikiRoot, "archetypes.json"), row.jsonText, "utf8");
        const result = readArchetypeExtras(wikiRoot);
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
      } finally {
        rmSync(wikiRoot, { recursive: true, force: true });
      }
      return Promise.resolve();
    },
  },
  {
    id: "readItemStoreId",
    sourceFile: "src/shared/item-store/identity.ts",
    run: (row) => {
      const wikiRoot = testFolder(`text-reader-id-${row.id}-`);
      try {
        writeFileSync(
          join(wikiRoot, "item-store-id.json"),
          row.jsonText,
          "utf8",
        );
        const result = readItemStoreId(wikiRoot);
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.reason.length).toBeGreaterThan(0);
          expect(result.message).toContain("Repair:");
        }
      } finally {
        rmSync(wikiRoot, { recursive: true, force: true });
      }
      return Promise.resolve();
    },
  },
  {
    id: "parseHeaderOutcome",
    sourceFile: "src/shared/markdown-sections.ts",
    expectedFailures: new Set<HostileTextRow["id"]>(["cyclic-yaml-alias"]),
    run: (row) => {
      const outcome = parseHeaderOutcome(row.rawNoteText);
      if (row.id === "empty-file") {
        expect(outcome.kind).toBe("none");
      } else if (
        row.id === "cyclic-yaml-alias" ||
        row.id === "malformed-file"
      ) {
        expect(outcome.kind).toBe("invalid");
        if (outcome.kind === "invalid") {
          expect(outcome.detail.length).toBeGreaterThan(0);
        }
      } else {
        expect(outcome.kind).toBe("ok");
        if (outcome.kind === "ok" && row.id === "crlf-line-ends") {
          expect(outcome.properties["title"]).toBe("Hello");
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
      const register = reader.expectedFailures?.has(row.id)
        ? test.failing
        : test;
      register(
        `${reader.id} (${reader.sourceFile}) handles ${row.label}`,
        async () => {
          const workspace = testFolder(`text-reader-${reader.id}-${row.id}-`);
          try {
            await reader.run(row, workspace);
            assertNoPrototypePollution();
          } finally {
            rmSync(workspace, { recursive: true, force: true });
          }
        },
      );
    }
  }

  test("generated hostile input class never throws or pollutes Object.prototype across all readers", async () => {
    const workspace = testFolder("text-reader-generated-");
    try {
      const wikiRoot = join(workspace, "wiki");
      const stateHome = join(workspace, "state");
      mkdirSync(wikiRoot, { recursive: true });
      mkdirSync(stateHome, { recursive: true });
      const surface = memoryNoteSurface({ records: [] });
      for (const sample of generatedHostileCases()) {
        const examplesPath = join(workspace, "examples.json");
        writeFileSync(examplesPath, sample.jsonText, "utf8");
        expect(loadCoreExamples(examplesPath).ok).toBe(false);

        const batchPath = join(workspace, "batch.json");
        writeFileSync(batchPath, sample.jsonText, "utf8");
        const pushOutcome = await preparePush({
          cli: "wiki",
          wikiRoot,
          batchPath,
          ingestion: ingestionOptionFor(stateHome),
          environment: { XDG_STATE_HOME: stateHome },
          surface,
        });
        expect(pushOutcome.kind).not.toBe("ready");

        await runMemoryPublishResume(sample.jsonText);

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

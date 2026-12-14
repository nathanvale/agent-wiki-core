import { expect } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stateAddon } from "agent-cli-kernel/addons/state";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import type { FamilyTable } from "../../src/family-table/rules.ts";
import { loadCoreExamples } from "../../src/family/examples.ts";
import { renderFamilyTemplateFor } from "../../src/family/template/rules.ts";
import type { IngestionOption } from "../../src/ingestion/option.ts";
import { preparePush } from "../../src/ingestion/prepare.ts";
import { assertCalendars } from "../../src/shared/calendar/rules.ts";
import { renderHeaderField } from "../../src/note-contract/header-text/renderings/rules.ts";
import { headerParseRefusal } from "../../src/note-contract/header-text/rules.ts";
import { parseNoteEditFileText } from "../../src/note/edit/rules.ts";
import type { PublishOutcome } from "../../src/note-surface/rules.ts";
import {
  extractCutOutputFiles,
  parseRumdlFindings,
} from "../../src/note/rules.ts";
import {
  readArchetypeTable,
  readFamilyTable,
} from "../../src/shared/family-table.ts";
import { readItemStoreId } from "../../src/shared/item-store/identity.ts";
import { readPeopleList } from "../../src/shared/item-store/people-list.ts";
import { parseHeaderOutcome } from "../../src/shared/markdown-sections.ts";
import { readPendingTargets } from "../../src/shared/section-settle.ts";
import { stateReportIdentity } from "../../src/shared/state-folders.ts";
import { exampleDeclarationsOracle } from "./ingestion.ts";
import { firstStoreId } from "./ingestion-wiki.ts";
import { fixedTestDay } from "./seal-check.ts";

export const hostileResumeIntentKey = "intent-hostile";

export const hostileFamilyFieldName = "custom_field";

type GeneratedHostileCase = {
  readonly name: string;
  readonly jsonText: string;
  readonly rawNoteText: string;
  readonly scalarValue: string;
  readonly cutOutputText: string;
  readonly familyFieldValue: string;
};

const generatedSurrogates: readonly string[] = [
  "\uD800",
  "\uDBFF",
  "\uDC00",
  "\uDFFF",
];

const generatedProtoKeys: readonly string[] = [
  "__proto__",
  "constructor",
  "prototype",
];

const generatedMalformedJson: readonly string[] = [
  "{",
  "[",
  '{"a":',
  '{"a": undefined}',
  "\u0000",
];

const generatedMalformedYaml: readonly string[] = [
  "title: [unclosed",
  "title: {a: 1",
  "a: &loop [*loop]",
  ":\n  - : [",
];

export function generatedHostileCases(): readonly GeneratedHostileCase[] {
  const cases: GeneratedHostileCase[] = [];
  for (const key of generatedProtoKeys) {
    cases.push({
      name: `nested prototype key ${key}`,
      jsonText: `{"outer":{"${key}":{"polluted":"yes"}}}`,
      rawNoteText: `---\nouter:\n  ${key}:\n    polluted: "yes"\n---\nBody\n`,
      scalarValue: `${key}: value`,
      cutOutputText: `{"${key}":1,"file":"notes/a.md"}`,
      familyFieldValue: `{"outer":{"${key}":{"polluted":"{{title}}"}}}`,
    });
  }
  for (const [index, surrogate] of generatedSurrogates.entries()) {
    const hex = surrogate.charCodeAt(0).toString(16).toUpperCase();
    cases.push({
      name: `surrogate U+${hex} (${String(index)})`,
      jsonText: `{"value":"\\u${hex}"}`,
      rawNoteText: `---\ntitle: "${surrogate}"\n---\nBody\n`,
      scalarValue: `prefix${surrogate}suffix`,
      cutOutputText: `{"file":"\\u${hex}"}`,
      familyFieldValue: `"{{title}}${surrogate}"`,
    });
  }
  for (const [index, badJson] of generatedMalformedJson.entries()) {
    const badYaml =
      generatedMalformedYaml[index % generatedMalformedYaml.length] ??
      "title: [unclosed";
    cases.push({
      name: `malformed variant ${String(index)}`,
      jsonText: badJson,
      rawNoteText: `---\n${badYaml}\n---\nBody\n`,
      scalarValue: `${badJson}\r\n${badYaml}`,
      cutOutputText: `{"file":"\\x${String(index)}"}`,
      familyFieldValue: `${badYaml} {{title}}`,
    });
  }
  return cases;
}

export function hostileFamilyTable(fieldValue: string): FamilyTable {
  return {
    familyHeader: "required",
    undeclaredFolders: "finding",
    summaryRequired: true,
    createdRequired: true,
    noteNames: "title",
    uniqueNoteNames: true,
    baseTag: null,
    discoveryTags: null,
    tagLimit: 2,
    summaryMaxLength: 200,
    unfiledFolder: "wiki/inbox/",
    familyFreeFolders: [],
    reservedFamilies: {},
    renames: [],
    families: [
      {
        family: "note",
        folder: "wiki/notes/",
        familyFields: [
          {
            name: hostileFamilyFieldName,
            value: fieldValue,
            required: true,
          },
        ],
        headings: [{ name: "Notes", optional: false }],
      },
    ],
  };
}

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

export async function prepareHostilePush(
  batchText: string,
  workspace: string,
  fileName: string,
): Promise<Awaited<ReturnType<typeof preparePush>>> {
  const wikiRoot = join(workspace, "wiki");
  const stateHome = join(workspace, "state");
  mkdirSync(wikiRoot, { recursive: true });
  mkdirSync(stateHome, { recursive: true });
  writeFileSync(
    join(wikiRoot, "item-store-id.json"),
    JSON.stringify({ version: 1, storeId: firstStoreId }),
    "utf8",
  );
  const batchPath = join(workspace, fileName);
  writeFileSync(batchPath, batchText, "utf8");
  const surface = memoryNoteSurface({
    records: [
      { recordId: "person_ada_example", family: "person", sections: {} },
    ],
  });
  const ingestion = ingestionOptionFor(stateHome);
  const calendars = assertCalendars({
    calendarTimeZone: undefined,
    relationshipTimeZone: undefined,
    calendarClock: undefined,
    familyClock: undefined,
    ingestionClock: ingestion.clock,
    relationshipClock: undefined,
    zone: "optional",
  });
  return await preparePush({
    cli: "wiki",
    wikiRoot,
    batchPath,
    ingestion,
    calendar: calendars.ingestion,
    environment: { XDG_STATE_HOME: stateHome },
    surface,
    refusedSource: null,
  });
}

async function publishHostileResume(resume: string): Promise<{
  readonly outcome: PublishOutcome;
  readonly checkpoints: readonly string[];
}> {
  const surface = memoryNoteSurface({
    profile: { publication: "recoverable-steps" },
    records: [
      {
        recordId: "rec-1",
        family: "people",
        sections: {
          Relationship:
            "### 2026-01 January\n\nExisting line.\n\n### 2026-02 February\n\nSecond line.\n",
        },
      },
    ],
  });
  const readOutcome = await surface.read("rec-1", "Relationship");
  if (readOutcome.kind !== "read") {
    throw new Error("Expected seeded memory record to read.");
  }
  const prepared = surface.prepare({
    base: readOutcome.note,
    edit: [
      {
        kind: "put",
        block: {
          key: "2026-01 January",
          plain: "### 2026-01 January\n\nUpdated first.",
          appearance: { kind: "draft" },
        },
      },
      {
        kind: "put",
        block: {
          key: "2026-02 February",
          plain: "### 2026-02 February\n\nUpdated second.",
          appearance: { kind: "draft" },
        },
      },
    ],
    headerFields: [],
    privacy: "normal",
    intentKey: hostileResumeIntentKey,
    commandIdentity: "chapter.apply",
  });
  if (prepared.kind !== "ok") {
    throw new Error("Expected seeded memory edit to prepare.");
  }
  const checkpoints: string[] = [];
  const outcome = await surface.publish(prepared.prepared, {
    operationId: "op-hostile",
    commandIdentity: "chapter.apply",
    signal: new AbortController().signal,
    resume,
    checkpoint: async (saved) => {
      checkpoints.push(saved);
      await Promise.resolve();
    },
  });
  return { outcome, checkpoints };
}

export function assertFamilyTableLoneSurrogateRefusal(detail: string): void {
  expect(detail).toContain("families[0].headings[0].name");
  expect(detail).toContain("Repair:");
  expect(detail).not.toContain("Notes\uD800");
  expect(detail).not.toContain("\uD800");
}

export function assertNoPrototypePollution(): void {
  expect(Object.hasOwn(Object.prototype, "polluted")).toBe(false);
}

export async function assertMemoryPublishResume(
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

export function runPeopleListHostileCheck(
  row: { readonly id: string; readonly jsonText: string },
  workspace: string,
): Promise<void> {
  const content =
    row.id === "crlf-line-ends"
      ? '{"version":1,\r\n"rows":[]}\r\n'
      : row.jsonText;
  writeFileSync(join(workspace, "people-list.json"), content, "utf8");
  const result = readPeopleList(workspace);
  if (row.id === "crlf-line-ends") {
    expect(result).toEqual({ ok: true, rows: [] });
  } else {
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain("Repair:");
    }
  }
  return Promise.resolve();
}

export function runItemStoreIdHostileCheck(
  row: { readonly id: string; readonly itemStoreIdText: string },
  workspace: string,
): Promise<void> {
  writeFileSync(
    join(workspace, "item-store-id.json"),
    row.itemStoreIdText,
    "utf8",
  );
  const result = readItemStoreId(workspace);
  if (row.id === "crlf-line-ends") {
    expect(result.ok).toBe(true);
  } else {
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("invalid");
      expect(result.message).toContain("Repair:");
    }
  }
  return Promise.resolve();
}

export async function assertGeneratedHostileSample(
  sample: GeneratedHostileCase,
  workspace: string,
): Promise<void> {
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

  const renderedLines = renderHeaderField("title", sample.scalarValue, false);
  expect(renderedLines).toHaveLength(1);
  expect(renderedLines[0]).not.toContain("\n");
  expect(renderedLines[0]).not.toContain("\r");

  headerParseRefusal(sample.rawNoteText);
  expect(parseRumdlFindings(sample.jsonText)).toBeNull();
  expect(
    Array.isArray(extractCutOutputFiles(sample.cutOutputText, workspace)),
  ).toBe(true);

  writeFileSync(join(workspace, "family-table.json"), sample.jsonText, "utf8");
  expect(readFamilyTable(workspace).ok).toBe(false);

  writeFileSync(join(workspace, "archetypes.json"), sample.jsonText, "utf8");
  readArchetypeTable(workspace);

  writeFileSync(join(workspace, "item-store-id.json"), sample.jsonText, "utf8");
  expect(readItemStoreId(workspace).ok).toBe(false);

  parseHeaderOutcome(sample.rawNoteText);
  expect(readPendingTargets(sample.jsonText)).toBeNull();
  expect(parseNoteEditFileText(sample.jsonText).ok).toBe(false);
  renderFamilyTemplateFor(hostileFamilyTable(sample.familyFieldValue), {
    family: "note",
    title: "Hostile Title",
    date: fixedTestDay,
  });
  assertNoPrototypePollution();
}

const reusedYamlAliasNote = "---\nbase: &b {x: 1}\ncopy: *b\n---\nBody\n";

export function assertReusedYamlAliasAccepted(): void {
  expect(headerParseRefusal(reusedYamlAliasNote)).toBeNull();
  const outcome = parseHeaderOutcome(reusedYamlAliasNote);
  expect(outcome.kind).toBe("ok");
  if (outcome.kind === "ok") {
    expect(outcome.properties).toEqual({ base: { x: 1 }, copy: { x: 1 } });
  }
}

type CyclicHeaderCase = {
  readonly label: string;
  readonly yaml: string;
};

function generatedCyclicHeaderCases(): readonly CyclicHeaderCase[] {
  const cases: CyclicHeaderCase[] = [
    { label: "direct object self-reference", yaml: "a: &a\n  self: *a" },
    { label: "direct array self-reference", yaml: "a: &a [*a]" },
    {
      label: "mutual two-node object cycle",
      yaml: "a: &a\n  b: &b\n    back: *a",
    },
    {
      label: "nested array-in-object cycle",
      yaml: "items:\n  - &item\n    children:\n      - *item",
    },
    { label: "root self-reference", yaml: "&root\nself: *root" },
    { label: "__proto__ key self-reference", yaml: "a: &a\n  __proto__: *a" },
  ];
  for (const depth of [1, 2, 4]) {
    const indent = (level: number): string => "  ".repeat(level);
    const lines = ["root: &loop"];
    for (let level = 1; level <= depth; level += 1) {
      lines.push(`${indent(level)}level_${String(level)}:`);
    }
    lines.push(`${indent(depth + 1)}back: *loop`);
    cases.push({
      label: `nested depth-${String(depth)} cycle`,
      yaml: lines.join("\n"),
    });
  }
  return cases;
}

function generatedAcyclicAliasCases(): readonly CyclicHeaderCase[] {
  const cases: CyclicHeaderCase[] = [
    { label: "reused mapping alias", yaml: "base: &b {x: 1}\ncopy: *b" },
    { label: "reused sequence alias", yaml: "base: &b [1, 2]\ncopy: *b" },
    {
      label: "alias reused in sequence",
      yaml: "base: &b {x: 1}\nitems: [*b, *b]",
    },
  ];
  const dagLines = ["n0: &n0 {x: 1}"];
  for (let layer = 1; layer <= 8; layer += 1) {
    dagLines.push(
      `n${String(layer)}: &n${String(layer)} [*n${String(layer - 1)}, *n${String(layer - 1)}]`,
    );
  }
  cases.push({
    label: "eight-layer acyclic alias DAG",
    yaml: dagLines.join("\n"),
  });
  return cases;
}

export function assertGeneratedCyclicHeaderClass(): void {
  for (const cyclicCase of generatedCyclicHeaderCases()) {
    const noteText = `---\n${cyclicCase.yaml}\n---\nBody\n`;
    const refusal = headerParseRefusal(noteText);
    expect(refusal).not.toBeNull();
    expect(refusal ?? "").toContain("cyclic YAML alias");
    const outcome = parseHeaderOutcome(noteText);
    expect(outcome.kind).toBe("invalid");
    if (outcome.kind === "invalid") {
      expect(outcome.detail).toContain("cyclic YAML alias");
    }
    assertNoPrototypePollution();
  }
  for (const acyclicCase of generatedAcyclicAliasCases()) {
    const noteText = `---\n${acyclicCase.yaml}\n---\nBody\n`;
    expect(headerParseRefusal(noteText)).toBeNull();
    expect(parseHeaderOutcome(noteText).kind).toBe("ok");
  }
}

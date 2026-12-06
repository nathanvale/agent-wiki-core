import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stateAddon } from "agent-cli-kernel/addons/state";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import type { FamilyTable } from "../../src/family-table/rules.ts";
import type { IngestionOption } from "../../src/ingestion/option.ts";
import { preparePush } from "../../src/ingestion/prepare.ts";
import type { PublishOutcome } from "../../src/note-surface/rules.ts";
import { stateReportIdentity } from "../../src/shared/state-folders.ts";
import { exampleDeclarationsOracle } from "./ingestion.ts";
import { firstStoreId } from "./ingestion-wiki.ts";

type HostileInputId =
  | "proto-key"
  | "constructor-key"
  | "lone-surrogate"
  | "cyclic-yaml-alias"
  | "crlf-line-ends"
  | "empty-file"
  | "malformed-file"
  | "missing-field";

export type HostileTextRow = {
  readonly id: HostileInputId;
  readonly label: string;
  readonly jsonText: string;
  readonly familyTableText: string;
  readonly batchText: string;
  readonly resumeText: string;
  readonly itemStoreIdText: string;
  readonly rawNoteText: string;
  readonly scalarValue: string;
  readonly cutOutputText: string;
  readonly familyFieldValue: string;
};

export const hostileResumeIntentKey = "intent-hostile";

const validFamilyTableBody =
  '"families":[{"family":"note","folder":"wiki/notes/","headings":[{"name":"Notes","optional":false}]}]';

const validBatchWithoutSource =
  '"version":1,"window":{"from":"2026-11-01T00:00:00Z","through":"2026-11-02T00:00:00Z"},"records":["person_ada_example"],"items":[{"id":"reflection-c3","kind":"own-words","record":"person_ada_example","locator":"reflection:reflection-c3","occurred":"2026-11-01T10:00:00Z","text":"Clean reflection."}]';

const validBatchBody = `"source":"reflection",${validBatchWithoutSource}`;

const validResumeBody = `"intentKey":"${hostileResumeIntentKey}","completedBlocks":1,"headerWritten":false`;

const validItemStoreIdBody = `"version":1,"storeId":"${firstStoreId}"`;

const crlfFamilyTableText = [
  "{",
  '  "families": [',
  "    {",
  '      "family": "note",',
  '      "folder": "wiki/notes/",',
  '      "headings": [{ "name": "Notes", "optional": false }]',
  "    }",
  "  ]",
  "}",
  "",
].join("\r\n");

const crlfBatchText = [
  "{",
  '  "version": 1,',
  '  "source": "reflection",',
  '  "window": {',
  '    "from": "2026-11-01T00:00:00Z",',
  '    "through": "2026-11-02T00:00:00Z"',
  "  },",
  '  "records": ["person_ada_example"],',
  '  "items": [',
  "    {",
  '      "id": "reflection-c3",',
  '      "kind": "own-words",',
  '      "record": "person_ada_example",',
  '      "locator": "reflection:reflection-c3",',
  '      "occurred": "2026-11-01T10:00:00Z",',
  '      "text": "Clean reflection."',
  "    }",
  "  ]",
  "}",
  "",
].join("\r\n");

const crlfResumeText = [
  "{",
  `  "intentKey": "${hostileResumeIntentKey}",`,
  '  "completedBlocks": 1,',
  '  "headerWritten": false',
  "}",
  "",
].join("\r\n");

const crlfItemStoreIdText = [
  "{",
  '  "version": 1,',
  `  "storeId": "${firstStoreId}"`,
  "}",
  "",
].join("\r\n");

export const hostileTextInputs: readonly HostileTextRow[] = [
  {
    id: "proto-key",
    label: "__proto__ key",
    jsonText: '{"__proto__":{"polluted":"yes"}}',
    familyTableText: `{"__proto__":{"polluted":"yes"},${validFamilyTableBody}}`,
    batchText: `{"__proto__":{"polluted":"yes"},${validBatchBody}}`,
    resumeText: `{"__proto__":{"polluted":"yes"},${validResumeBody}}`,
    itemStoreIdText: `{"__proto__":{"polluted":"yes"},${validItemStoreIdBody}}`,
    rawNoteText: '---\n__proto__:\n  polluted: "yes"\n---\nBody\n',
    scalarValue: "__proto__",
    cutOutputText: '{"__proto__":{"polluted":"yes"},"file":"notes/a.md"}',
    familyFieldValue: '{"__proto__":{"polluted":"{{title}}"}}',
  },
  {
    id: "constructor-key",
    label: "constructor key",
    jsonText: '{"constructor":{"prototype":{"polluted":"yes"}}}',
    familyTableText: `{"constructor":{"prototype":{"polluted":"yes"}},${validFamilyTableBody}}`,
    batchText: `{"constructor":{"prototype":{"polluted":"yes"}},${validBatchBody}}`,
    resumeText: `{"constructor":{"prototype":{"polluted":"yes"}},${validResumeBody}}`,
    itemStoreIdText: `{"constructor":{"prototype":{"polluted":"yes"}},${validItemStoreIdBody}}`,
    rawNoteText:
      '---\nconstructor:\n  prototype:\n    polluted: "yes"\n---\nBody\n',
    scalarValue: "constructor",
    cutOutputText:
      '{"constructor":{"prototype":{"polluted":"yes"}},"file":"notes/a.md"}',
    familyFieldValue: '{"constructor":{"prototype":{"polluted":"{{title}}"}}}',
  },
  {
    id: "lone-surrogate",
    label: "lone surrogate",
    jsonText: '{"title":"\\uD800"}',
    familyTableText:
      '{"families":[{"family":"note","folder":"wiki/notes/","headings":[{"name":"Notes\\uD800","optional":false}]}]}',
    batchText:
      '{"version":1,"source":"reflection","window":{"from":"2026-11-01T00:00:00Z","through":"2026-11-02T00:00:00Z"},"records":["person_ada_example"],"items":[{"id":"reflection-c3","kind":"own-words","record":"person_ada_example","locator":"reflection:reflection-c3","occurred":"2026-11-01T10:00:00Z","text":"bad\\uD800value"}]}',
    resumeText: `{${validResumeBody},"note":"\\uD800"}`,
    itemStoreIdText: `{"version":1,"storeId":"${firstStoreId.slice(0, -1)}\\uD800"}`,
    rawNoteText: '---\ntitle: "\uD800"\n---\nBody\n',
    scalarValue: "bad\uD800value",
    cutOutputText: '{"file":"\\uD800"}',
    familyFieldValue: '"{{title}}\uD800"',
  },
  {
    id: "cyclic-yaml-alias",
    label: "cyclic YAML alias",
    jsonText: "&a [*a]",
    familyTableText: "&a [*a]",
    batchText: "&a [*a]",
    resumeText: "&a [*a]",
    itemStoreIdText: "&a [*a]",
    rawNoteText: "---\na: &a\n  self: *a\n---\nBody\n",
    scalarValue: "&a [*a]",
    cutOutputText: "&a [*a]",
    familyFieldValue: '&a [*a, "{{title}}"]',
  },
  {
    id: "crlf-line-ends",
    label: "CRLF line ends",
    jsonText: '{\r\n  "version": 1\r\n}\r\n',
    familyTableText: crlfFamilyTableText,
    batchText: crlfBatchText,
    resumeText: crlfResumeText,
    itemStoreIdText: crlfItemStoreIdText,
    rawNoteText: "---\r\ntitle: Hello\r\n---\r\nBody\r\n",
    scalarValue: "first\r\nsecond",
    cutOutputText: '{\r\n  "file": "notes/a.md"\r\n}\r\n',
    familyFieldValue: "first\r\n{{title}}\r\n",
  },
  {
    id: "empty-file",
    label: "empty file",
    jsonText: "",
    familyTableText: "",
    batchText: "",
    resumeText: "",
    itemStoreIdText: "",
    rawNoteText: "",
    scalarValue: "",
    cutOutputText: "",
    familyFieldValue: "",
  },
  {
    id: "malformed-file",
    label: "malformed file",
    jsonText: '{"unclosed": [1, 2',
    familyTableText: '{"families":[{"family":"note"',
    batchText: '{"version":1,"source":"reflection"',
    resumeText: `{"intentKey":"${hostileResumeIntentKey}","completedBlocks":1`,
    itemStoreIdText: `{"version":1,"storeId":"${firstStoreId}"`,
    rawNoteText: "---\ntitle: [unclosed\n---\nBody\n",
    scalarValue: ": [unclosed",
    cutOutputText: '{"file":"\\q"}',
    familyFieldValue: '[unclosed, "{{title}}"',
  },
  {
    id: "missing-field",
    label: "missing field",
    jsonText: "{}",
    familyTableText: "{}",
    batchText: `{${validBatchWithoutSource}}`,
    resumeText: '{"completedBlocks":1,"headerWritten":false}',
    itemStoreIdText: '{"version":1}',
    rawNoteText: "---\nother: value\n---\nBody\n",
    scalarValue: "null",
    cutOutputText: "{}",
    familyFieldValue: '{"other":"{{title}}"}',
  },
];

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

export const hostileFamilyFieldName = "custom_field";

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

export const coveredTextReaderFiles: readonly string[] = [
  "src/family/examples.ts",
  "src/family/template/rules.ts",
  "src/ingestion/prepare.ts",
  "src/note-surface-kit/memory-publish.ts",
  "src/note-surface/obsidian-header-renderings.ts",
  "src/note-surface/obsidian-header.ts",
  "src/note/rules.ts",
  "src/shared/family-table.ts",
  "src/shared/item-store/identity.ts",
  "src/shared/markdown-sections.ts",
  "src/shared/section-settle.ts",
];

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
  return await preparePush({
    cli: "wiki",
    wikiRoot,
    batchPath,
    ingestion: ingestionOptionFor(stateHome),
    environment: { XDG_STATE_HOME: stateHome },
    surface,
  });
}

export async function publishHostileResume(resume: string): Promise<{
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

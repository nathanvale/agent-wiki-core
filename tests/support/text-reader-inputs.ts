import type { FamilyTable } from "../../src/family-table/rules.ts";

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
  readonly rawNoteText: string;
  readonly scalarValue: string;
  readonly cutOutputText: string;
  readonly familyFieldValue: string;
};

export const hostileTextInputs: readonly HostileTextRow[] = [
  {
    id: "proto-key",
    label: "__proto__ key",
    jsonText: '{"__proto__":{"polluted":"yes"}}',
    rawNoteText: '---\n__proto__:\n  polluted: "yes"\n---\nBody\n',
    scalarValue: "__proto__",
    cutOutputText: '{"__proto__":{"polluted":"yes"},"file":"notes/a.md"}',
    familyFieldValue: '{"__proto__":{"polluted":"{{title}}"}}',
  },
  {
    id: "constructor-key",
    label: "constructor key",
    jsonText: '{"constructor":{"prototype":{"polluted":"yes"}}}',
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
    rawNoteText: '---\ntitle: "\uD800"\n---\nBody\n',
    scalarValue: "bad\uD800value",
    cutOutputText: '{"file":"\\uD800"}',
    familyFieldValue: '"{{title}}\uD800"',
  },
  {
    id: "cyclic-yaml-alias",
    label: "cyclic YAML alias",
    jsonText: "&a [*a]",
    rawNoteText: "---\na: &a\n  self: *a\n---\nBody\n",
    scalarValue: "&a [*a]",
    cutOutputText: "&a [*a]",
    familyFieldValue: '&a [*a, "{{title}}"]',
  },
  {
    id: "crlf-line-ends",
    label: "CRLF line ends",
    jsonText: '{\r\n  "version": 1\r\n}\r\n',
    rawNoteText: "---\r\ntitle: Hello\r\n---\r\nBody\r\n",
    scalarValue: "first\r\nsecond",
    cutOutputText: '{\r\n  "file": "notes/a.md"\r\n}\r\n',
    familyFieldValue: "first\r\n{{title}}\r\n",
  },
  {
    id: "empty-file",
    label: "empty file",
    jsonText: "",
    rawNoteText: "",
    scalarValue: "",
    cutOutputText: "",
    familyFieldValue: "",
  },
  {
    id: "malformed-file",
    label: "malformed file",
    jsonText: '{"unclosed": [1, 2',
    rawNoteText: "---\ntitle: [unclosed\n---\nBody\n",
    scalarValue: ": [unclosed",
    cutOutputText: '{"file":"\\q"}',
    familyFieldValue: '[unclosed, "{{title}}"',
  },
  {
    id: "missing-field",
    label: "missing field",
    jsonText: "{}",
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

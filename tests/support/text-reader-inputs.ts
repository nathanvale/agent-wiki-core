import { firstStoreId } from "./ingestion-wiki.ts";
import { hostileResumeIntentKey } from "./text-reader-runs.ts";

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
  readonly rumdlFindingsText: string;
  readonly pendingTargetsText: string;
  readonly archetypesText: string;
  readonly rawNoteText: string;
  readonly scalarValue: string;
  readonly cutOutputText: string;
  readonly familyFieldValue: string;
  readonly noteEditText: string;
};

export const validRumdlFinding = {
  file: "notes/a.md",
  line: 1,
  column: 1,
  rule: "MD013",
  message: "Line length",
  severity: "warning",
  fixable: false,
} as const;

const validRumdlFindingFields =
  '"file":"notes/a.md","line":1,"column":1,"rule":"MD013","message":"Line length","severity":"warning","fixable":false';

export const validRumdlFindingsText = `[{${validRumdlFindingFields}}]`;

export const validPendingTargets = {
  writtenAt: "2026-12-06T00:00:00Z",
  route: "chapter apply",
  puts: [
    {
      blockKey: "2026-01 January",
      seal: "seal-1",
      fields: "[]",
      adapterKey: null,
      plainText: "Updated block.",
    },
  ],
  leftNoteKeys: ["2025-12 December"],
  headerValues: [{ name: "summary", value: "Clean summary." }],
} as const;

const validPendingTargetsWithoutRoute =
  '"writtenAt":"2026-12-06T00:00:00Z","puts":[{"blockKey":"2026-01 January","seal":"seal-1","fields":"[]","plainText":"Updated block."}],"leftNoteKeys":["2025-12 December"],"headerValues":[{"name":"summary","value":"Clean summary."}]';

const validPendingTargetsBody = `"route":"chapter apply",${validPendingTargetsWithoutRoute}`;

export const validPendingTargetsText = `{${validPendingTargetsBody}}`;

export const validArchetypeEntry = {
  version: 1,
  about: "Guidance across seasons.",
  privacyLevel: "normal",
  sections: [],
  kinds: [],
  questions: [],
  fields: [
    {
      name: "context_note",
      means: "Short note on mentoring context.",
      valueType: "text",
      required: false,
      writer: "owner",
    },
  ],
} as const;

const validArchetypesBody =
  '"formatVersion":1,"relationshipDefaults":{"friend":["mentor"]},"archetypes":{"mentor":{"version":1,"about":"Guidance across seasons.","privacyLevel":"normal","sections":[],"kinds":[],"questions":[],"fields":[{"name":"context_note","means":"Short note on mentoring context.","valueType":"text","required":false,"writer":"owner"}]}}';

export const validArchetypesText = `{${validArchetypesBody}}`;

const validFamilyTableBody =
  '"families":[{"family":"note","folder":"wiki/notes/","headings":[{"name":"Notes","optional":false}]}]';

const validNoteEditBody =
  '"headerWrites":[{"name":"summary","value":"Clean summary."}]';

const crlfNoteEditText = [
  "{",
  '  "headerWrites": [',
  '    { "name": "summary", "value": "Clean summary." }',
  "  ]",
  "}",
  "",
].join("\r\n");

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

const crlfRumdlFindingsText = [
  "[",
  "  {",
  '    "file": "notes/a.md",',
  '    "line": 1,',
  '    "column": 1,',
  '    "rule": "MD013",',
  '    "message": "Line length",',
  '    "severity": "warning",',
  '    "fixable": false',
  "  }",
  "]",
  "",
].join("\r\n");

const crlfPendingTargetsText = [
  "{",
  '  "writtenAt": "2026-12-06T00:00:00Z",',
  '  "route": "chapter apply",',
  '  "puts": [',
  "    {",
  '      "blockKey": "2026-01 January",',
  '      "seal": "seal-1",',
  '      "fields": "[]",',
  '      "plainText": "Updated block."',
  "    }",
  "  ],",
  '  "leftNoteKeys": ["2025-12 December"],',
  '  "headerValues": [{ "name": "summary", "value": "Clean summary." }]',
  "}",
  "",
].join("\r\n");

const crlfArchetypesText = [
  "{",
  '  "formatVersion": 1,',
  '  "relationshipDefaults": { "friend": ["mentor"] },',
  '  "archetypes": {',
  '    "mentor": {',
  '      "version": 1,',
  '      "about": "Guidance across seasons.",',
  '      "privacyLevel": "normal",',
  '      "sections": [],',
  '      "kinds": [],',
  '      "questions": [],',
  '      "fields": [{ "name": "context_note", "means": "Short note on mentoring context.", "valueType": "text", "required": false, "writer": "owner" }]',
  "    }",
  "  }",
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
    rumdlFindingsText: `[{"__proto__":{"polluted":"yes"},${validRumdlFindingFields}}]`,
    pendingTargetsText: `{"__proto__":{"polluted":"yes"},${validPendingTargetsBody}}`,
    archetypesText: `{"__proto__":{"polluted":"yes"},${validArchetypesBody}}`,
    rawNoteText: '---\n__proto__:\n  polluted: "yes"\n---\nBody\n',
    scalarValue: "__proto__",
    cutOutputText: '{"__proto__":{"polluted":"yes"},"file":"notes/a.md"}',
    familyFieldValue: '{"__proto__":{"polluted":"{{title}}"}}',
    noteEditText: `{"__proto__":{"polluted":"yes"},${validNoteEditBody}}`,
  },
  {
    id: "constructor-key",
    label: "constructor key",
    jsonText: '{"constructor":{"prototype":{"polluted":"yes"}}}',
    familyTableText: `{"constructor":{"prototype":{"polluted":"yes"}},${validFamilyTableBody}}`,
    batchText: `{"constructor":{"prototype":{"polluted":"yes"}},${validBatchBody}}`,
    resumeText: `{"constructor":{"prototype":{"polluted":"yes"}},${validResumeBody}}`,
    itemStoreIdText: `{"constructor":{"prototype":{"polluted":"yes"}},${validItemStoreIdBody}}`,
    rumdlFindingsText: `[{"constructor":{"prototype":{"polluted":"yes"}},${validRumdlFindingFields}}]`,
    pendingTargetsText: `{"constructor":{"prototype":{"polluted":"yes"}},${validPendingTargetsBody}}`,
    archetypesText: `{"constructor":{"prototype":{"polluted":"yes"}},${validArchetypesBody}}`,
    rawNoteText:
      '---\nconstructor:\n  prototype:\n    polluted: "yes"\n---\nBody\n',
    scalarValue: "constructor",
    cutOutputText:
      '{"constructor":{"prototype":{"polluted":"yes"}},"file":"notes/a.md"}',
    familyFieldValue: '{"constructor":{"prototype":{"polluted":"{{title}}"}}}',
    noteEditText: `{"constructor":{"prototype":{"polluted":"yes"}},${validNoteEditBody}}`,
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
    rumdlFindingsText:
      '[{"file":"notes/a.md","line":1,"column":1,"rule":"MD013","message":"bad\\uD800value","severity":"warning","fixable":false}]',
    pendingTargetsText:
      '{"writtenAt":"2026-12-06T00:00:00Z","route":"chapter apply","puts":[{"blockKey":"2026-01 January","seal":"seal-1","fields":"[]","plainText":"bad\\uD800value"}],"leftNoteKeys":["2025-12 December"],"headerValues":[{"name":"summary","value":"Clean summary."}]}',
    archetypesText:
      '{"formatVersion":1,"relationshipDefaults":{"friend":["mentor\\uD800"]},"archetypes":{"mentor":{"version":1,"about":"Guidance across seasons.","privacyLevel":"normal","sections":[],"kinds":[],"questions":[]}}}',
    rawNoteText: '---\ntitle: "\uD800"\n---\nBody\n',
    scalarValue: "bad\uD800value",
    cutOutputText: '{"file":"\\uD800"}',
    familyFieldValue: '"{{title}}\uD800"',
    noteEditText:
      '{"headerWrites":[{"name":"summary","value":"bad\\uD800value"}]}',
  },
  {
    id: "cyclic-yaml-alias",
    label: "cyclic YAML alias",
    jsonText: "&a [*a]",
    familyTableText: "&a [*a]",
    batchText: "&a [*a]",
    resumeText: "&a [*a]",
    itemStoreIdText: "&a [*a]",
    rumdlFindingsText: "&a [*a]",
    pendingTargetsText: "&a [*a]",
    archetypesText: "&a [*a]",
    rawNoteText: "---\na: &a\n  self: *a\n---\nBody\n",
    scalarValue: "&a [*a]",
    cutOutputText: "&a [*a]",
    familyFieldValue: '&a [*a, "{{title}}"]',
    noteEditText: "&a [*a]",
  },
  {
    id: "crlf-line-ends",
    label: "CRLF line ends",
    jsonText: '{\r\n  "version": 1\r\n}\r\n',
    familyTableText: crlfFamilyTableText,
    batchText: crlfBatchText,
    resumeText: crlfResumeText,
    itemStoreIdText: crlfItemStoreIdText,
    rumdlFindingsText: crlfRumdlFindingsText,
    pendingTargetsText: crlfPendingTargetsText,
    archetypesText: crlfArchetypesText,
    rawNoteText: "---\r\ntitle: Hello\r\n---\r\nBody\r\n",
    scalarValue: "first\r\nsecond",
    cutOutputText: '{\r\n  "file": "notes/a.md"\r\n}\r\n',
    familyFieldValue: "first\r\n{{title}}\r\n",
    noteEditText: crlfNoteEditText,
  },
  {
    id: "empty-file",
    label: "empty file",
    jsonText: "",
    familyTableText: "",
    batchText: "",
    resumeText: "",
    itemStoreIdText: "",
    rumdlFindingsText: "",
    pendingTargetsText: "",
    archetypesText: "",
    rawNoteText: "",
    scalarValue: "",
    cutOutputText: "",
    familyFieldValue: "",
    noteEditText: "",
  },
  {
    id: "malformed-file",
    label: "malformed file",
    jsonText: '{"unclosed": [1, 2',
    familyTableText: '{"families":[{"family":"note"',
    batchText: '{"version":1,"source":"reflection"',
    resumeText: `{"intentKey":"${hostileResumeIntentKey}","completedBlocks":1`,
    itemStoreIdText: `{"version":1,"storeId":"${firstStoreId}"`,
    rumdlFindingsText: '[{"file":"notes/a.md","line":1',
    pendingTargetsText:
      '{"writtenAt":"2026-12-06T00:00:00Z","route":"chapter apply"',
    archetypesText: '{"relationshipDefaults":{"friend":["mentor"',
    rawNoteText: "---\ntitle: [unclosed\n---\nBody\n",
    scalarValue: ": [unclosed",
    cutOutputText: '{"file":"\\q"}',
    familyFieldValue: '[unclosed, "{{title}}"',
    noteEditText: '{"headerWrites":[{"name":"summary"',
  },
  {
    id: "missing-field",
    label: "missing field",
    jsonText: "{}",
    familyTableText: "{}",
    batchText: `{${validBatchWithoutSource}}`,
    resumeText: '{"completedBlocks":1,"headerWritten":false}',
    itemStoreIdText: '{"version":1}',
    rumdlFindingsText:
      '[{"file":"notes/a.md","line":1,"column":1,"rule":"MD013"}]',
    pendingTargetsText: `{${validPendingTargetsWithoutRoute}}`,
    archetypesText: "{}",
    rawNoteText: "---\nother: value\n---\nBody\n",
    scalarValue: "null",
    cutOutputText: "{}",
    familyFieldValue: '{"other":"{{title}}"}',
    noteEditText: "{}",
  },
];

export const coveredTextReaderFiles: readonly string[] = [
  "src/family/examples.ts",
  "src/family/template/rules.ts",
  "src/ingestion/erasure/rules.ts",
  "src/ingestion/prepare.ts",
  "src/note-contract/header-text/keys/rules.ts",
  "src/note-contract/header-text/renderings/rules.ts",
  "src/note-surface-kit/memory-publish.ts",
  "src/note/edit/rules.ts",
  "src/note/rules.ts",
  "src/relationship/archetypes/table/rules.ts",
  "src/relationship/archetypes/table/text/rules.ts",
  "src/shared/family-table.ts",
  "src/shared/item-store/identity.ts",
  "src/shared/item-store/people-list.ts",
  "src/shared/markdown-sections.ts",
  "src/shared/section-settle.ts",
];

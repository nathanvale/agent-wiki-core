import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compareCodeUnits } from "./support/files.ts";
import {
  familyWikiFixture,
  readFamilyCheckRun,
  renderTemplatesFor,
  runCoreCli,
} from "./support/family-wiki.ts";
import { parseJson, readObject, readString } from "./support/json.ts";
import { runNoteCheck } from "./support/note-check.ts";
import { root, testTimeoutForCommands } from "./support/wiki.ts";

const tenNoteWikiTimeout = testTimeoutForCommands(5);
const earlierExampleDriftTimeout = testTimeoutForCommands(3);
const newTemplateNoteTimeout = testTimeoutForCommands(4);

const expectedPersonHeadingsOracle: readonly {
  readonly name: string;
  readonly optional: boolean;
}[] = [
  { name: "Context", optional: false },
  { name: "Facts", optional: true },
  { name: "Current relationship context", optional: true },
  { name: "Relationship", optional: true },
  { name: "Open questions", optional: true },
  { name: "Evidence", optional: false },
  { name: "My notes", optional: true },
];

const expectedRelationshipHintOracle =
  "Describe what happens between you, never the person. Omit this section if empty.";

const earlierPersonExampleOracle = {
  family: "person",
  folder: "wiki/people/",
  familyFields: [
    {
      name: "updated",
      value: '"{{date}}"',
    },
  ],
  headings: [
    {
      name: "Context",
      hint: "Say who this person is to the wiki's owner and why the record exists, in one or two sentences.",
      optional: false,
    },
    {
      name: "Facts",
      hint: "One supported fact per line, each linked to its evidence. Omit this section if empty.",
      optional: true,
    },
    {
      name: "Current relationship context",
      hint: "Key context for working with or relating to this person, each line with a date and a link to its source. Omit this section if empty.",
      optional: true,
    },
    {
      name: "Open questions",
      hint: "Details that are unverified, in conflict or of unclear origin. Omit this section if empty.",
      optional: true,
    },
    {
      name: "Evidence",
      hint: "Link the original evidence for the retained facts.",
      optional: false,
    },
  ],
  example: {
    name: "person",
    fingerprint:
      "sha256:b7fe4f166f0d4c574b70275a6406944cb94c621cde001a22b9e80184ab94e4a7",
  },
};

const fictionalPeopleOracle: readonly {
  readonly noteName: string;
  readonly name: string;
  readonly summary: string;
  readonly context: string;
  readonly relationshipContext?: string;
}[] = [
  {
    noteName: "ada-mercer",
    name: "Ada Mercer",
    summary: "Ada coordinates community garden plots.",
    context: "Neighbour who runs the shared tool shed.",
    relationshipContext: "2026-10-12: Prefers morning walks for catch-ups.",
  },
  {
    noteName: "sam-okafor",
    name: "Sam Okafor",
    summary: "Sam leads the regional cycling club.",
    context: "Friend from the Saturday coastal rides.",
  },
  {
    noteName: "clara-holloway",
    name: "Clara Holloway",
    summary: "Clara teaches evening pottery classes.",
    context: "Instructor at the local arts centre.",
    relationshipContext: "2026-09-20: Shares kiln schedule each month.",
  },
  {
    noteName: "devon-patel",
    name: "Devon Patel",
    summary: "Devon maintains the local library archive.",
    context: "Volunteer archivist for regional history.",
  },
  {
    noteName: "nadia-brooks",
    name: "Nadia Brooks",
    summary: "Nadia organises the quarterly book swap.",
    context: "Fellow reader from the neighbourhood book group.",
  },
  {
    noteName: "tariq-hassan",
    name: "Tariq Hassan",
    summary: "Tariq coaches junior rowing crews.",
    context: "Former colleague who moved to the river club.",
  },
  {
    noteName: "mina-chen",
    name: "Mina Chen",
    summary: "Mina designs wooden furniture pieces.",
    context: "Craftsperson from the weekend makers market.",
  },
  {
    noteName: "owen-gallagher",
    name: "Owen Gallagher",
    summary: "Owen repairs vintage film cameras.",
    context: "Technician recommended by the camera club.",
  },
  {
    noteName: "priya-nair",
    name: "Priya Nair",
    summary: "Priya hosts Sunday chess afternoons.",
    context: "Friend from the park chess tables.",
  },
  {
    noteName: "lucas-meyer",
    name: "Lucas Meyer",
    summary: "Lucas brews small-batch cider.",
    context: "Orchard grower from the valley cooperative.",
  },
];

function buildPersonTable(
  entry: Record<string, unknown>,
): Record<string, unknown> {
  return {
    baseTag: "example-wiki",
    discoveryTags: ["people"],
    tagLimit: 2,
    summaryMaxLength: 200,
    unfiledFolder: "wiki/inbox/",
    familyFreeFolders: ["wiki/inbox/"],
    families: [entry],
  };
}

function buildExistingPersonNote(person: {
  readonly name: string;
  readonly summary: string;
  readonly context: string;
  readonly relationshipContext?: string;
}): string {
  const lines = [
    "---",
    "family: person",
    `title: "${person.name}"`,
    `summary: "${person.summary}"`,
    'created: "2026-10-01"',
    "tags: [example-wiki]",
    'updated: "2026-11-15"',
    "---",
    "",
    `# ${person.name}`,
    "",
    "## Context",
    "",
    person.context,
  ];
  if (person.relationshipContext !== undefined) {
    lines.push(
      "",
      "## Current relationship context",
      "",
      person.relationshipContext,
    );
  }
  lines.push("", "## Evidence", "", "- Conversation notes from October 2026.");
  return `${lines.join("\n")}\n`;
}

function printedPersonExample(): Record<string, unknown> {
  const run = runCoreCli(["family", "example", "person"]);
  expect(run.exitCode, run.envelope.message).toBe(0);
  expect(run.envelope.result.commandIdentity).toBe(
    "agent-wiki-core.family.example",
  );
  expect(run.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
  return readObject(
    run.envelope.result.data?.["entry"],
    "data.entry",
    (record) => record,
  );
}

function readWordList(relativePath: string): readonly string[] {
  const raw = readFileSync(join(root, relativePath), "utf8");
  const parsed = parseJson(raw, relativePath);
  if (!Array.isArray(parsed)) {
    throw new Error(`Expected ${relativePath} to be a JSON array.`);
  }
  return parsed.map((entry, index) =>
    readString(entry, `${relativePath}[${String(index)}]`),
  );
}

describe("spec C check 1: person example Relationship and My notes headings", () => {
  test("prints Relationship after Current relationship context with spec C's hint and My notes last", () => {
    const entry = printedPersonExample();
    const rawHeadings = entry["headings"];
    expect(Array.isArray(rawHeadings)).toBe(true);
    const headings = (Array.isArray(rawHeadings) ? rawHeadings : []).map(
      (item, index) =>
        readObject(item, `headings[${String(index)}]`, (record, path) => ({
          name: readString(record["name"], `${path}.name`),
          hint: readString(record["hint"], `${path}.hint`),
          optional: Boolean(record["optional"]),
        })),
    );

    expect<readonly { readonly name: string; readonly optional: boolean }[]>(
      headings.map((heading) => ({
        name: heading.name,
        optional: heading.optional,
      })),
    ).toEqual(expectedPersonHeadingsOracle);

    const relationship = headings.find(
      (heading) => heading.name === "Relationship",
    );
    expect(relationship).toEqual({
      name: "Relationship",
      hint: expectedRelationshipHintOracle,
      optional: true,
    });

    const myNotes = headings.at(-1);
    expect(myNotes?.name).toBe("My notes");
    expect(myNotes?.optional).toBe(true);
    expect(myNotes?.hint.trim().length).toBeGreaterThan(0);
  });

  test(
    "reports zero findings from family check and family drift on a 10-note fictional wiki with no note changed",
    () => {
      const entry = printedPersonExample();
      const table = buildPersonTable(entry);
      const templates = renderTemplatesFor(table);
      expect(templates["templates/person.md"]).toContain("## Relationship");
      expect(templates["templates/person.md"]).toContain("## My notes");
      const notes: Record<string, string> = {};
      for (const person of fictionalPeopleOracle) {
        notes[`wiki/people/${person.noteName}.md`] =
          buildExistingPersonNote(person);
      }
      const wiki = familyWikiFixture({ table, templates, notes });

      const familyCheck = readFamilyCheckRun(
        runCoreCli(["family", "check", "--wiki", wiki]),
      );
      expect(familyCheck.exitCode, familyCheck.message).toBe(0);
      expect(familyCheck.causeCode).toBe("SUCCESS_UNCHANGED");
      expect(familyCheck.notes).toBe(10);
      expect(familyCheck.findings).toEqual([]);

      const familyDrift = runCoreCli(["family", "drift", "--wiki", wiki]);
      expect(familyDrift.exitCode, familyDrift.envelope.message).toBe(0);
      expect(familyDrift.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
      expect(familyDrift.envelope.result.data).toEqual({ findings: [] });

      const noteCheck = runNoteCheck(["--wiki", wiki]);
      expect(noteCheck.exitCode, noteCheck.envelope.message).toBe(0);
      expect(noteCheck.envelope.result.data).toMatchObject({
        filesChecked: 11,
        findingCount: 0,
        findings: [],
      });
    },
    tenNoteWikiTimeout,
  );

  test(
    "lists person as changed with no finding on a wiki holding the earlier person example",
    () => {
      const table = buildPersonTable(earlierPersonExampleOracle);
      const templates = renderTemplatesFor(table);
      const wiki = familyWikiFixture({ table, templates });

      const familyDrift = runCoreCli(["family", "drift", "--wiki", wiki]);
      expect(familyDrift.exitCode, familyDrift.envelope.message).toBe(0);
      expect(familyDrift.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
      expect(familyDrift.envelope.message).toContain("person");
      expect(familyDrift.envelope.result.data).toEqual({
        findings: [],
        examplesChanged: ["person"],
      });
    },
    earlierExampleDriftTimeout,
  );

  test(
    "gives no finding on a note made from the new person template with content under Current relationship context",
    () => {
      const entry = printedPersonExample();
      const table = buildPersonTable(entry);
      const templates = renderTemplatesFor(table);
      const renderedTemplate = templates["templates/person.md"] ?? "";
      expect(renderedTemplate).toContain("## Relationship");
      expect(renderedTemplate).toContain("## My notes");

      const noteFromTemplate = renderedTemplate
        .replace('title: "{{title}}"', 'title: "Ada Mercer"')
        .replace(
          'summary: ""',
          'summary: "Ada coordinates community garden plots."',
        )
        .replaceAll("{{date}}", "2026-11-28")
        .replace("# {{title}}", "# Ada Mercer")
        .replace(
          "<!-- Say who this person is to the wiki's owner and why the record exists, in one or two sentences. -->",
          "Neighbour who runs the shared tool shed.",
        )
        .replace(
          "<!-- Key context for working with or relating to this person, each line with a date and a link to its source. Omit this section if empty. -->",
          "2026-11-20: Prefers morning walks for catch-ups.",
        )
        .replace(
          "<!-- Link the original evidence for the retained facts. -->",
          "- Garden meeting notes from November 2026.",
        );

      const wiki = familyWikiFixture({
        table,
        templates,
        notes: {
          "wiki/people/ada-mercer.md": noteFromTemplate,
        },
      });

      const familyCheck = readFamilyCheckRun(
        runCoreCli(["family", "check", "--wiki", wiki]),
      );
      expect(familyCheck.exitCode, familyCheck.message).toBe(0);
      expect(familyCheck.causeCode).toBe("SUCCESS_UNCHANGED");
      expect(familyCheck.notes).toBe(1);
      expect(familyCheck.findings).toEqual([]);

      const noteCheck = runNoteCheck(["--wiki", wiki]);
      expect(noteCheck.exitCode, noteCheck.envelope.message).toBe(0);
      expect(noteCheck.envelope.result.data).toMatchObject({
        filesChecked: 2,
        findingCount: 0,
        findings: [],
      });
    },
    newTemplateNoteTimeout,
  );
});

describe("spec C check 7: relationship example word lists", () => {
  test("ships non-empty sorted lowercase label-words.json, tone-words.json and health-words.json lists", () => {
    const labelWords = readWordList("examples/relationship/label-words.json");
    const toneWords = readWordList("examples/relationship/tone-words.json");
    const healthWords = readWordList("examples/relationship/health-words.json");

    expect(labelWords.length).toBeGreaterThan(0);
    expect(toneWords.length).toBeGreaterThan(0);
    expect(healthWords.length).toBeGreaterThanOrEqual(12);
    expect(healthWords.length).toBeLessThanOrEqual(20);

    for (const list of [labelWords, toneWords, healthWords]) {
      for (const word of list) {
        expect(word).toBe(word.trim().toLowerCase());
        expect(word.length).toBeGreaterThan(0);
      }
      expect(new Set(list).size).toBe(list.length);
      expect([...list].sort(compareCodeUnits)).toEqual([...list]);
    }

    const labelSet = new Set(labelWords);
    const toneSet = new Set(toneWords);
    expect(toneWords.filter((word) => labelSet.has(word))).toEqual([]);
    expect(healthWords.filter((word) => labelSet.has(word))).toEqual([]);
    expect(healthWords.filter((word) => toneSet.has(word))).toEqual([]);
    expect(labelWords).toContain("toxic");
    expect(toneWords).toContain("curt");
    for (const expected of [
      "anxiety",
      "depression",
      "diagnosis",
      "illness",
      "medication",
      "surgery",
    ]) {
      expect(healthWords).toContain(expected);
    }
  });
});

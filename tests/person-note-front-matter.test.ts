import { describe, expect, test } from "bun:test";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readFamilyTable } from "agent-wiki-core/family";
import {
  familyWikiFixture,
  readFamilyCheckRun,
  renderTemplatesFor,
  runCoreCli,
} from "./support/family-wiki.ts";
import { parseJsonRecord, readObject, readString } from "./support/json.ts";
import {
  renderNextTimeLine,
  validatePersonNoteFrontMatter,
} from "./support/person-front-matter.ts";
import {
  extractH2Section,
  loadArchetypeTable,
  parseCalloutBlocks,
  parseFrontMatterRecord,
  personNoteFiles,
  personNoteWikiRoot,
  readPersonNote,
} from "./support/person-note.ts";
import { testFolder } from "./support/test-folder.ts";

const expectedObsidianTypesOracle: Readonly<Record<string, string>> = {
  family: "text",
  summary: "text",
  record_id: "text",
  status: "text",
  chapter_length: "text",
  next_time: "text",
  last_chapter: "text",
  quiet_on_record: "text",
  created: "date",
  updated: "date",
  chapter_closes: "date",
  last_on_record: "date",
  contact_sources: "multitext",
  relationship_types: "multitext",
  archetypes: "multitext",
  open_loops: "multitext",
  ask_about: "multitext",
  tags: "tags",
  aliases: "aliases",
};

function copyFixtureWiki(prefix: string): string {
  const folder = testFolder(prefix);
  cpSync(personNoteWikiRoot, folder, { recursive: true });
  return folder;
}

function replaceOnce(
  text: string,
  target: string,
  replacement: string,
): string {
  expect(text).toContain(target);
  return text.replace(target, replacement);
}

describe("person-note front matter contract (Ticket 1b)", () => {
  test("check 4: each planted fault on Ada or Sam fails the check 3 front matter validator", () => {
    const archetypeTable = loadArchetypeTable();
    const adaText = readPersonNote(personNoteFiles.ada);
    const samText = readPersonNote(personNoteFiles.partner);

    expect(
      validatePersonNoteFrontMatter(
        personNoteFiles.ada,
        adaText,
        archetypeTable,
      ),
    ).toEqual([]);
    expect(
      validatePersonNoteFrontMatter(
        personNoteFiles.partner,
        samText,
        archetypeTable,
      ),
    ).toEqual([]);

    const faults: readonly (readonly [string, string, string])[] = [
      [
        personNoteFiles.ada,
        replaceOnce(
          adaText,
          'summary: "Ada has been a close friend since 2024, steady through her move to Brampton Bay, though quieter this quarter."',
          'summary: "My close friend since 2024, steady through her move to Brampton Bay."',
        ),
        "summary: must be third person",
      ],
      [
        personNoteFiles.ada,
        replaceOnce(
          adaText,
          'summary: "Ada has been a close friend since 2024, steady through her move to Brampton Bay, though quieter this quarter."',
          'summary: "Mercer has been a close friend since 2024, steady through her move to Brampton Bay."',
        ),
        "summary: must start with the first word of the note name",
      ],
      [
        personNoteFiles.ada,
        replaceOnce(
          adaText,
          "relationship_types: [friend]",
          "relationship: [friend]",
        ),
        "relationship: undeclared key",
      ],
      [
        personNoteFiles.ada,
        replaceOnce(
          adaText,
          'created: "2024-01-14"\ntags: [wiki, people]\nrecord_id: person_ada_mercer\naliases: [Ada]\ncontact_sources: ["google:people/c1000001"]\nupdated: "2026-10-04"\nstatus: active',
          'status: active\ncreated: "2024-01-14"\ntags: [wiki, people]\nrecord_id: person_ada_mercer\naliases: [Ada]\ncontact_sources: ["google:people/c1000001"]\nupdated: "2026-10-04"',
        ),
        "created: out of order",
      ],
      [
        personNoteFiles.ada,
        replaceOnce(adaText, "record_id: person_ada_mercer\n", ""),
        "record_id: missing required key",
      ],
      [
        personNoteFiles.ada,
        replaceOnce(
          adaText,
          "status: active\n",
          'status: active\nbirthday: "1990-12-18"\n',
        ),
        "birthday: forbidden key",
      ],
      [
        personNoteFiles.ada,
        replaceOnce(
          adaText,
          'next_time: "2026-12-06 · Sunday coffee at Linden Hill"',
          'next_time: "06-12-2026 · Sunday coffee at Linden Hill"',
        ),
        "next_time: invalid format or calendar day",
      ],
      [
        personNoteFiles.ada,
        replaceOnce(
          adaText,
          'next_time: "2026-12-06 · Sunday coffee at Linden Hill"',
          'next_time: "2026-12-6 · Sunday coffee at Linden Hill"',
        ),
        "next_time: invalid format or calendar day",
      ],
      [
        personNoteFiles.ada,
        replaceOnce(
          adaText,
          'open_loops: ["Return her blue rain jacket from our September hike"]',
          "open_loops: 1",
        ),
        "open_loops: must be a list",
      ],
      [
        personNoteFiles.ada,
        replaceOnce(
          adaText,
          'open_loops: ["Return her blue rain jacket from our September hike"]',
          "open_loops: []",
        ),
        "open_loops: empty list is not allowed",
      ],
      [
        personNoteFiles.ada,
        replaceOnce(adaText, 'last_chapter: "2026-07"\n', ""),
        "updated: must be present exactly when last_chapter is",
      ],
      [
        personNoteFiles.partner,
        replaceOnce(
          samText,
          'last_on_record: "2026-11-29"\n---',
          'last_on_record: "2026-11-29"\nask_about: ["Which coastal trail we want"]\n---',
        ),
        "ask_about: undeclared key",
      ],
    ];

    for (const [relativePath, brokenText, expectedIssue] of faults) {
      const issues = validatePersonNoteFrontMatter(
        relativePath,
        brokenText,
        archetypeTable,
      );
      expect(issues).toContain(expectedIssue);
    }
  });

  test("check 5: each Next line renders next_time with full month and only Open loop may start with I", () => {
    for (const relativePath of Object.values(personNoteFiles)) {
      const text = readPersonNote(relativePath);
      const frontMatter = parseFrontMatterRecord(text);
      const nextTime = readString(
        frontMatter["next_time"],
        `${relativePath}.next_time`,
      );
      const blocks = parseCalloutBlocks(extractH2Section(text, "Relationship"));
      const briefLines = (blocks[0]?.bodyLines ?? []).filter((line) =>
        line.startsWith("- **"),
      );
      const nextLine = briefLines[0] ?? "";
      const expectedRendered = renderNextTimeLine(nextTime);
      expect(nextLine).toStartWith(`- **Next:** ${expectedRendered} (`);

      for (const line of briefLines) {
        const match = /^- \*\*([^:]+):\*\* (.+)$/.exec(line);
        expect(match).not.toBeNull();
        const label = match?.[1] ?? "";
        const body = match?.[2] ?? "";
        if (label !== "Open loop") {
          expect(body).not.toMatch(/^I\b/);
        }
      }
    }
  });

  test("check 6: family render for person emits only the six required keys with status active, no title, no H1; note-name counts titleless notes as not applicable", () => {
    const familyTable = parseJsonRecord(
      readFileSync(join(personNoteWikiRoot, "family-table.json"), "utf8"),
      "family-table.json",
    );
    const rendered = renderTemplatesFor(familyTable);
    const personTemplate = rendered["templates/person.md"] ?? "";
    expect(personTemplate).toBe(
      [
        "---",
        "family: person",
        'summary: ""',
        'created: "{{date}}"',
        "tags: [wiki]",
        'record_id: ""',
        "status: active",
        "---",
        "",
        "## Relationship",
        "",
        "## My notes",
        "",
      ].join("\n"),
    );

    const titlelessWiki = familyWikiFixture({
      table: {
        baseTag: "wiki",
        families: [
          {
            family: "note",
            folder: "wiki/notes/",
            headings: [{ name: "Notes", optional: false }],
          },
        ],
      },
      notes: {
        "wiki/notes/untitled-record.md": [
          "---",
          "family: note",
          'summary: "A note without a title or H1."',
          'created: "2026-12-01"',
          "tags: [wiki]",
          "---",
          "",
          "## Notes",
          "",
          "Body text.",
          "",
        ].join("\n"),
      },
    });
    const run = readFamilyCheckRun(
      runCoreCli(["family", "check", "--wiki", titlelessWiki]),
    );
    expect(run.exitCode, run.message).toBe(0);
    expect(run.findings).toEqual([]);
    expect(run.noteNameNotApplicable).toBe(1);
    expect(run.message).toContain("note-name not applicable: 1");
  });

  test("check 7: family table reader accepts typed descriptors, refuses unknown valueType naming field position, and types.json matches the 19 keys", () => {
    const loaded = readFamilyTable(personNoteWikiRoot);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    const personFamily = loaded.table.families[0];
    expect(personFamily?.recordIdRequired).toBe(true);
    expect(personFamily?.contactBase).toBe(true);
    expect(personFamily?.familyFields).toHaveLength(11);

    const badTable = {
      families: [
        {
          family: "person",
          folder: "wiki/people/",
          familyFields: [
            {
              name: "status",
              valueType: "number",
              required: true,
              value: "active",
            },
          ],
          headings: [{ name: "Relationship", optional: true }],
        },
      ],
    };
    const badWiki = familyWikiFixture({ table: badTable });
    const rejected = readFamilyTable(badWiki);
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) {
      expect(rejected.detail).toContain(
        "families[0].familyFields[0].valueType",
      );
    }

    const rawTypes = parseJsonRecord(
      readFileSync(join(personNoteWikiRoot, ".obsidian/types.json"), "utf8"),
      ".obsidian/types.json",
    );
    const typesMap = readObject(
      rawTypes["types"],
      ".obsidian/types.json.types",
      (record) => record,
    );
    expect(typesMap).toEqual(expectedObsidianTypesOracle);
  });

  test("check 8: family check reports one header-field-invalid for values, leadingDate and pattern, and none for valid next_time", () => {
    const cases: readonly (readonly [
      string,
      string,
      string,
      string | null,
      string | null,
    ])[] = [
      ["status: active", "status: paused", "values", "status", "values"],
      [
        'next_time: "2026-12-06 · Sunday coffee at Linden Hill"',
        'next_time: "2026-02-30 · Walk"',
        "leading-date",
        "next_time",
        "leadingDate",
      ],
      [
        'next_time: "2026-12-06 · Sunday coffee at Linden Hill"',
        'next_time: "2026-12-06 · Walk · Dinner"',
        "pattern",
        "next_time",
        "pattern",
      ],
      [
        'next_time: "2026-12-06 · Sunday coffee at Linden Hill"',
        'next_time: "2026-12-06 · Walk"',
        "valid-with-plan",
        null,
        null,
      ],
      [
        'next_time: "2026-12-06 · Sunday coffee at Linden Hill"',
        'next_time: "2026-12-06"',
        "valid-date-only",
        null,
        null,
      ],
      [
        "record_id: person_ada_mercer\n",
        "",
        "missing-record-id",
        "record_id",
        "required",
      ],
      [
        "status: active\n",
        'status: active\nbirthday: "1990-12-18"\n',
        "undeclared-key",
        "birthday",
        "undeclared",
      ],
      [
        'summary: "Ada has been a close friend since 2024, steady through her move to Brampton Bay, though quieter this quarter."',
        'summary: "Mercer has been a close friend since 2024."',
        "summary-first-word",
        "summary",
        "summary-first-word",
      ],
      [
        'open_loops: ["Return her blue rain jacket from our September hike"]',
        "open_loops: []",
        "empty-list",
        "open_loops",
        "valueType",
      ],
      [
        'open_loops: ["Return her blue rain jacket from our September hike"]',
        `open_loops: ["${"a".repeat(121)}"]`,
        "max-length",
        "open_loops",
        "maxLength",
      ],
      [
        'updated: "2026-10-04"',
        'updated: "2026-02-30"',
        "bad-date",
        "updated",
        "valueType",
      ],
      [
        'updated: "2026-10-04"\nstatus: active',
        'status: active\nupdated: "2026-10-04"',
        "out-of-order",
        "updated",
        "order",
      ],
    ];

    for (const [fromLine, toLine, label, expectedKey, expectedRule] of cases) {
      const wiki = copyFixtureWiki(`person-note-header-${label}-`);
      const adaPath = join(wiki, personNoteFiles.ada);
      const original = readFileSync(adaPath, "utf8");
      writeFileSync(adaPath, replaceOnce(original, fromLine, toLine), "utf8");

      const run = readFamilyCheckRun(
        runCoreCli(["family", "check", "--wiki", wiki]),
      );
      expect(run.exitCode, run.message).toBe(0);
      if (expectedKey === null || expectedRule === null) {
        expect(run.findings).toEqual([]);
      } else {
        expect(run.findings).toHaveLength(1);
        expect(run.findings[0]?.path).toBe(personNoteFiles.ada);
        expect(run.findings[0]?.kind).toBe("header-field-invalid");
        expect(run.findings[0]?.detail).toContain(expectedKey);
        expect(run.findings[0]?.detail).toContain(expectedRule);
      }
    }
  });
});

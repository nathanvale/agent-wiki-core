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
import { personNoteFiles, personNoteWikiRoot } from "./support/person-note.ts";
import { testFolder } from "./support/test-folder.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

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

function fillRenderedTemplate(template: string): string {
  return template
    .replace('title: "{{title}}"', 'title: "Ada Mercer"')
    .replace('summary: ""', 'summary: "Ada is a valid rendered record."')
    .replace('created: "{{date}}"', 'created: "2026-12-01"')
    .replace('record_id: ""', "record_id: person_ada_mercer")
    .replace("# {{title}}", "# Ada Mercer")
    .replace("## Notes", "## Notes\n\nBody text.");
}

type FamilyShapeCase = {
  readonly familyName: "person" | "study";
  readonly recordIdRequired: boolean;
  readonly withVariants: boolean;
  readonly withTypedFields: boolean;
};

function allFamilyShapes(): FamilyShapeCase[] {
  const shapes: FamilyShapeCase[] = [];
  for (const familyName of ["person", "study"] as const) {
    for (const recordIdRequired of [false, true]) {
      for (const withVariants of [false, true]) {
        for (const withTypedFields of [false, true]) {
          shapes.push({
            familyName,
            recordIdRequired,
            withVariants,
            withTypedFields,
          });
        }
      }
    }
  }
  return shapes;
}

function buildFamilyShapeTable(shape: FamilyShapeCase): {
  readonly folder: string;
  readonly templateKey: string;
  readonly table: Record<string, unknown>;
} {
  const folder =
    shape.familyName === "person" ? "wiki/people/" : "wiki/studies/";
  const templateKey = shape.withVariants
    ? `templates/${shape.familyName}-field.md`
    : `templates/${shape.familyName}.md`;
  const familyFields = shape.withTypedFields
    ? [
        {
          name: "status",
          valueType: "text",
          required: true,
          values: ["active", "archived"],
          value: "active",
        },
        {
          name: "reviewed",
          valueType: "date",
          required: false,
        },
      ]
    : [];
  const familyEntry: Record<string, unknown> = {
    family: shape.familyName,
    folder,
    ...(shape.recordIdRequired ? { recordIdRequired: true } : {}),
    familyFields,
    headings: [{ name: "Notes", optional: false }],
    ...(shape.withVariants
      ? { variants: [{ name: "field", headings: [{ name: "Details" }] }] }
      : {}),
  };
  return {
    folder,
    templateKey,
    table: { baseTag: "wiki", families: [familyEntry] },
  };
}

describe("header contract class checks (PR 168 round 1)", () => {
  test(
    "P1-A: every family shape renders a template that passes family check with 0 findings once required keys are filled",
    () => {
      for (const shape of allFamilyShapes()) {
        const { folder, templateKey, table } = buildFamilyShapeTable(shape);
        const rendered = renderTemplatesFor(table);
        const template = rendered[templateKey];
        expect(template).toBeDefined();
        const wiki = familyWikiFixture({
          table,
          notes: {
            [`${folder}ada-mercer.md`]: fillRenderedTemplate(template ?? ""),
          },
        });
        const run = readFamilyCheckRun(
          runCoreCli(["family", "check", "--wiki", wiki]),
        );
        expect(run.exitCode, run.message).toBe(0);
        expect(run.findings).toEqual([]);
      }
    },
    testTimeoutForCommands(16),
  );

  test("P1-B: readFamilyTable refuses inapplicable constraints, duplicate field names and reserved base keys, and accepts one valid shape per valueType", () => {
    const refusedCases: readonly {
      readonly label: string;
      readonly familyFields: readonly Record<string, unknown>[];
      readonly expectedFragment: string;
    }[] = [
      {
        label: "leadingDate without valueType",
        familyFields: [{ name: "next_time", leadingDate: true, value: '""' }],
        expectedFragment: "families[0].familyFields[0].leadingDate",
      },
      {
        label: "leadingDate on date",
        familyFields: [
          {
            name: "next_time",
            valueType: "date",
            required: false,
            leadingDate: true,
          },
        ],
        expectedFragment: "families[0].familyFields[0].leadingDate",
      },
      {
        label: "leadingDate on list",
        familyFields: [
          {
            name: "next_time",
            valueType: "list",
            required: false,
            leadingDate: true,
          },
        ],
        expectedFragment: "families[0].familyFields[0].leadingDate",
      },
      {
        label: "leadingDate false without valueType",
        familyFields: [{ name: "next_time", leadingDate: false, value: '""' }],
        expectedFragment: "families[0].familyFields[0].leadingDate",
      },
      {
        label: "values without valueType",
        familyFields: [{ name: "status", values: ["active"], value: "active" }],
        expectedFragment: "families[0].familyFields[0].values",
      },
      {
        label: "values on date",
        familyFields: [
          {
            name: "reviewed",
            valueType: "date",
            required: false,
            values: ["2026-12-01"],
          },
        ],
        expectedFragment: "families[0].familyFields[0].values",
      },
      {
        label: "pattern without valueType",
        familyFields: [{ name: "code", pattern: "^[a-z]+$", value: "a" }],
        expectedFragment: "families[0].familyFields[0].pattern",
      },
      {
        label: "pattern on date",
        familyFields: [
          {
            name: "reviewed",
            valueType: "date",
            required: false,
            pattern: "^2026-",
          },
        ],
        expectedFragment: "families[0].familyFields[0].pattern",
      },
      {
        label: "maxLength without valueType",
        familyFields: [{ name: "note_text", maxLength: 40, value: '""' }],
        expectedFragment: "families[0].familyFields[0].maxLength",
      },
      {
        label: "maxLength on date",
        familyFields: [
          {
            name: "reviewed",
            valueType: "date",
            required: false,
            maxLength: 10,
          },
        ],
        expectedFragment: "families[0].familyFields[0].maxLength",
      },
      {
        label: "repeated field name",
        familyFields: [
          { name: "status", valueType: "text", required: false },
          { name: "status", valueType: "text", required: false },
        ],
        expectedFragment: "families[0].familyFields[1].name",
      },
      ...[
        "family",
        "title",
        "summary",
        "created",
        "tags",
        "record_id",
        "aliases",
        "replaced_by",
        "contact_sources",
      ].map((reserved) => ({
        label: `reserved key ${reserved}`,
        familyFields: [{ name: reserved, valueType: "text", required: false }],
        expectedFragment: "families[0].familyFields[0].name",
      })),
    ];

    for (const entry of refusedCases) {
      const wiki = familyWikiFixture({
        table: {
          families: [
            {
              family: "note",
              folder: "wiki/notes/",
              familyFields: entry.familyFields,
              headings: [{ name: "Notes", optional: true }],
            },
          ],
        },
      });
      const loaded = readFamilyTable(wiki);
      expect(loaded.ok, entry.label).toBe(false);
      if (!loaded.ok) {
        expect(loaded.detail, entry.label).toContain(entry.expectedFragment);
      }
    }

    const acceptedWiki = familyWikiFixture({
      table: {
        families: [
          {
            family: "note",
            folder: "wiki/notes/",
            familyFields: [
              {
                name: "next_time",
                valueType: "text",
                required: false,
                values: ["2026-12-01"],
                pattern: "^\\d{4}-\\d{2}-\\d{2}$",
                maxLength: 40,
                leadingDate: true,
              },
              {
                name: "labels",
                valueType: "list",
                required: false,
                values: ["alpha", "beta"],
                pattern: "^[a-z]+$",
                maxLength: 20,
              },
              {
                name: "reviewed",
                valueType: "date",
                required: false,
              },
            ],
            headings: [{ name: "Notes", optional: true }],
          },
        ],
      },
    });
    const accepted = readFamilyTable(acceptedWiki);
    expect(accepted.ok).toBe(true);
  });

  test(
    "P1-C: family check resolves archetype extras per note and refuses invalid archetypes.json",
    () => {
      const cleanRun = readFamilyCheckRun(
        runCoreCli(["family", "check", "--wiki", personNoteWikiRoot]),
      );
      expect(cleanRun.exitCode, cleanRun.message).toBe(0);
      expect(cleanRun.findings).toEqual([]);

      const samExtraWiki = copyFixtureWiki("person-note-sam-extra-");
      const samPath = join(samExtraWiki, personNoteFiles.partner);
      writeFileSync(
        samPath,
        replaceOnce(
          readFileSync(samPath, "utf8"),
          'last_on_record: "2026-11-29"\n---',
          'last_on_record: "2026-11-29"\nask_about: ["Anything"]\n---',
        ),
        "utf8",
      );
      const samRun = readFamilyCheckRun(
        runCoreCli(["family", "check", "--wiki", samExtraWiki]),
      );
      expect(samRun.exitCode, samRun.message).toBe(0);
      expect(samRun.findings).toHaveLength(1);
      expect(samRun.findings[0]?.path).toBe(personNoteFiles.partner);
      expect(samRun.findings[0]?.kind).toBe("header-field-invalid");
      expect(samRun.findings[0]?.detail).toContain("ask_about");
      expect(samRun.findings[0]?.detail).toContain("undeclared");

      const overrideWiki = copyFixtureWiki("person-note-archetype-override-");
      const adaPath = join(overrideWiki, personNoteFiles.ada);
      writeFileSync(
        adaPath,
        replaceOnce(
          readFileSync(adaPath, "utf8"),
          "relationship_types: [friend]\n",
          "relationship_types: [friend]\narchetypes: [partner]\n",
        ),
        "utf8",
      );
      const overrideRun = readFamilyCheckRun(
        runCoreCli(["family", "check", "--wiki", overrideWiki]),
      );
      expect(overrideRun.exitCode, overrideRun.message).toBe(0);
      expect(overrideRun.findings).toHaveLength(1);
      expect(overrideRun.findings[0]?.path).toBe(personNoteFiles.ada);
      expect(overrideRun.findings[0]?.kind).toBe("header-field-invalid");
      expect(overrideRun.findings[0]?.detail).toContain("ask_about");
      expect(overrideRun.findings[0]?.detail).toContain("undeclared");

      const badJsonWiki = copyFixtureWiki("person-note-bad-archetypes-json-");
      writeFileSync(
        join(badJsonWiki, "archetypes.json"),
        "{ not valid json",
        "utf8",
      );
      const badJsonRun = readFamilyCheckRun(
        runCoreCli(["family", "check", "--wiki", badJsonWiki]),
      );
      expect(badJsonRun.exitCode, badJsonRun.message).toBe(0);
      expect(
        badJsonRun.findings.some(
          (f) =>
            f.check === "archetype" &&
            f.path === "archetypes.json" &&
            f.kind === "shape",
        ),
      ).toBe(true);

      const badFieldWiki = copyFixtureWiki("person-note-bad-archetype-field-");
      const badFieldJson =
        '{"formatVersion":1,"relationshipDefaults":{"friend":["friend"]},"archetypes":{"friend":{"version":1,"about":"Warmth.","privacyLevel":"normal","sections":[],"kinds":[],"questions":[],"fields":[{"name":"ask_about","means":"Topics.","valueType":"text","required":false,"writer":"owner","leadingDate":true}]}}}';
      writeFileSync(
        join(badFieldWiki, "archetypes.json"),
        badFieldJson,
        "utf8",
      );
      const badFieldRun = readFamilyCheckRun(
        runCoreCli(["family", "check", "--wiki", badFieldWiki]),
      );
      expect(badFieldRun.exitCode, badFieldRun.message).toBe(0);
      expect(
        badFieldRun.findings.some(
          (f) =>
            f.check === "archetype" &&
            f.path === "archetypes.json" &&
            f.kind === "unknown-key" &&
            f.detail.includes("archetypes.friend.fields[0]"),
        ),
      ).toBe(true);
    },
    testTimeoutForCommands(5),
  );

  test(
    "prototype keys in relationship_types or archetypes compose no archetype unless declared in archetypes.json",
    () => {
      const prototypeKeys = [
        "constructor",
        "toString",
        "__proto__",
        "hasOwnProperty",
      ] as const;

      for (const key of prototypeKeys) {
        const wiki = copyFixtureWiki(`person-note-proto-rel-${key}-`);
        const adaPath = join(wiki, personNoteFiles.ada);
        writeFileSync(
          adaPath,
          replaceOnce(
            readFileSync(adaPath, "utf8"),
            "relationship_types: [friend]\n",
            `relationship_types: [${key}]\n`,
          ),
          "utf8",
        );
        const run = readFamilyCheckRun(
          runCoreCli(["family", "check", "--wiki", wiki]),
        );
        expect(run.exitCode, `${key}: ${run.message}`).toBe(0);
        const askAboutFinding = run.findings.find(
          (finding) =>
            finding.path === personNoteFiles.ada &&
            finding.kind === "header-field-invalid" &&
            finding.detail.includes("ask_about") &&
            finding.detail.includes("undeclared"),
        );
        expect(askAboutFinding, key).toBeDefined();
      }

      const archetypeProtoWiki = copyFixtureWiki(
        "person-note-proto-archetype-",
      );
      const archetypeAdaPath = join(archetypeProtoWiki, personNoteFiles.ada);
      writeFileSync(
        archetypeAdaPath,
        replaceOnce(
          readFileSync(archetypeAdaPath, "utf8"),
          "relationship_types: [friend]\n",
          "relationship_types: [friend]\narchetypes: [constructor]\n",
        ),
        "utf8",
      );
      const archetypeRun = readFamilyCheckRun(
        runCoreCli(["family", "check", "--wiki", archetypeProtoWiki]),
      );
      expect(archetypeRun.exitCode, archetypeRun.message).toBe(0);
      expect(archetypeRun.findings).toEqual([
        {
          path: personNoteFiles.ada,
          check: "archetype",
          kind: "archetype-unknown",
          detail:
            'Archetype "constructor" is not declared in archetypes.json. Repair: declare "constructor" in archetypes.json or remove it from the note\'s archetypes header.',
        },
      ]);

      const declaredProtoWiki = copyFixtureWiki(
        "person-note-proto-declared-rel-",
      );
      const declaredAdaPath = join(declaredProtoWiki, personNoteFiles.ada);
      writeFileSync(
        declaredAdaPath,
        replaceOnce(
          readFileSync(declaredAdaPath, "utf8"),
          "relationship_types: [friend]\n",
          "relationship_types: [constructor]\n",
        ),
        "utf8",
      );
      const archetypesPath = join(declaredProtoWiki, "archetypes.json");
      writeFileSync(
        archetypesPath,
        replaceOnce(
          readFileSync(archetypesPath, "utf8"),
          '    "friend": ["friend"],\n',
          '    "friend": ["friend"],\n    "constructor": ["friend"],\n',
        ),
        "utf8",
      );
      const declaredRun = readFamilyCheckRun(
        runCoreCli(["family", "check", "--wiki", declaredProtoWiki]),
      );
      expect(declaredRun.exitCode, declaredRun.message).toBe(0);
      expect(declaredRun.findings).toEqual([]);
    },
    testTimeoutForCommands(6),
  );
});

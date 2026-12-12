import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseFrontmatterBlock } from "./support/family-render-fixtures.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import {
  createNoteCli,
  createWikiTable,
  expectCleanWikiChecks,
  noteFileArgs,
  snapshotWikiFiles,
} from "./support/note-create.ts";
import { fixedTestDay } from "./support/seal-check.ts";

const nonPlainHeaderKeyCases: readonly {
  readonly key: string;
  readonly value: string;
}[] = [
  { key: "source: url", value: "https://example.com/guide" },
  { key: "note#tag", value: "alpha" },
  { key: "note #1", value: "numbered" },
  { key: "-leading-dash", value: "beta" },
  { key: "2026-ref", value: "ref-01" },
  { key: "true", value: "literal-true" },
  { key: "null", value: "literal-null" },
  { key: "yes", value: "literal-yes" },
  { key: 'quoted "key"', value: "quoted-value" },
  { key: "back\\slash", value: "slash-value" },
  { key: "source link", value: "https://example.com/space" },
];

describe("note file preserved header keys", () => {
  test("quotes preserved non-plain header keys, keeps plain keys unquoted, parses back identically, and passes family check and note check", async () => {
    const unfiledText = [
      "---",
      'title: "Field Guide"',
      'owner: "Ada"',
      '"source: url": "https://example.com/guide"',
      '"note#tag": "alpha"',
      '"-leading-dash": "beta"',
      "---",
      "",
      "## Purpose",
      "",
      "Check preserved header keys.",
      "",
    ].join("\n");
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: { "wiki/inbox/field-guide.md": unfiledText },
    });
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/field-guide.md", "project"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(run.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(existsSync(join(wiki, "wiki/inbox/field-guide.md"))).toBe(false);

    const targetPath = join(wiki, "wiki/projects/field-guide.md");
    const content = readFileSync(targetPath, "utf8");
    const expectedText = [
      "---",
      "family: project",
      'title: "Field Guide"',
      'summary: "Field Guide"',
      `created: "${fixedTestDay}"`,
      "tags: [example-wiki]",
      "status: seed",
      `updated: "${fixedTestDay}"`,
      '"-leading-dash": beta',
      '"note#tag": alpha',
      "owner: Ada",
      '"source: url": "https://example.com/guide"',
      "---",
      "",
      "## Purpose",
      "",
      "Check preserved header keys.",
      "",
    ].join("\n");
    expect(content).toBe(expectedText);

    const parsed = parseFrontmatterBlock(content);
    expect(parsed["source: url"]).toBe("https://example.com/guide");
    expect(parsed["note#tag"]).toBe("alpha");
    expect(parsed["-leading-dash"]).toBe("beta");
    expect(parsed["owner"]).toBe("Ada");

    await expectCleanWikiChecks(cli, wiki);
  });

  test("round-trips a class of non-plain YAML header keys through note file and passes family check and note check", async () => {
    const notes: Record<string, string> = {};
    for (const [index, entry] of nonPlainHeaderKeyCases.entries()) {
      const slug = `key-case-${String(index + 1)}`;
      notes[`wiki/inbox/${slug}.md`] = [
        "---",
        `title: "Key Case ${String(index + 1)}"`,
        `${JSON.stringify(entry.key)}: ${JSON.stringify(entry.value)}`,
        "---",
        "",
        "## Notes",
        "",
        `Body for ${slug}.`,
        "",
      ].join("\n");
    }
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes,
    });
    const cli = createNoteCli();

    for (const [index, entry] of nonPlainHeaderKeyCases.entries()) {
      const slug = `key-case-${String(index + 1)}`;
      const sourcePath = `wiki/inbox/${slug}.md`;
      const run = await cli.inProcess(
        noteFileArgs(wiki, sourcePath, "project"),
      );
      expect(run.kind).toBe("envelope");
      if (run.kind !== "envelope") return;
      expect(run.exitCode, run.envelope.message).toBe(0);
      expect(existsSync(join(wiki, sourcePath))).toBe(false);

      const content = readFileSync(
        join(wiki, `wiki/projects/${slug}.md`),
        "utf8",
      );
      const parsed = parseFrontmatterBlock(content);
      expect(parsed[entry.key]).toBe(entry.value);
    }

    await expectCleanWikiChecks(cli, wiki);
  });
});

describe("note file source path and header field refusals", () => {
  test("refuses non-Markdown files inside the unfiled folder before planning and leaves every file unchanged", async () => {
    const cases = [
      "wiki/inbox/draft.txt",
      "wiki/inbox/photo.png",
      "wiki/inbox/draft.MD",
      "wiki/inbox/plain-name",
    ] as const;
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/draft.txt": "# Draft Text\n\nBody.\n",
        "wiki/inbox/photo.png": "\u0089PNG\r\n\u001a\nraw-bytes",
        "wiki/inbox/draft.MD": "# Uppercase Extension\n\nBody.\n",
        "wiki/inbox/plain-name": "# No Extension\n\nBody.\n",
      },
    });
    const before = snapshotWikiFiles(wiki);
    const cli = createNoteCli();
    for (const record of cases) {
      const run = await cli.inProcess(noteFileArgs(wiki, record, "project"));
      expect(run.kind).toBe("envelope");
      if (run.kind !== "envelope") return;
      expect(run.exitCode, run.envelope.message).toBe(3);
      expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
      expect(run.envelope.message).toBe(
        `Unfiled note "${record}" is not a Markdown (.md) file. Repair: pass --record a .md note inside wiki/inbox/ and run note file again.`,
      );
    }
    expect(snapshotWikiFiles(wiki)).toEqual(before);
  });

  test("refuses kept family fields that break their declared type or constraint and leaves every file unchanged", async () => {
    const constrainedTable = {
      ...createWikiTable,
      families: [
        ...createWikiTable.families,
        {
          family: "client",
          folder: "wiki/clients/",
          familyFields: [
            {
              name: "status",
              value: "active",
              valueType: "text",
              values: ["active", "paused"],
              required: true,
            },
            { name: "updated", value: '"{{date}}"', valueType: "date" },
            { name: "labels", valueType: "list", required: false },
            {
              name: "code",
              value: '"AA"',
              valueType: "text",
              pattern: "^[A-Z]{2}$",
              required: true,
            },
          ],
          headings: [{ name: "Notes", optional: true }],
        },
      ],
    };
    const cases: readonly {
      readonly record: string;
      readonly family: string;
      readonly text: string;
      readonly expectedMessage: string;
    }[] = [
      {
        record: "wiki/inbox/bad-status-type.md",
        family: "person",
        text: '---\ntitle: "Ada Lovelace"\nstatus: 7\n---\n\n## My notes\n\nBody.\n',
        expectedMessage:
          'Unfiled note "wiki/inbox/bad-status-type.md" has an invalid family field "status": Header field "status" breaks rule valueType: expected non-empty single-line text. Repair: fix or remove status in wiki/inbox/bad-status-type.md and run note file again.',
      },
      {
        record: "wiki/inbox/bad-updated-date.md",
        family: "person",
        text: '---\ntitle: "Grace Hopper"\nupdated: "not-a-date"\n---\n\n## My notes\n\nBody.\n',
        expectedMessage:
          'Unfiled note "wiki/inbox/bad-updated-date.md" has an invalid family field "updated": Header field "updated" breaks rule valueType: expected real ISO date. Repair: fix or remove updated in wiki/inbox/bad-updated-date.md and run note file again.',
      },
      {
        record: "wiki/inbox/bad-status-value.md",
        family: "client",
        text: '---\ntitle: "Acme"\nstatus: closed\ncode: "AC"\n---\n\n## Notes\n\nBody.\n',
        expectedMessage:
          'Unfiled note "wiki/inbox/bad-status-value.md" has an invalid family field "status": Header field "status" breaks rule values: expected one of active, paused. Repair: fix or remove status in wiki/inbox/bad-status-value.md and run note file again.',
      },
      {
        record: "wiki/inbox/bad-labels-list.md",
        family: "client",
        text: '---\ntitle: "Beta"\nlabels: "solo"\ncode: "BE"\n---\n\n## Notes\n\nBody.\n',
        expectedMessage:
          'Unfiled note "wiki/inbox/bad-labels-list.md" has an invalid family field "labels": Header field "labels" breaks rule valueType: expected non-empty list of unique single-line strings. Repair: fix or remove labels in wiki/inbox/bad-labels-list.md and run note file again.',
      },
      {
        record: "wiki/inbox/bad-code-pattern.md",
        family: "client",
        text: '---\ntitle: "Gamma"\ncode: "bad"\n---\n\n## Notes\n\nBody.\n',
        expectedMessage:
          'Unfiled note "wiki/inbox/bad-code-pattern.md" has an invalid family field "code": Header field "code" breaks rule pattern: value does not match pattern. Repair: fix or remove code in wiki/inbox/bad-code-pattern.md and run note file again.',
      },
    ];
    const wiki = familyWikiFixture({
      table: constrainedTable,
      notes: Object.fromEntries(
        cases.map((entry) => [entry.record, entry.text]),
      ),
    });
    const before = snapshotWikiFiles(wiki);
    const cli = createNoteCli();
    for (const entry of cases) {
      const run = await cli.inProcess(
        noteFileArgs(wiki, entry.record, entry.family),
      );
      expect(run.kind).toBe("envelope");
      if (run.kind !== "envelope") return;
      expect(run.exitCode, run.envelope.message).toBe(3);
      expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
      expect(run.envelope.message).toBe(entry.expectedMessage);
    }
    expect(snapshotWikiFiles(wiki)).toEqual(before);
  });

  test("refuses non-list tags and lists containing non-string, blank, or multiline items and leaves every file unchanged", async () => {
    const cases: readonly {
      readonly record: string;
      readonly text: string;
      readonly expectedMessage: string;
    }[] = [
      {
        record: "wiki/inbox/tags-string.md",
        text: '---\ntitle: "String Tags"\ntags: people\n---\n\n## Notes\n\nBody.\n',
        expectedMessage:
          'Unfiled note "wiki/inbox/tags-string.md" has an invalid tags header field: expected a list of non-empty single-line strings. Repair: set tags to a list of non-empty strings or remove it in wiki/inbox/tags-string.md, then run note file again.',
      },
      {
        record: "wiki/inbox/tags-number.md",
        text: '---\ntitle: "Number Tags"\ntags: 7\n---\n\n## Notes\n\nBody.\n',
        expectedMessage:
          'Unfiled note "wiki/inbox/tags-number.md" has an invalid tags header field: expected a list of non-empty single-line strings. Repair: set tags to a list of non-empty strings or remove it in wiki/inbox/tags-number.md, then run note file again.',
      },
      {
        record: "wiki/inbox/tags-non-string-item.md",
        text: '---\ntitle: "Mixed Tags"\ntags: [people, 7]\n---\n\n## Notes\n\nBody.\n',
        expectedMessage:
          'Unfiled note "wiki/inbox/tags-non-string-item.md" has an invalid tags header field: every item must be a non-empty single-line string. Repair: fix or remove tags in wiki/inbox/tags-non-string-item.md, then run note file again.',
      },
      {
        record: "wiki/inbox/tags-blank-item.md",
        text: '---\ntitle: "Blank Tag"\ntags: [people, "   "]\n---\n\n## Notes\n\nBody.\n',
        expectedMessage:
          'Unfiled note "wiki/inbox/tags-blank-item.md" has an invalid tags header field: every item must be a non-empty single-line string. Repair: fix or remove tags in wiki/inbox/tags-blank-item.md, then run note file again.',
      },
      {
        record: "wiki/inbox/tags-multiline-item.md",
        text: '---\ntitle: "Multiline Tag"\ntags: [people, "line 1\\nline 2"]\n---\n\n## Notes\n\nBody.\n',
        expectedMessage:
          'Unfiled note "wiki/inbox/tags-multiline-item.md" has an invalid tags header field: every item must be a non-empty single-line string. Repair: fix or remove tags in wiki/inbox/tags-multiline-item.md, then run note file again.',
      },
    ];
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: Object.fromEntries(
        cases.map((entry) => [entry.record, entry.text]),
      ),
    });
    const before = snapshotWikiFiles(wiki);
    const cli = createNoteCli();
    for (const entry of cases) {
      const run = await cli.inProcess(
        noteFileArgs(wiki, entry.record, "project"),
      );
      expect(run.kind).toBe("envelope");
      if (run.kind !== "envelope") return;
      expect(run.exitCode, run.envelope.message).toBe(3);
      expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
      expect(run.envelope.message).toBe(entry.expectedMessage);
    }
    expect(snapshotWikiFiles(wiki)).toEqual(before);
  });

  test("drops an undeclared variant header when filing to a family without variants, and keeps it when the family declares variants", async () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/ada.md": [
          "---",
          'title: "Ada Lovelace"',
          "variant: field",
          "---",
          "",
          "## Context",
          "",
          "Person note carrying an old variant header.",
          "",
        ].join("\n"),
        "wiki/inbox/river-survey.md": [
          "---",
          'title: "River Survey"',
          "variant: field",
          "---",
          "",
          "## Site",
          "",
          "Study note with declared variant.",
          "",
        ].join("\n"),
      },
    });
    const cli = createNoteCli();

    const personRun = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/ada.md", "person"),
    );
    expect(personRun.kind).toBe("envelope");
    if (personRun.kind !== "envelope") return;
    expect(personRun.exitCode, personRun.envelope.message).toBe(0);
    const personParsed = parseFrontmatterBlock(
      readFileSync(join(wiki, "wiki/people/ada-lovelace.md"), "utf8"),
    );
    expect(Object.hasOwn(personParsed, "variant")).toBe(false);

    const studyRun = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/river-survey.md", "study"),
    );
    expect(studyRun.kind).toBe("envelope");
    if (studyRun.kind !== "envelope") return;
    expect(studyRun.exitCode, studyRun.envelope.message).toBe(0);
    const studyParsed = parseFrontmatterBlock(
      readFileSync(
        join(wiki, `wiki/studies/${fixedTestDay}-river-survey.md`),
        "utf8",
      ),
    );
    expect(studyParsed["variant"]).toBe("field");

    await expectCleanWikiChecks(cli, wiki);
  });

  test("quotes a YAML-reserved family name such as null so it parses back as a string", async () => {
    const reservedFamilyTable = {
      ...createWikiTable,
      families: [
        ...createWikiTable.families,
        {
          family: "null",
          folder: "wiki/null-family/",
          familyFields: [{ name: "status", value: "seed" }],
          headings: [{ name: "Notes", optional: true }],
        },
      ],
    };
    const wiki = familyWikiFixture({
      table: reservedFamilyTable,
      notes: {
        "wiki/inbox/reserved-family.md":
          "# Reserved Family\n\n## Notes\n\nBody.\n",
      },
    });
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/reserved-family.md", "null"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(run.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    const content = readFileSync(
      join(wiki, "wiki/null-family/reserved-family.md"),
      "utf8",
    );
    expect(content).toContain('family: "null"\n');
    expect(parseFrontmatterBlock(content)["family"]).toBe("null");
    await expectCleanWikiChecks(cli, wiki);
  });
});

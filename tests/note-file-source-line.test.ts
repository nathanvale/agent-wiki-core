import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readCoreExamples } from "./support/examples.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { readList, readRecord, readString } from "./support/json.ts";
import { createNoteCli, noteFileArgs } from "./support/note-create.ts";
import { fixedTestDay, readFamilyCheckFindings } from "./support/seal-check.ts";

const markedPersonTable = {
  baseTag: "example-wiki",
  discoveryTags: ["operations", "people"],
  tagLimit: 2,
  summaryRequired: true,
  summaryMaxLength: 200,
  createdRequired: true,
  noteNames: "title",
  uniqueNoteNames: true,
  families: [
    {
      family: "person",
      folder: "wiki/people/",
      familyFields: [{ name: "updated", value: '"{{date}}"' }],
      headings: [
        { name: "Context", optional: false, plainText: true },
        { name: "Facts", optional: true },
        { name: "Evidence", optional: false, sourceLines: true },
        { name: "My notes", optional: true },
      ],
    },
    {
      family: "research",
      folder: "wiki/research/",
      familyFields: [],
      headings: [
        { name: "Question", optional: false },
        { name: "Answer", optional: false },
        { name: "Evidence", optional: false },
      ],
    },
  ],
};

function readFiledFindings(data: unknown): readonly {
  readonly path: string;
  readonly check: string;
  readonly kind: string;
  readonly detail: string;
}[] {
  const record = readRecord(data, "note file data");
  return readList(record["findings"], "note file findings").map(
    (item, index) => {
      const path = `note file findings[${String(index)}]`;
      const entry = readRecord(item, path);
      return {
        path: readString(entry["path"], `${path}.path`),
        check: readString(entry["check"], `${path}.check`),
        kind: readString(entry["kind"], `${path}.kind`),
        detail: readString(entry["detail"], `${path}.detail`),
      };
    },
  );
}

describe("note file source line and six-family run", () => {
  test("appends --source as the last line of an existing sourceLines section", async () => {
    const unfiledText = [
      "## Context",
      "",
      "Nora runs the corner bakery.",
      "",
      "## Evidence",
      "",
      "- Receipt from the Saturday market.",
      "",
      "## My notes",
      "",
      "Ask about sourdough loaves.",
      "",
    ].join("\n");
    const wiki = familyWikiFixture({
      table: markedPersonTable,
      notes: { "wiki/inbox/nora-existing-evidence.md": unfiledText },
    });
    const cli = createNoteCli();

    const run = await cli.inProcess([
      ...noteFileArgs(wiki, "wiki/inbox/nora-existing-evidence.md", "person"),
      "--source",
      "Old notes folder",
    ]);

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    const targetPath = join(wiki, "wiki/people/nora-existing-evidence.md");
    expect(readFileSync(targetPath, "utf8")).toBe(
      [
        "---",
        "family: person",
        'title: "nora existing evidence"',
        'summary: "nora existing evidence"',
        `created: "${fixedTestDay}"`,
        "tags: [example-wiki]",
        `updated: "${fixedTestDay}"`,
        "---",
        "",
        "## Context",
        "",
        "Nora runs the corner bakery.",
        "",
        "## Evidence",
        "",
        "- Receipt from the Saturday market.",
        "- Old notes folder",
        "",
        "## My notes",
        "",
        "Ask about sourdough loaves.",
        "",
      ].join("\n"),
    );
  });

  test("inserts a missing sourceLines section in family heading order", async () => {
    const unfiledText = [
      "## Context",
      "",
      "Nora runs the corner bakery.",
      "",
      "## My notes",
      "",
      "Ask about sourdough loaves.",
      "",
    ].join("\n");
    const wiki = familyWikiFixture({
      table: markedPersonTable,
      notes: { "wiki/inbox/nora-missing-evidence.md": unfiledText },
    });
    const cli = createNoteCli();

    const run = await cli.inProcess([
      ...noteFileArgs(wiki, "wiki/inbox/nora-missing-evidence.md", "person"),
      "--source",
      "Old notes folder",
    ]);

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    const targetPath = join(wiki, "wiki/people/nora-missing-evidence.md");
    expect(readFileSync(targetPath, "utf8")).toBe(
      [
        "---",
        "family: person",
        'title: "nora missing evidence"',
        'summary: "nora missing evidence"',
        `created: "${fixedTestDay}"`,
        "tags: [example-wiki]",
        `updated: "${fixedTestDay}"`,
        "---",
        "",
        "## Context",
        "",
        "Nora runs the corner bakery.",
        "",
        "## Evidence",
        "",
        "- Old notes folder",
        "",
        "## My notes",
        "",
        "Ask about sourdough loaves.",
        "",
      ].join("\n"),
    );
  });

  test("refuses --source on a family that marks no sourceLines heading without writing or moving", async () => {
    const unfiledText = "Does the brass kettle need a new whistle valve?\n";
    const wiki = familyWikiFixture({
      table: markedPersonTable,
      notes: { "wiki/inbox/kettle-unmarked.md": unfiledText },
    });
    const cli = createNoteCli();

    const run = await cli.inProcess([
      ...noteFileArgs(wiki, "wiki/inbox/kettle-unmarked.md", "research"),
      "--source",
      "Old notes folder",
    ]);

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).not.toBe(0);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toContain("research");
    expect(run.envelope.message).toContain("sourceLines");
    expect(existsSync(join(wiki, "wiki/inbox/kettle-unmarked.md"))).toBe(true);
    expect(
      readFileSync(join(wiki, "wiki/inbox/kettle-unmarked.md"), "utf8"),
    ).toBe(unfiledText);
    expect(existsSync(join(wiki, "wiki/research/kettle-unmarked.md"))).toBe(
      false,
    );
  });

  test("refuses --source containing a line break without writing or moving", async () => {
    const unfiledText = "Nora runs the corner bakery.\n";
    const wiki = familyWikiFixture({
      table: markedPersonTable,
      notes: { "wiki/inbox/nora-multiline-source.md": unfiledText },
    });
    const cli = createNoteCli();

    const run = await cli.inProcess([
      ...noteFileArgs(wiki, "wiki/inbox/nora-multiline-source.md", "person"),
      "--source",
      "Old notes folder\nSecond line",
    ]);

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).not.toBe(0);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message.toLowerCase()).toContain("line break");
    expect(run.envelope.message.toLowerCase()).toContain("one line");
    expect(existsSync(join(wiki, "wiki/inbox/nora-multiline-source.md"))).toBe(
      true,
    );
    expect(
      readFileSync(join(wiki, "wiki/inbox/nora-multiline-source.md"), "utf8"),
    ).toBe(unfiledText);
    expect(existsSync(join(wiki, "wiki/people/nora-multiline-source.md"))).toBe(
      false,
    );
  });

  test("six-family run: files one plain sentence into person, organization, pet, place, product and project with --source", async () => {
    const examples = readCoreExamples();
    const sixFamilies = [
      {
        family: "person",
        slug: "nora-baker",
        sentence: "Nora runs the corner bakery on Oak Street.",
      },
      {
        family: "organization",
        slug: "mill-bakery",
        sentence: "Mill Bakery supplies sourdough loaves to the village.",
      },
      {
        family: "pet",
        slug: "biscuit",
        sentence: "Biscuit is a terrier who naps beside the garden shed.",
      },
      {
        family: "place",
        slug: "oak-park",
        sentence: "Oak Park sits two blocks east of the canal bridge.",
      },
      {
        family: "product",
        slug: "brass-kettle",
        sentence: "A two-litre brass stovetop kettle with a cedar handle.",
      },
      {
        family: "project",
        slug: "garden-shed",
        sentence: "Build a dry timber shed for the garden tools.",
      },
    ] as const;

    const notes = Object.fromEntries(
      sixFamilies.map((entry) => [
        `wiki/inbox/${entry.slug}.md`,
        `${entry.sentence}\n`,
      ]),
    );
    const wiki = familyWikiFixture({
      table: {
        baseTag: "example-wiki",
        discoveryTags: ["operations", "people"],
        tagLimit: 2,
        summaryRequired: true,
        summaryMaxLength: 200,
        createdRequired: true,
        noteNames: "title",
        uniqueNoteNames: true,
        families: examples.filter((example) =>
          sixFamilies.some((entry) => entry.family === example.family),
        ),
      },
      notes,
    });
    const cli = createNoteCli();

    for (const entry of sixFamilies) {
      const filed = await cli.inProcess([
        ...noteFileArgs(wiki, `wiki/inbox/${entry.slug}.md`, entry.family),
        "--source",
        "Old notes folder",
      ]);
      expect(filed.kind, entry.family).toBe("envelope");
      if (filed.kind !== "envelope") return;
      expect(filed.exitCode, `${entry.family}: ${filed.envelope.message}`).toBe(
        0,
      );
      const findings = readFiledFindings(filed.envelope.result.data);
      if (entry.family === "project") {
        expect(findings.length).toBe(1);
        expect(findings[0]?.detail).toContain("Plan");
      } else {
        expect(findings, entry.family).toEqual([]);
      }
    }

    const familyCheck = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(familyCheck.kind).toBe("envelope");
    if (familyCheck.kind !== "envelope") return;
    const allFindings = readFamilyCheckFindings(
      familyCheck.envelope.result.data,
    );
    expect(allFindings.length).toBe(1);
    expect(allFindings[0]).toMatchObject({
      path: "wiki/projects/garden-shed.md",
      check: "heading-rule",
      kind: "required-section-empty",
    });
    expect(allFindings[0]?.detail).toContain("Plan");
  });

  test("generated class of plain-text bodies and source-line placements stays consistent with family check", async () => {
    const cases: readonly GeneratedPlainCase[] = [
      {
        slug: "plain-only",
        body: "Short shed note.\n",
        expectWrapped: true,
        expectSourceSection: false,
      },
      {
        slug: "plain-with-source",
        body: "Short kettle note.\n",
        source: "Old notes folder",
        expectWrapped: true,
        expectSourceSection: true,
      },
      {
        slug: "tilde-fence-heading",
        body: "Intro sentence.\n\n~~~\n## Inside tilde fence\n~~~\n",
        source: "Old notes folder",
        expectWrapped: true,
        expectSourceSection: true,
      },
      {
        slug: "leading-h1-plain",
        body: "# Biscuit\n\nBiscuit chases pine cones.\n",
        source: "Old notes folder",
        expectWrapped: true,
        expectSourceSection: true,
      },
      {
        slug: "existing-later-heading",
        body: "## My notes\n\nRemember spare nails.\n",
        source: "Old notes folder",
        expectWrapped: false,
        expectSourceSection: true,
      },
    ];

    for (const entry of cases) {
      await assertGeneratedPlainCase(entry);
    }
  });
});

type GeneratedPlainCase = {
  readonly slug: string;
  readonly body: string;
  readonly source?: string;
  readonly expectWrapped: boolean;
  readonly expectSourceSection: boolean;
};

async function assertGeneratedPlainCase(
  entry: GeneratedPlainCase,
): Promise<void> {
  const wiki = familyWikiFixture({
    table: markedPersonTable,
    notes: { [`wiki/inbox/${entry.slug}.md`]: entry.body },
  });
  const cli = createNoteCli();
  const args = [
    ...noteFileArgs(wiki, `wiki/inbox/${entry.slug}.md`, "person"),
    ...(entry.source === undefined ? [] : ["--source", entry.source]),
  ];
  const filed = await cli.inProcess(args);
  expect(filed.kind, entry.slug).toBe("envelope");
  if (filed.kind !== "envelope") return;
  expect(filed.exitCode, `${entry.slug}: ${filed.envelope.message}`).toBe(0);

  const filedRecord = readRecord(filed.envelope.result.data, entry.slug);
  const targetRelPath = readString(filedRecord["path"], `${entry.slug}.path`);
  const written = readFileSync(join(wiki, targetRelPath), "utf8");
  if (entry.expectWrapped) {
    expect(written, entry.slug).toContain("## Context\n\n");
  } else {
    expect(written, entry.slug).not.toContain("## Context");
  }
  if (entry.expectSourceSection && entry.source !== undefined) {
    expect(written, entry.slug).toContain(`## Evidence\n\n- ${entry.source}`);
    if (written.includes("## My notes")) {
      expect(written.indexOf("## Evidence"), entry.slug).toBeLessThan(
        written.indexOf("## My notes"),
      );
    }
  }

  const familyCheck = await cli.inProcess(["family", "check", "--wiki", wiki]);
  expect(familyCheck.kind, entry.slug).toBe("envelope");
  if (familyCheck.kind !== "envelope") return;
  const expected = readFamilyCheckFindings(
    familyCheck.envelope.result.data,
  ).filter((finding) => finding.path === targetRelPath);
  expect(readFiledFindings(filed.envelope.result.data), entry.slug).toEqual(
    expected,
  );
}

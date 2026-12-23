import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { createNoteCli, noteFileArgs } from "./support/note-create.ts";
import { markedPersonTable } from "./support/note-file-plain-text.ts";
import { fixedTestDay } from "./support/seal-check.ts";

const variantTable = {
  ...markedPersonTable,
  families: [
    {
      family: "pet",
      folder: "wiki/pets/",
      familyFields: [],
      headings: [
        { name: "Context", optional: false, plainText: true },
        {
          name: "Evidence",
          optional: false,
          afterVariants: true,
          sourceLines: true,
        },
      ],
      variants: [
        {
          name: "working",
          headings: [
            { name: "Training", plainText: true },
            { name: "Handlers", sourceLines: true },
          ],
        },
      ],
    },
    {
      family: "shed",
      folder: "wiki/sheds/",
      familyFields: [],
      headings: [
        { name: "Context", optional: false },
        { name: "Evidence", optional: false, afterVariants: true },
      ],
      variants: [
        {
          name: "garden",
          headings: [
            { name: "Tools", plainText: true },
            { name: "Receipts", sourceLines: true },
          ],
        },
      ],
    },
  ],
};

function filedHeader(family: string, title: string): readonly string[] {
  return [
    "---",
    `family: ${family}`,
    `title: "${title}"`,
    `summary: "${title}"`,
    `created: "${fixedTestDay}"`,
    "tags: [example-wiki]",
  ];
}

async function fileNote(input: {
  readonly table: Record<string, unknown>;
  readonly record: string;
  readonly text: string;
  readonly family: string;
  readonly variant?: string;
  readonly source?: string;
}) {
  const wiki = familyWikiFixture({
    table: input.table,
    notes: { [input.record]: input.text },
  });
  const run = await createNoteCli().inProcess([
    ...noteFileArgs(wiki, input.record, input.family, input.variant),
    ...(input.source === undefined ? [] : ["--source", input.source]),
  ]);
  expect(run.kind).toBe("envelope");
  if (run.kind !== "envelope") throw new Error("note file gave no envelope");
  return { wiki, run };
}

function expectNothingWritten(
  wiki: string,
  record: string,
  text: string,
  target: string,
): void {
  expect(readFileSync(join(wiki, record), "utf8")).toBe(text);
  expect(existsSync(join(wiki, target))).toBe(false);
}

describe("note file body edges", () => {
  test("the family's marked headings win over its variant's when both mark one", async () => {
    const { wiki, run } = await fileNote({
      table: variantTable,
      record: "wiki/inbox/rex-sheepdog.md",
      text: "Rex herds the sheep at the back paddock.\n",
      family: "pet",
      variant: "working",
      source: "Old notes folder",
    });

    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(readFileSync(join(wiki, "wiki/pets/rex-sheepdog.md"), "utf8")).toBe(
      [
        ...filedHeader("pet", "rex sheepdog"),
        "variant: working",
        "---",
        "",
        "## Context",
        "",
        "Rex herds the sheep at the back paddock.",
        "",
        "## Evidence",
        "",
        "- Old notes folder",
        "",
      ].join("\n"),
    );
  });

  test("a variant's marked headings apply when its family marks none", async () => {
    const { wiki, run } = await fileNote({
      table: variantTable,
      record: "wiki/inbox/potting-shed.md",
      text: "The potting shed holds two spades and a rake.\n",
      family: "shed",
      variant: "garden",
      source: "Hardware store receipt",
    });

    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(readFileSync(join(wiki, "wiki/sheds/potting-shed.md"), "utf8")).toBe(
      [
        ...filedHeader("shed", "potting shed"),
        "variant: garden",
        "---",
        "",
        "## Tools",
        "",
        "The potting shed holds two spades and a rake.",
        "",
        "## Receipts",
        "",
        "- Hardware store receipt",
        "",
      ].join("\n"),
    );
  });

  test("refuses a blank --source without writing or moving", async () => {
    const text = "Nora runs the corner bakery.\n";
    const { wiki, run } = await fileNote({
      table: markedPersonTable,
      record: "wiki/inbox/nora-blank-source.md",
      text,
      family: "person",
      source: "   ",
    });

    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toContain(
      "Source text for --source cannot be blank.",
    );
    expectNothingWritten(
      wiki,
      "wiki/inbox/nora-blank-source.md",
      text,
      "wiki/people/nora-blank-source.md",
    );
  });

  test("refuses a --source holding a carriage return without writing or moving", async () => {
    const text = "Nora runs the corner bakery.\n";
    const { wiki, run } = await fileNote({
      table: markedPersonTable,
      record: "wiki/inbox/nora-return-source.md",
      text,
      family: "person",
      source: "Old notes folder\rSecond line",
    });

    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toContain(
      "Source text for --source cannot contain a line break.",
    );
    expectNothingWritten(
      wiki,
      "wiki/inbox/nora-return-source.md",
      text,
      "wiki/people/nora-return-source.md",
    );
  });

  test("writes the --source text without its surrounding spaces", async () => {
    const { wiki, run } = await fileNote({
      table: markedPersonTable,
      record: "wiki/inbox/nora-spaced-source.md",
      text: "Nora runs the corner bakery.\n",
      family: "person",
      source: "  Old notes folder  ",
    });

    expect(run.exitCode, run.envelope.message).toBe(0);
    const filed = readFileSync(
      join(wiki, "wiki/people/nora-spaced-source.md"),
      "utf8",
    );
    expect(filed.endsWith("## Evidence\n\n- Old notes folder\n")).toBe(true);
  });

  test("files an empty note with no opening heading added", async () => {
    const { wiki, run } = await fileNote({
      table: markedPersonTable,
      record: "wiki/inbox/nora-empty.md",
      text: "",
      family: "person",
    });

    expect(run.exitCode, run.envelope.message).toBe(0);
    const filed = readFileSync(join(wiki, "wiki/people/nora-empty.md"), "utf8");
    expect(filed).not.toContain("## Context");
    expect(filed).toBe(
      [
        ...filedHeader("person", "nora empty"),
        `updated: "${fixedTestDay}"`,
        "---",
        "",
      ].join("\n"),
    );
  });

  test("keeps a leading title line above the opening heading", async () => {
    const { wiki, run } = await fileNote({
      table: markedPersonTable,
      record: "wiki/inbox/nora-titled.md",
      text: "# Nora Titled\n\nNora runs the corner bakery.\n",
      family: "person",
    });

    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(readFileSync(join(wiki, "wiki/people/nora-titled.md"), "utf8")).toBe(
      [
        ...filedHeader("person", "Nora Titled"),
        `updated: "${fixedTestDay}"`,
        "---",
        "",
        "# Nora Titled",
        "",
        "## Context",
        "",
        "Nora runs the corner bakery.",
        "",
      ].join("\n"),
    );
  });

  test("files a note holding only spaces and tabs with no opening heading added", async () => {
    const { wiki, run } = await fileNote({
      table: markedPersonTable,
      record: "wiki/inbox/nora-blank.md",
      text: " \n\t\n",
      family: "person",
    });

    expect(run.exitCode, run.envelope.message).toBe(0);
    const filed = readFileSync(join(wiki, "wiki/people/nora-blank.md"), "utf8");
    expect(filed).not.toContain("## Context");
  });

  test("writes only the source section for a note holding only spaces and tabs", async () => {
    const { wiki, run } = await fileNote({
      table: markedPersonTable,
      record: "wiki/inbox/nora-blank-source.md",
      text: " \n\t\n",
      family: "person",
      source: "Old notes folder",
    });

    expect(run.exitCode, run.envelope.message).toBe(0);
    const filed = readFileSync(
      join(wiki, "wiki/people/nora-blank-source.md"),
      "utf8",
    );
    expect(filed.slice(filed.indexOf("\n---\n") + 5)).toBe(
      "\n## Evidence\n\n- Old notes folder\n",
    );
  });

  test("keeps a leading title line with a tab after its marker", async () => {
    const { wiki, run } = await fileNote({
      table: markedPersonTable,
      record: "wiki/inbox/nora-tabbed.md",
      text: "#\tNora Tabbed\n\nNora runs the corner bakery.\n",
      family: "person",
    });

    expect(run.exitCode, run.envelope.message).toBe(0);
    const filed = readFileSync(
      join(wiki, "wiki/people/nora-tabbed.md"),
      "utf8",
    );
    expect(filed.slice(filed.indexOf("\n---\n") + 5)).toBe(
      "\n#\tNora Tabbed\n\n## Context\n\nNora runs the corner bakery.\n",
    );
  });
});

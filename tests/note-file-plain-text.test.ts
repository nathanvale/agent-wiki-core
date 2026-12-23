import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { createNoteCli, noteFileArgs } from "./support/note-create.ts";
import { fixedTestDay } from "./support/seal-check.ts";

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

describe("note file plain-text heading", () => {
  test("wraps a plain unfiled note under the family's marked plainText heading", async () => {
    const wiki = familyWikiFixture({
      table: markedPersonTable,
      notes: {
        "wiki/inbox/nora-baker.md":
          "Nora runs the corner bakery on Oak Street.\n",
      },
    });
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/nora-baker.md", "person"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    const targetPath = join(wiki, "wiki/people/nora-baker.md");
    expect(readFileSync(targetPath, "utf8")).toBe(
      [
        "---",
        "family: person",
        'title: "nora baker"',
        'summary: "nora baker"',
        `created: "${fixedTestDay}"`,
        "tags: [example-wiki]",
        `updated: "${fixedTestDay}"`,
        "---",
        "",
        "## Context",
        "",
        "Nora runs the corner bakery on Oak Street.",
        "",
      ].join("\n"),
    );
  });

  test("does not count a ## line inside a fenced code block as a heading", async () => {
    const unfiledText = [
      "Biscuit likes the shed door left latched.",
      "",
      "```markdown",
      "## Not a real heading",
      "```",
      "",
    ].join("\n");
    const wiki = familyWikiFixture({
      table: markedPersonTable,
      notes: { "wiki/inbox/nora-fenced.md": unfiledText },
    });
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/nora-fenced.md", "person"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    const targetPath = join(wiki, "wiki/people/nora-fenced.md");
    expect(readFileSync(targetPath, "utf8")).toBe(
      [
        "---",
        "family: person",
        'title: "nora fenced"',
        'summary: "nora fenced"',
        `created: "${fixedTestDay}"`,
        "tags: [example-wiki]",
        `updated: "${fixedTestDay}"`,
        "---",
        "",
        "## Context",
        "",
        "Biscuit likes the shed door left latched.",
        "",
        "```markdown",
        "## Not a real heading",
        "```",
        "",
      ].join("\n"),
    );
  });

  test("leaves a note with its own level-2 heading as it is", async () => {
    const unfiledText = [
      "## Facts",
      "",
      "- Opens the shop at seven on weekdays.",
      "",
    ].join("\n");
    const wiki = familyWikiFixture({
      table: markedPersonTable,
      notes: { "wiki/inbox/nora-headed.md": unfiledText },
    });
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/nora-headed.md", "person"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    const targetPath = join(wiki, "wiki/people/nora-headed.md");
    expect(readFileSync(targetPath, "utf8")).toBe(
      [
        "---",
        "family: person",
        'title: "nora headed"',
        'summary: "nora headed"',
        `created: "${fixedTestDay}"`,
        "tags: [example-wiki]",
        `updated: "${fixedTestDay}"`,
        "---",
        "",
        "## Facts",
        "",
        "- Opens the shop at seven on weekdays.",
        "",
      ].join("\n"),
    );
  });

  test("files a family with no plainText heading byte for byte as before", async () => {
    const unfiledText = "Does the brass kettle need a new whistle valve?\n";
    const wiki = familyWikiFixture({
      table: markedPersonTable,
      notes: { "wiki/inbox/kettle-valve.md": unfiledText },
    });
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/kettle-valve.md", "research"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    const targetPath = join(wiki, "wiki/research/kettle-valve.md");
    expect(readFileSync(targetPath, "utf8")).toBe(
      [
        "---",
        "family: research",
        'title: "kettle valve"',
        'summary: "kettle valve"',
        `created: "${fixedTestDay}"`,
        "tags: [example-wiki]",
        "---",
        "",
        "Does the brass kettle need a new whistle valve?",
        "",
      ].join("\n"),
    );
  });
});

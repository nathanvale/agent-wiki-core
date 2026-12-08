import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { familyWikiFixture } from "./support/family-wiki.ts";
import {
  createNoteCli,
  createWikiTable,
  expectCleanWikiChecks,
  noteFileArgs,
} from "./support/note-create.ts";

function writeExtraFile(
  wikiRoot: string,
  relativePath: string,
  content: string,
): void {
  const fullPath = join(wikiRoot, relativePath);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content, "utf8");
}

describe("note file relative markdown link rebasing", () => {
  test("rebases top-level inbox relative links to family folder and passes note check", async () => {
    const topLinksNote = [
      "---",
      'title: "Top Links"',
      "---",
      "",
      "## Purpose",
      "",
      "See [peer](./peer.md) and [peer notes](./peer.md#notes) for context.",
      "",
    ].join("\n");
    const peerNote = [
      "---",
      'title: "Peer"',
      "---",
      "",
      "## Notes",
      "",
      "Peer content.",
      "",
    ].join("\n");
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/top-links.md": topLinksNote,
        "wiki/inbox/peer.md": peerNote,
      },
    });
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/top-links.md", "project"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(run.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");

    const targetPath = join(wiki, "wiki/projects/top-links.md");
    expect(existsSync(targetPath)).toBe(true);
    const written = readFileSync(targetPath, "utf8");
    expect(written).toContain("See [peer](../inbox/peer.md)");
    expect(written).toContain("and [peer notes](../inbox/peer.md#notes)");
    await expectCleanWikiChecks(cli, wiki);
  });

  test("rebases nested inbox relative links when folder depth changes and passes note check", async () => {
    const deepLinksNote = [
      "---",
      'title: "Deep Links"',
      "---",
      "",
      "## Purpose",
      "",
      "Receipt: [ev](../../../evidence/receipt.txt).",
      "",
      "Sibling: [peer](../sibling.md) and [leaf](./leaf.md).",
      "",
      "Target folder: [existing](../../projects/existing.md#summary).",
      "",
    ].join("\n");
    const existingProject = [
      "---",
      "family: project",
      'title: "Existing"',
      'summary: "Existing"',
      'created: "2026-06-15"',
      "tags: [example-wiki]",
      "status: seed",
      'updated: "2026-06-15"',
      "---",
      "",
      "## Purpose",
      "",
      "Existing project note.",
      "",
    ].join("\n");
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/nested/deep-links.md": deepLinksNote,
        "wiki/inbox/sibling.md": "# Sibling\n",
        "wiki/inbox/nested/leaf.md": "# Leaf\n",
        "wiki/projects/existing.md": existingProject,
      },
    });
    writeExtraFile(wiki, "evidence/receipt.txt", "receipt-001\n");
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/nested/deep-links.md", "project"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(run.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");

    const written = readFileSync(
      join(wiki, "wiki/projects/deep-links.md"),
      "utf8",
    );
    expect(written).toContain("Receipt: [ev](../../evidence/receipt.txt).");
    expect(written).toContain(
      "Sibling: [peer](../inbox/sibling.md) and [leaf](../inbox/nested/leaf.md).",
    );
    expect(written).toContain(
      "Target folder: [existing](existing.md#summary).",
    );
    await expectCleanWikiChecks(cli, wiki);
  });

  test("rebases links that already point outside the wiki root without clamping depth", async () => {
    const outsideNote = [
      "---",
      'title: "Outside Depth"',
      "---",
      "",
      "## Purpose",
      "",
      "External file: [outside](../../../../outside-root.txt?v=1#top).",
      "",
    ].join("\n");
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: { "wiki/inbox/nested/outside-depth.md": outsideNote },
    });
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/nested/outside-depth.md", "project"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);

    const written = readFileSync(
      join(wiki, "wiki/projects/outside-depth.md"),
      "utf8",
    );
    expect(written).toContain(
      "External file: [outside](../../../outside-root.txt?v=1#top).",
    );
  });

  test("preserves frontmatter, code blocks, inline code, external URLs, root-absolute links, and fragments", async () => {
    const exclusionsNote = [
      "---",
      'title: "Exclusions Check"',
      'source_ref: "[frontmatter](./peer.md)"',
      "---",
      "",
      "## Purpose",
      "",
      "Real link: [peer](./peer.md?mode=view#notes).",
      "",
      "Inline code: `[code](./peer.md)` and ``[double](./peer.md)``.",
      "",
      "External: [site](https://example.com/a), [mail](mailto:a@example.com), [same](#notes), [abs](/wiki/inbox/peer.md).",
      "",
      "Escaped: \\[escaped](./peer.md).",
      "",
      "```markdown",
      "[fenced](./peer.md)",
      "[fenced-ref]: ./peer.md",
      "```",
      "",
      "~~~markdown",
      "[tilde](./peer.md)",
      "~~~",
      "",
      "## Notes",
      "",
      "Done.",
      "",
    ].join("\n");
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/exclusions-check.md": exclusionsNote,
        "wiki/inbox/peer.md": "# Peer\n",
      },
    });
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/exclusions-check.md", "project"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);

    const written = readFileSync(
      join(wiki, "wiki/projects/exclusions-check.md"),
      "utf8",
    );
    expect(written).toContain('source_ref: "[frontmatter](./peer.md)"');
    expect(written).toContain(
      "Real link: [peer](../inbox/peer.md?mode=view#notes).",
    );
    expect(written).toContain(
      "Inline code: `[code](./peer.md)` and ``[double](./peer.md)``.",
    );
    expect(written).toContain(
      "External: [site](https://example.com/a), [mail](mailto:a@example.com), [same](#notes), [abs](/wiki/inbox/peer.md).",
    );
    expect(written).toContain("Escaped: \\[escaped](./peer.md).");
    expect(written).toContain(
      "```markdown\n[fenced](./peer.md)\n[fenced-ref]: ./peer.md\n```",
    );
    expect(written).toContain("~~~markdown\n[tilde](./peer.md)\n~~~");
  });

  test("rebases reference-style links, image links, nested image links, titles, and angle-bracket destinations", async () => {
    const richLinksNote = [
      "---",
      'title: "Rich Links"',
      "---",
      "",
      "## Purpose",
      "",
      'Inline titled: [peer](peer.md "Peer Title").',
      "",
      "Image: ![diagram](./diagram.png).",
      "",
      "Nested: [![diagram](./diagram.png)](./peer.md).",
      "",
      "Spaced: [spaced](<./my peer.md#top>).",
      "",
      "Reference: [peer reference][peer-ref].",
      "",
      '[peer-ref]: ./peer.md#notes "Peer Reference"',
      "",
    ].join("\n");
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/rich-links.md": richLinksNote,
        "wiki/inbox/peer.md": "# Peer\n",
        "wiki/inbox/my peer.md": "# My Peer\n",
      },
    });
    writeExtraFile(wiki, "wiki/inbox/diagram.png", "png-bytes");
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/rich-links.md", "project"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);

    const written = readFileSync(
      join(wiki, "wiki/projects/rich-links.md"),
      "utf8",
    );
    expect(written).toContain(
      'Inline titled: [peer](../inbox/peer.md "Peer Title").',
    );
    expect(written).toContain("Image: ![diagram](../inbox/diagram.png).");
    expect(written).toContain(
      "Nested: [![diagram](../inbox/diagram.png)](../inbox/peer.md).",
    );
    expect(written).toContain("Spaced: [spaced](<../inbox/my peer.md#top>).");
    expect(written).toContain(
      '[peer-ref]: ../inbox/peer.md#notes "Peer Reference"',
    );
    await expectCleanWikiChecks(cli, wiki);
  });

  test("leaves relative links unchanged when source and destination directories are identical", async () => {
    const sameFolderTable = {
      ...createWikiTable,
      families: createWikiTable.families.map((entry) =>
        entry.family === "project"
          ? { ...entry, folder: "wiki/inbox/" }
          : entry,
      ),
    };
    const sameFolderNote = [
      "---",
      'title: "Kept Links"',
      "---",
      "",
      "## Purpose",
      "",
      "See [peer](./peer.md) and [other](peer.md#notes).",
      "",
    ].join("\n");
    const wiki = familyWikiFixture({
      table: sameFolderTable,
      notes: {
        "wiki/inbox/draft-note.md": sameFolderNote,
        "wiki/inbox/peer.md": "# Peer\n",
      },
    });
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/draft-note.md", "project"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);

    const written = readFileSync(
      join(wiki, "wiki/inbox/kept-links.md"),
      "utf8",
    );
    expect(written).toContain(
      "See [peer](./peer.md) and [other](peer.md#notes).",
    );
  });
});

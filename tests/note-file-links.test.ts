import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { updateRelativeMarkdownLinks } from "../src/note/file/links/rules.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import {
  createNoteCli,
  createWikiTable,
  expectCleanWikiChecks,
  noteFileArgs,
} from "./support/note-create.ts";

const sameFolderTable = {
  ...createWikiTable,
  families: createWikiTable.families.map((entry) =>
    entry.family === "project" ? { ...entry, folder: "wiki/inbox/" } : entry,
  ),
};

function inboxNote(title: string, body: string): string {
  return `---\ntitle: "${title}"\n---\n\n${body}\n`;
}

function projectNote(title: string, body: string): string {
  return `---\nfamily: project\ntitle: "${title}"\nsummary: "${title}"\ncreated: "2026-06-15"\ntags: [example-wiki]\nstatus: seed\nupdated: "2026-06-15"\n---\n\n${body}\n`;
}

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
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/top-links.md": inboxNote(
          "Top Links",
          "## Purpose\n\nSee [peer](./peer.md) and [peer notes](./peer.md#notes) for context.",
        ),
        "wiki/inbox/peer.md": inboxNote("Peer", "## Notes\n\nPeer content."),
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
    const deepLinksNote = inboxNote(
      "Deep Links",
      [
        "## Purpose",
        "",
        "Receipt: [ev](../../../evidence/receipt.txt).",
        "",
        "Sibling: [peer](../sibling.md) and [leaf](./leaf.md).",
        "",
        "Target folder: [existing](../../projects/existing.md#summary).",
      ].join("\n"),
    );
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/nested/deep-links.md": deepLinksNote,
        "wiki/inbox/sibling.md": "# Sibling\n",
        "wiki/inbox/nested/leaf.md": "# Leaf\n",
        "wiki/projects/existing.md": projectNote(
          "Existing",
          "## Purpose\n\nExisting project note.",
        ),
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

  test("refuses links that resolve outside the wiki root without moving or writing", async () => {
    const sourceText = inboxNote(
      "Outside Depth",
      "## Purpose\n\nExternal file: [outside](../../../../outside-root.txt?v=1#top).",
    );
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/nested/outside-depth.md": sourceText,
      },
    });
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/nested/outside-depth.md", "project"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.message.match(/Repair:/g)).toHaveLength(1);
    expect(
      readFileSync(join(wiki, "wiki/inbox/nested/outside-depth.md"), "utf8"),
    ).toBe(sourceText);
    expect(existsSync(join(wiki, "wiki/projects/outside-depth.md"))).toBe(
      false,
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
    const wiki = familyWikiFixture({
      table: sameFolderTable,
      notes: {
        "wiki/inbox/draft-note.md": inboxNote(
          "Kept Links",
          "## Purpose\n\nSee [peer](./peer.md) and [other](peer.md#notes).",
        ),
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
    expect(
      readFileSync(join(wiki, "wiki/inbox/kept-links.md"), "utf8"),
    ).toContain("See [peer](./peer.md) and [other](peer.md#notes).");
  });

  test("preserves footnotes and prose lines while rebasing valid reference definitions including CRLF", async () => {
    const refBody = [
      "## Purpose",
      "",
      "Fact[^1]. See [a][ref-plain], [b][ref-double], and [c][ref-single].",
      "",
      "[^1]: Some source text.",
      "[Note]: remember this",
      "[ref-plain]: ./peer.md",
      '[ref-double]: ./peer.md "Title"',
      "[ref-single]: <./peer note.md> 'Title'",
    ].join("\n");
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/ref-check.md": inboxNote("Ref Check", refBody),
        "wiki/inbox/peer.md": "# Peer\n",
        "wiki/inbox/peer note.md": "# Peer Note\n",
      },
    });
    const cli = createNoteCli();
    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/ref-check.md", "project"),
    );
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);

    const written = readFileSync(
      join(wiki, "wiki/projects/ref-check.md"),
      "utf8",
    );
    expect(written).toContain("[^1]: Some source text.");
    expect(written).toContain("[Note]: remember this");
    expect(written).toContain("[ref-plain]: ../inbox/peer.md");
    expect(written).toContain('[ref-double]: ../inbox/peer.md "Title"');
    expect(written).toContain("[ref-single]: <../inbox/peer note.md> 'Title'");
    await expectCleanWikiChecks(cli, wiki);

    const crlfInput =
      '[^1]: Some source text.\r\n[Note]: remember this\r\n[ref]: ./peer.md "Title"\r\n';
    expect(
      updateRelativeMarkdownLinks(
        crlfInput,
        "wiki/inbox/ref-check.md",
        "wiki/projects/ref-check.md",
      ),
    ).toEqual({
      kind: "ok",
      body: '[^1]: Some source text.\r\n[Note]: remember this\r\n[ref]: ../inbox/peer.md "Title"\r\n',
    });
  });

  test("rebases multi-line wrapped links for in-wiki and nested out-of-root targets", async () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/wrapped-top.md": inboxNote(
          "Wrapped Top",
          "## Purpose\n\nSee the [peer\nnote](./peer.md) for context.",
        ),
        "wiki/inbox/nested/wrapped-deep.md": inboxNote(
          "Wrapped Deep",
          "## Purpose\n\nSee the [ev\nreceipt](../../../evidence/receipt.txt) for context.",
        ),
        "wiki/inbox/peer.md": "# Peer\n",
      },
    });
    writeExtraFile(wiki, "evidence/receipt.txt", "receipt-002\n");
    const cli = createNoteCli();

    const topRun = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/wrapped-top.md", "project"),
    );
    const deepRun = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/nested/wrapped-deep.md", "project"),
    );
    expect(topRun.kind).toBe("envelope");
    expect(deepRun.kind).toBe("envelope");
    if (topRun.kind !== "envelope" || deepRun.kind !== "envelope") return;
    expect(topRun.exitCode, topRun.envelope.message).toBe(0);
    expect(deepRun.exitCode, deepRun.envelope.message).toBe(0);

    expect(
      readFileSync(join(wiki, "wiki/projects/wrapped-top.md"), "utf8"),
    ).toContain("See the [peer\nnote](../inbox/peer.md)");
    expect(
      readFileSync(join(wiki, "wiki/projects/wrapped-deep.md"), "utf8"),
    ).toContain("See the [ev\nreceipt](../../evidence/receipt.txt)");
    await expectCleanWikiChecks(cli, wiki);
  });

  test("rebases self-links when moved or renamed across folders", async () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/top-links.md": inboxNote(
          "Top Links",
          "## Purpose\n\nJump to [self](./top-links.md#notes).\n\n## Notes\n\nDetails.",
        ),
        "wiki/inbox/draft-note.md": inboxNote(
          "Renamed Title",
          "## Purpose\n\nJump to [self](./draft-note.md#notes) and [peer](./peer.md).\n\n## Notes\n\nDetails.",
        ),
        "wiki/inbox/peer.md": "# Peer\n",
      },
    });
    const cli = createNoteCli();

    const movedRun = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/top-links.md", "project"),
    );
    const renamedRun = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/draft-note.md", "project"),
    );
    expect(movedRun.kind).toBe("envelope");
    expect(renamedRun.kind).toBe("envelope");
    if (movedRun.kind !== "envelope" || renamedRun.kind !== "envelope") return;
    expect(movedRun.exitCode, movedRun.envelope.message).toBe(0);
    expect(renamedRun.exitCode, renamedRun.envelope.message).toBe(0);

    expect(
      readFileSync(join(wiki, "wiki/projects/top-links.md"), "utf8"),
    ).toContain("Jump to [self](./top-links.md#notes).");
    expect(
      readFileSync(join(wiki, "wiki/projects/renamed-title.md"), "utf8"),
    ).toContain(
      "Jump to [self](./renamed-title.md#notes) and [peer](../inbox/peer.md).",
    );
    await expectCleanWikiChecks(cli, wiki);
  });

  test("rebases self-links on same-folder renames while preserving peer links", async () => {
    const wiki = familyWikiFixture({
      table: sameFolderTable,
      notes: {
        "wiki/inbox/draft-note.md": inboxNote(
          "Renamed Title",
          "## Purpose\n\nJump to [self](./draft-note.md#notes) and [peer](./peer.md).\n\n## Notes\n\nDetails.",
        ),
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
    expect(
      readFileSync(join(wiki, "wiki/inbox/renamed-title.md"), "utf8"),
    ).toContain(
      "Jump to [self](./renamed-title.md#notes) and [peer](./peer.md).",
    );
    await expectCleanWikiChecks(cli, wiki);
  });

  test("fails note check with DOMAIN_NOTES_BROKEN_LINKS when an unrebased body is placed in wiki/projects", async () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/projects/top-links.md": projectNote(
          "Top Links",
          "## Purpose\n\nSee [peer](./peer.md) for context.",
        ),
        "wiki/inbox/peer.md": "# Peer\n",
      },
    });
    const cli = createNoteCli();

    const checkRun = await cli.inProcess(["note", "check", "--wiki", wiki]);

    expect(checkRun.kind).toBe("envelope");
    if (checkRun.kind !== "envelope") return;
    expect(checkRun.exitCode, checkRun.envelope.message).not.toBe(0);
    expect(checkRun.envelope.result.causeCode).toBe(
      "DOMAIN_NOTES_BROKEN_LINKS",
    );
  });
});

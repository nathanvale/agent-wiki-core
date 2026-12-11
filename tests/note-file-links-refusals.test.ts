import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { updateRelativeMarkdownLinks } from "../src/note/file/links/rules.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { relativeLinkGrowth } from "./support/relative-link-growth.ts";
import {
  createNoteCli,
  createWikiTable,
  noteFileArgs,
} from "./support/note-create.ts";

function inboxNote(title: string, body: string): string {
  return `---\ntitle: "${title}"\n---\n\n${body}\n`;
}

describe("note file escaping-link refusals and rebaser edge cases", () => {
  test("rebases inline, reference, blockquoted reference, and HTML anchor links while preserving multiline code spans and indented code blocks", async () => {
    const body = [
      "## Purpose",
      "",
      "Inline: [peer](./peer.md).",
      "",
      "Ref: [peer ref][r] and [quoted ref][qr].",
      "",
      "[r]: ./peer.md",
      "> [qr]: ./peer.md",
      '> > [nqr]: ./peer.md "Nested"',
      "",
      '<a href="./peer.md">html peer</a>',
      '<a class="btn" href=\'./peer.md?v=1#top\' target="_blank">single</a>',
      "",
      "`start",
      "[peer-in-multiline-span](./peer.md)",
      "[escape-in-multiline](../../../../outside.md)` and [after-span](./peer.md)",
      "",
      "    [peer-in-indented-code](./peer.md)",
      "    [escape-in-indented](../../../../outside.md)",
      '\t<a href="../../../../outside.md">tab escape</a>',
    ].join("\n");
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/edge-links.md": inboxNote("Edge Links", body),
        "wiki/inbox/peer.md": "# Peer\n",
      },
    });
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/edge-links.md", "project"),
    );

    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);

    const written = readFileSync(
      join(wiki, "wiki/projects/edge-links.md"),
      "utf8",
    );
    expect(written).toContain("Inline: [peer](../inbox/peer.md).");
    expect(written).toContain("[r]: ../inbox/peer.md");
    expect(written).toContain("> [qr]: ../inbox/peer.md");
    expect(written).toContain('> > [nqr]: ../inbox/peer.md "Nested"');
    expect(written).toContain('<a href="../inbox/peer.md">html peer</a>');
    expect(written).toContain(
      '<a class="btn" href=\'../inbox/peer.md?v=1#top\' target="_blank">single</a>',
    );
    expect(written).toContain(
      "`start\n[peer-in-multiline-span](./peer.md)\n[escape-in-multiline](../../../../outside.md)` and [after-span](../inbox/peer.md)",
    );
    expect(written).toContain(
      '    [peer-in-indented-code](./peer.md)\n    [escape-in-indented](../../../../outside.md)\n\t<a href="../../../../outside.md">tab escape</a>',
    );
  });

  test("refuses escaping inline, reference, blockquoted reference, and HTML anchor links with exit 3 and one Repair clause", async () => {
    const cases: readonly { readonly name: string; readonly line: string }[] = [
      { name: "inline", line: "[outside](../../../../outside.md)" },
      { name: "reference", line: "[out-ref]: ../../../../outside.md" },
      { name: "quoted-ref", line: "> [out-qref]: ../../../../outside.md" },
      { name: "html", line: '<a href="../../../../outside.md">outside</a>' },
    ];
    const cli = createNoteCli();

    for (const item of cases) {
      const sourceText = inboxNote(`Escape ${item.name}`, item.line);
      const sourcePath = `wiki/inbox/escape-${item.name}.md`;
      const targetPath = `wiki/projects/escape-${item.name}.md`;
      const wiki = familyWikiFixture({
        table: createWikiTable,
        notes: { [sourcePath]: sourceText },
      });

      const run = await cli.inProcess(
        noteFileArgs(wiki, sourcePath, "project"),
      );
      expect(run.kind).toBe("envelope");
      if (run.kind !== "envelope") return;
      expect(run.exitCode, item.name).toBe(3);
      expect(run.envelope.message.match(/Repair:/g)).toHaveLength(1);
      expect(readFileSync(join(wiki, sourcePath), "utf8")).toBe(sourceText);
      expect(existsSync(join(wiki, targetPath))).toBe(false);
    }
  });

  test("distinguishes mid-paragraph continuation, unmatched backticks, and HTML attribute boundaries", () => {
    const body = [
      "See",
      "    [continuation](./peer.md)",
      "",
      "    [indented-block](./peer.md)",
      "",
      "Unclosed `backtick",
      "[after-unclosed](./peer.md)",
      "",
      '<a data-href="./peer.md" title="a > b" href="./peer.md">ok</a>',
      '<article href="./peer.md">not-anchor</article>',
    ].join("\n");

    const outcome = updateRelativeMarkdownLinks(
      body,
      "wiki/inbox/sample.md",
      "wiki/projects/sample.md",
    );
    expect(outcome.kind).toBe("ok");
    if (outcome.kind !== "ok") return;
    expect(outcome.body).toContain("See\n    [continuation](../inbox/peer.md)");
    expect(outcome.body).toContain("\n    [indented-block](./peer.md)\n");
    expect(outcome.body).toContain(
      "Unclosed `backtick\n[after-unclosed](../inbox/peer.md)",
    );
    expect(outcome.body).toContain(
      '<a data-href="./peer.md" title="a > b" href="../inbox/peer.md">ok</a>',
    );
    expect(outcome.body).toContain(
      '<article href="./peer.md">not-anchor</article>',
    );
  });

  test("property check: every non-code escaping link is refused and every in-wiki or code-protected link succeeds", () => {
    const sourcePaths: readonly string[] = [
      "wiki/inbox/a.md",
      "wiki/inbox/sub/a.md",
      "wiki/inbox/sub/deep/a.md",
    ];
    const syntaxes: readonly ((dest: string) => string)[] = [
      (dest: string) => `[link](${dest})`,
      (dest: string) => `[link](<${dest}>)`,
      (dest: string) => `[ref]: ${dest}`,
      (dest: string) => `> [qref]: ${dest}`,
      (dest: string) => `<a href="${dest}">html</a>`,
      (dest: string) => `<a href='${dest}'>html</a>`,
      (dest: string) => `<A HREF=${dest}>html</A>`,
    ];
    const protectedWrappers: readonly ((snippet: string) => string)[] = [
      (snippet: string) => `\`\`\`md\n${snippet}\n\`\`\``,
      (snippet: string) => `    ${snippet}`,
      (snippet: string) => `\t${snippet}`,
      (snippet: string) => `\`open\nsee ${snippet}\``,
    ];

    let checkedCases = 0;
    for (const sourcePath of sourcePaths) {
      const sourceDepth = sourcePath.split("/").length - 1;
      for (let upCount = 1; upCount <= 4; upCount += 1) {
        const dest = `${"../".repeat(upCount)}shared/file.md`;
        const escapes = upCount > sourceDepth;
        for (const render of syntaxes) {
          const snippet = render(dest);
          const rawOutcome = updateRelativeMarkdownLinks(
            snippet,
            sourcePath,
            "wiki/projects/a.md",
          );
          if (escapes) {
            expect(rawOutcome).toEqual({ kind: "refused", destination: dest });
          } else {
            expect(rawOutcome.kind).toBe("ok");
          }
          for (const wrap of protectedWrappers) {
            const wrapped = wrap(snippet);
            expect(
              updateRelativeMarkdownLinks(
                wrapped,
                sourcePath,
                "wiki/projects/a.md",
              ),
            ).toEqual({ kind: "ok", body: wrapped });
            checkedCases += 1;
          }
        }
      }
    }
    expect(checkedCases).toBe(336);
  });

  test("rebases links in loose list continuations and nested sub-bullets while preserving deeper indented code", () => {
    const body = [
      "1. Step one",
      "",
      "    See [peer](./peer.md).",
      "",
      "       [code-in-ordered](./peer.md)",
      "",
      "- a",
      "",
      "    - b [peer](./peer.md)",
      "",
      "\t- c [peer](./peer.md)",
      "",
      "Regular paragraph",
      "",
      "    [code-after-list](./peer.md)",
    ].join("\n");

    const outcome = updateRelativeMarkdownLinks(
      body,
      "wiki/inbox/list-links.md",
      "wiki/projects/list-links.md",
    );
    expect(outcome.kind).toBe("ok");
    if (outcome.kind !== "ok") return;
    expect(outcome.body).toContain(
      "1. Step one\n\n    See [peer](../inbox/peer.md).",
    );
    expect(outcome.body).toContain("\n       [code-in-ordered](./peer.md)\n");
    expect(outcome.body).toContain("- a\n\n    - b [peer](../inbox/peer.md)");
    expect(outcome.body).toContain("\n\t- c [peer](../inbox/peer.md)\n");
    expect(outcome.body).toContain("\n    [code-after-list](./peer.md)");

    const escapingContinuation = [
      "1. Step one",
      "",
      "    See [outside](../../../../outside.md).",
    ].join("\n");
    expect(
      updateRelativeMarkdownLinks(
        escapingContinuation,
        "wiki/inbox/list-links.md",
        "wiki/projects/list-links.md",
      ),
    ).toEqual({ kind: "refused", destination: "../../../../outside.md" });
  });

  test("stops multiline code-span lookahead at CommonMark block starters", () => {
    const body = [
      "- Press the ` key",
      "- See [peer](./peer.md)",
      "- Run `npm test`",
    ].join("\n");

    const outcome = updateRelativeMarkdownLinks(
      body,
      "wiki/inbox/list-backtick.md",
      "wiki/projects/list-backtick.md",
    );
    expect(outcome).toEqual({
      kind: "ok",
      body: [
        "- Press the ` key",
        "- See [peer](../inbox/peer.md)",
        "- Run `npm test`",
      ].join("\n"),
    });

    const escapingAfterBlockStarter = [
      "- Press the ` key",
      "- See [outside](../../../../outside.md)",
      "- Run `npm test`",
    ].join("\n");
    expect(
      updateRelativeMarkdownLinks(
        escapingAfterBlockStarter,
        "wiki/inbox/list-backtick.md",
        "wiki/projects/list-backtick.md",
      ),
    ).toEqual({ kind: "refused", destination: "../../../../outside.md" });
  });

  test("refuses encoded, backslash-escaped, HTML-entity, and backslash-separated escaping links", () => {
    const cases: readonly {
      readonly snippet: string;
      readonly dest: string;
    }[] = [
      {
        snippet: "[x](%2e%2e/%2e%2e/%2e%2e/%2e%2e/outside.md)",
        dest: "%2e%2e/%2e%2e/%2e%2e/%2e%2e/outside.md",
      },
      {
        snippet: "[x](\\.\\./\\.\\./\\.\\./\\.\\./outside.md)",
        dest: "\\.\\./\\.\\./\\.\\./\\.\\./outside.md",
      },
      {
        snippet:
          '<a href="&#46;&#46;/&#46;&#46;/&#46;&#46;/&#46;&#46;/o.md">o</a>',
        dest: "&#46;&#46;/&#46;&#46;/&#46;&#46;/&#46;&#46;/o.md",
      },
      {
        snippet:
          '<a href="&#x2e;&#x2e;/&#x2e;&#x2e;/&#x2e;&#x2e;/&#x2e;&#x2e;/o.md">o</a>',
        dest: "&#x2e;&#x2e;/&#x2e;&#x2e;/&#x2e;&#x2e;/&#x2e;&#x2e;/o.md",
      },
      {
        snippet: "[x](..\\..\\..\\..\\outside.md)",
        dest: "..\\..\\..\\..\\outside.md",
      },
      {
        snippet: "[x](<../../../../outside.md>)",
        dest: "../../../../outside.md",
      },
    ];

    for (const item of cases) {
      expect(
        updateRelativeMarkdownLinks(
          item.snippet,
          "wiki/inbox/encoded.md",
          "wiki/projects/encoded.md",
        ),
        item.dest,
      ).toEqual({ kind: "refused", destination: item.dest });
    }
  });

  test("refuses escaping links on same-folder moves and rebases uppercase and unquoted HTML hrefs", async () => {
    const sameFolderTable = {
      ...createWikiTable,
      families: createWikiTable.families.map((entry) =>
        entry.family === "project"
          ? { ...entry, folder: "wiki/inbox/" }
          : entry,
      ),
    };
    const sourceText = inboxNote(
      "Same Folder Escape",
      "See [outside](../../../../outside.md).",
    );
    const wiki = familyWikiFixture({
      table: sameFolderTable,
      notes: { "wiki/inbox/same-folder-draft.md": sourceText },
    });
    const cli = createNoteCli();

    const run = await cli.inProcess(
      noteFileArgs(wiki, "wiki/inbox/same-folder-draft.md", "project"),
    );
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode).toBe(3);
    expect(run.envelope.message).toContain(
      'relative link "../../../../outside.md" that resolves outside the wiki root',
    );
    expect(run.envelope.message.match(/Repair:/g)).toHaveLength(1);
    expect(
      readFileSync(join(wiki, "wiki/inbox/same-folder-draft.md"), "utf8"),
    ).toBe(sourceText);
    expect(existsSync(join(wiki, "wiki/inbox/same-folder-escape.md"))).toBe(
      false,
    );

    const htmlOutcome = updateRelativeMarkdownLinks(
      '<A HREF="./peer.md">upper</A> and <a href=./peer.md>unquoted</a>',
      "wiki/inbox/html-forms.md",
      "wiki/projects/html-forms.md",
    );
    expect(htmlOutcome).toEqual({
      kind: "ok",
      body: '<A HREF="../inbox/peer.md">upper</A> and <a href=../inbox/peer.md>unquoted</a>',
    });
  });

  test("preserves HTML-entity absolute, scheme, and fragment destinations verbatim while rebasing relative hrefs", () => {
    const positiveControl = updateRelativeMarkdownLinks(
      '<a href="./peer.md">peer</a>',
      "wiki/inbox/entity-links.md",
      "wiki/projects/entity-links.md",
    );
    expect(positiveControl).toEqual({
      kind: "ok",
      body: '<a href="../inbox/peer.md">peer</a>',
    });

    const verbatimSnippets: readonly string[] = [
      '<a href="&sol;/peer.md">sol</a>',
      '<a href="&#47;peer.md">slash</a>',
      '<a href="http&colon;//example.com/peer.md">http</a>',
      '<a href="mailto&#58;a@b.example">mail</a>',
      '<a href="&#35;section">hash</a>',
      "[abs](\\/peer.md)",
      "[http](http\\://example.com/peer.md)",
    ];
    for (const snippet of verbatimSnippets) {
      expect(
        updateRelativeMarkdownLinks(
          snippet,
          "wiki/inbox/entity-links.md",
          "wiki/projects/entity-links.md",
        ),
        snippet,
      ).toEqual({ kind: "ok", body: snippet });
    }
  });

  test("restores outer list content column after nested list dedent and keeps 2. inside multiline code spans", () => {
    const nestedList =
      "- outer\n  - inner\n\n  Outer text.\n\n    See [peer](./peer.md).\n\n      [indented-code](./peer.md)";
    expect(
      updateRelativeMarkdownLinks(
        nestedList,
        "wiki/inbox/nested-list.md",
        "wiki/projects/nested-list.md",
      ),
    ).toEqual({
      kind: "ok",
      body: "- outer\n  - inner\n\n  Outer text.\n\n    See [peer](../inbox/peer.md).\n\n      [indented-code](./peer.md)",
    });

    const orderedInSpan =
      "`open\n2. [example](./peer.md)\nclose` and [after](./peer.md)";
    expect(
      updateRelativeMarkdownLinks(
        orderedInSpan,
        "wiki/inbox/ordered-span.md",
        "wiki/projects/ordered-span.md",
      ),
    ).toEqual({
      kind: "ok",
      body: "`open\n2. [example](./peer.md)\nclose` and [after](../inbox/peer.md)",
    });
  });

  test("quotes unquoted HTML href when rebased path has spaces and normalizes percent-encoded dot segments", () => {
    expect(
      updateRelativeMarkdownLinks(
        "<a href=./peer.md>spaced</a>",
        "wiki/inbox/my folder/note.md",
        "wiki/projects/note.md",
      ),
    ).toEqual({
      kind: "ok",
      body: '<a href="../inbox/my folder/peer.md">spaced</a>',
    });

    expect(
      updateRelativeMarkdownLinks(
        "See [up](%2e/../peer.md) and [upper](%2E/../peer.md) and [two](%2e%2e/peer.md).",
        "wiki/inbox/dot-encoded.md",
        "wiki/projects/dot-encoded.md",
      ),
    ).toEqual({
      kind: "ok",
      body: "See [up](../peer.md) and [upper](../peer.md) and [two](../peer.md).",
    });
  });

  test("handles unfinished blockquoted reference labels and long unmatched-backtick paragraphs in linear time", () => {
    const redosBody = (backslashes: number): string =>
      `> [${"\\".repeat(backslashes)}\n[peer](./peer.md)`;
    expect(
      relativeLinkGrowth({
        body: redosBody,
        smallSize: 12,
        largeSize: 24,
        batch: 20,
      }),
    ).toEqual({ smallSize: 12, largeSize: 24, growth: "linear" });

    const longBody = (lineCount: number): string =>
      `${Array.from(
        { length: lineCount },
        (_, idx) => `line ${String(idx)} \` unmatched [peer](./peer.md)`,
      ).join("\n")}\n\n[end](./peer.md)`;
    expect(
      relativeLinkGrowth({
        body: longBody,
        smallSize: 50,
        largeSize: 800,
        batch: 3,
      }),
    ).toEqual({ smallSize: 50, largeSize: 800, growth: "linear" });

    const redosLine = `> [${"\\".repeat(200)}`;
    const redosOutcome = updateRelativeMarkdownLinks(
      `${redosLine}\n[peer](./peer.md)`,
      "wiki/inbox/redos.md",
      "wiki/projects/redos.md",
    );
    expect(redosOutcome).toEqual({
      kind: "ok",
      body: `${redosLine}\n[peer](../inbox/peer.md)`,
    });

    const longOutcome = updateRelativeMarkdownLinks(
      longBody(400),
      "wiki/inbox/long.md",
      "wiki/projects/long.md",
    );
    expect(longOutcome.kind).toBe("ok");
    if (longOutcome.kind === "ok") {
      expect(longOutcome.body).toEndWith("\n\n[end](../inbox/peer.md)");
    }
  });
});

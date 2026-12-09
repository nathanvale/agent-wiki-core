import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { updateRelativeMarkdownLinks } from "../src/note/file/links/rules.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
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
    const sourcePaths = [
      "wiki/inbox/a.md",
      "wiki/inbox/sub/a.md",
      "wiki/inbox/sub/deep/a.md",
    ] as const;
    const syntaxes = [
      (dest: string) => `[link](${dest})`,
      (dest: string) => `[ref]: ${dest}`,
      (dest: string) => `> [qref]: ${dest}`,
      (dest: string) => `<a href="${dest}">html</a>`,
      (dest: string) => `<a href='${dest}'>html</a>`,
    ] as const;
    const protectedWrappers = [
      (snippet: string) => `\`\`\`md\n${snippet}\n\`\`\``,
      (snippet: string) => `    ${snippet}`,
      (snippet: string) => `\t${snippet}`,
      (snippet: string) => `\`open\n${snippet}\``,
    ] as const;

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
    expect(checkedCases).toBe(240);
  });
});

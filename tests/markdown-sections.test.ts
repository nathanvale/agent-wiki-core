import { describe, expect, test } from "bun:test";
import { checkNote, readFamilyTable } from "agent-wiki-core/family";
import type { NoteRules } from "agent-wiki-core/family";
import { parseNote } from "agent-wiki-core/notes";
import { parseObsidianNoteLayout } from "../src/note-surface/obsidian-section-edit.ts";
import {
  bodyOf,
  rawSectionsOf,
  sectionBodies,
  sectionsOf,
  splitMarkdownSections,
} from "../src/shared/markdown-sections.ts";
import { codeFenceCases } from "./support/block-marker-notes.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";

test("sectionBodies preserves mixed-case headings, normalises CRLF line endings, strips code, and merges exact duplicates", () => {
  const markdown = [
    "---",
    'title: "Mixed Case Note"',
    "---",
    "",
    "# Mixed Case Note",
    "",
    "## Mixed Case  ",
    "",
    "First line.",
    "```markdown",
    "## Ignored Heading",
    "```",
    "Inline `## Also Ignored` text.",
    "",
    "## mixed case",
    "",
    "Lowercase heading stays separate.",
    "",
    "## Mixed Case",
    "",
    "Second part.",
  ].join("\r\n");

  const result = sectionBodies(markdown);

  expect([...result.keys()]).toEqual(["Mixed Case", "mixed case"]);
  expect(result.get("Mixed Case")).toBe(
    "\n\nFirst line.\n\nInline  text.\n\n\n\nSecond part.",
  );
  expect(result.get("mixed case")).toBe(
    "\n\nLowercase heading stays separate.\n\n",
  );
});

test("sectionsOf lowercases mixed-case headings, merges case-insensitively, and does not normalise CRLF line endings", () => {
  const lfMarkdown = [
    "---",
    'title: "Mixed Case Note"',
    "---",
    "",
    "# Mixed Case Note",
    "",
    "## Mixed Case\t",
    "",
    "First line.",
    "~~~markdown",
    "## Ignored Heading",
    "~~~",
    "",
    "## mixed case",
    "",
    "Merged part.",
    "",
    "## Details",
    "",
    "Body text.",
  ].join("\n");

  const lfResult = sectionsOf({ text: lfMarkdown });

  expect([...lfResult.keys()]).toEqual(["mixed case", "details"]);
  expect(lfResult.get("mixed case")).toBe(
    "\n\nFirst line.\n\n\n\n\nMerged part.\n\n",
  );
  expect(lfResult.get("details")).toBe("\n\nBody text.");

  const crlfMarkdown = ["## Mixed Case", "", "Line one.", "Line two."].join(
    "\r\n",
  );

  const crlfResult = sectionsOf({ text: crlfMarkdown });

  expect([...crlfResult.keys()]).toEqual(["mixed case"]);
  expect(crlfResult.get("mixed case")).toBe("\r\n\r\nLine one.\r\nLine two.");
});

describe("block markers check: one section splitter agrees on fenced headings across all callers", () => {
  function headingsFromAllCallers(text: string): {
    readonly sectionsOf: readonly string[];
    readonly sectionBodies: readonly string[];
    readonly rawSectionsOf: readonly string[];
    readonly splitMarkdownSections: readonly string[];
    readonly layout: readonly string[];
  } {
    return {
      sectionsOf: [...sectionsOf({ text }).keys()],
      sectionBodies: [...sectionBodies(text).keys()].map((heading) =>
        heading.toLowerCase(),
      ),
      rawSectionsOf: [...rawSectionsOf({ text }).keys()],
      splitMarkdownSections: splitMarkdownSections(
        bodyOf({ text }),
        2,
      ).sections.map((section) => section.key),
      layout: parseObsidianNoteLayout(text, "Real").sections.map((section) =>
        section.name.toLowerCase(),
      ),
    };
  }

  test("block markers check: a two-space indented fence around a fake heading returns only Real in every caller", () => {
    const fenced = ["## Real", "", "  ```markdown", "## Fake", "  ```"].join(
      "\n",
    );
    const observed = headingsFromAllCallers(fenced);
    expect(observed.sectionsOf).toEqual(["real"]);
    expect(observed.sectionBodies).toEqual(["real"]);
    expect(observed.rawSectionsOf).toEqual(["real"]);
    expect(observed.splitMarkdownSections).toEqual(["real"]);
    expect(observed.layout).toEqual(["real"]);

    const unfenced = ["## Real", "", "Text.", "", "## Fake", "", "More."].join(
      "\n",
    );
    const control = headingsFromAllCallers(unfenced);
    expect(control.sectionsOf).toEqual(["real", "fake"]);
    expect(control.sectionBodies).toEqual(["real", "fake"]);
    expect(control.rawSectionsOf).toEqual(["real", "fake"]);
    expect(control.splitMarkdownSections).toEqual(["real", "fake"]);
    expect(control.layout).toEqual(["real", "fake"]);
  });

  test("block markers check: generated fence matrix makes all section splitters agree on closed, unclosed, nested and CRLF fences", () => {
    const fenceSpecs = codeFenceCases();
    const mismatches = (
      label: string,
      text: string,
      expected: readonly string[],
    ): readonly string[] =>
      Object.entries(headingsFromAllCallers(text)).flatMap(([caller, keys]) =>
        keys.join(",") === expected.join(",")
          ? []
          : [`${label} ${caller}: got ${JSON.stringify(keys)}`],
      );
    const failures = fenceSpecs.flatMap((spec) => {
      const inside =
        spec.shorter === null
          ? ["## Fake", `${spec.fence}js`, "## Still fake"]
          : [spec.shorter, "## Fake", `${spec.fence}js`, "## Still fake"];
      const closedText = [
        "## Real",
        "",
        `${spec.indent}${spec.fence}${spec.info}`,
        ...inside,
        `${spec.indent}${spec.fence}  `,
        "",
        "## After",
        "",
        "Done.",
      ].join(spec.eol);
      const unclosedText = [
        "## Real",
        "",
        `${spec.indent}${spec.fence}${spec.info}`,
        ...inside,
      ].join(spec.eol);
      const tag = `${spec.char}x${String(spec.length)} indent=${String(spec.indent.length)} eol=${JSON.stringify(spec.eol)}`;
      return [
        ...mismatches(`closed ${tag}`, closedText, ["real", "after"]),
        ...mismatches(`unclosed ${tag}`, unclosedText, ["real"]),
      ];
    });

    expect(fenceSpecs.length * 2).toBeGreaterThan(150);
    expect(failures).toEqual([]);

    const fourSpaceNonFence = [
      "## Real",
      "",
      "    ```markdown",
      "## Visible",
      "    ```",
    ].join("\n");
    const nonFence = headingsFromAllCallers(fourSpaceNonFence);
    expect(nonFence.sectionsOf).toEqual(["real", "visible"]);
    expect(nonFence.sectionBodies).toEqual(["real", "visible"]);
    expect(nonFence.rawSectionsOf).toEqual(["real", "visible"]);
    expect(nonFence.splitMarkdownSections).toEqual(["real", "visible"]);
    expect(nonFence.layout).toEqual(["real", "visible"]);
  });
});

describe("HTML comments in sectionsOf and sectionBodies", () => {
  const markdownLinkPattern = /\[[^\]]+\]\([^)]+\)/;

  const evidenceLinkRule: NoteRules = (note) => {
    const evidence = sectionsOf(note).get("evidence") ?? "";
    if (markdownLinkPattern.test(evidence)) return [];
    return [
      {
        path: note.path,
        kind: "evidence-without-link",
        detail: "Evidence section must contain a live markdown link.",
      },
    ];
  };

  function evidenceNote(evidenceBody: string): string {
    return [
      "---",
      "family: decision",
      'summary: "Pick a clear option."',
      "created: 2026-11-28",
      "tags: [example-wiki]",
      "---",
      "",
      "# Sample Note",
      "",
      "## Answer",
      "",
      "Choose option A.",
      "",
      "## Evidence",
      "",
      evidenceBody,
      "",
    ].join("\n");
  }

  test("single-line HTML comment containing a fake link is stripped and caught as evidence-without-link while a real link passes", () => {
    const loaded = readFamilyTable(
      familyWikiFixture({
        table: {
          baseTag: "example-wiki",
          noteNames: "any",
          families: [
            {
              family: "decision",
              folder: "wiki/decisions/",
              headings: [
                { name: "Answer", optional: false },
                { name: "Evidence", optional: false },
              ],
            },
          ],
        },
      }),
    );
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    const commentedOnly = parseNote(
      "wiki/decisions/commented.md",
      evidenceNote("See email. <!-- [fake](a.md) -->"),
    );
    expect(sectionsOf(commentedOnly).get("evidence")).not.toContain(
      "[fake](a.md)",
    );
    expect(sectionBodies(commentedOnly.text).get("Evidence")).not.toContain(
      "[fake](a.md)",
    );
    expect(
      checkNote(commentedOnly, loaded.table, {
        noteRules: evidenceLinkRule,
      }).map((finding) => finding.kind),
    ).toEqual(["evidence-without-link"]);

    const withRealLink = parseNote(
      "wiki/decisions/real.md",
      evidenceNote("See email. [real](a.md)"),
    );
    expect(sectionsOf(withRealLink).get("evidence")).toContain("[real](a.md)");
    expect(
      checkNote(withRealLink, loaded.table, { noteRules: evidenceLinkRule }),
    ).toEqual([]);
  });

  test("multi-line and unclosed HTML comments containing fake links are stripped without leaking into the next section", () => {
    const multiLine = [
      "## Evidence",
      "",
      "Before.",
      "<!--",
      "[fake](a.md)",
      "```",
      "[still-fake](b.md)",
      "```",
      "-->",
      "After.",
      "",
      "## Notes",
      "",
      "Unclosed <!-- [hidden](c.md)",
      "[also-hidden](d.md)",
      "",
      "## Next",
      "",
      "Visible [kept](e.md).",
    ].join("\n");

    const result = sectionsOf({ text: multiLine });

    const evidence = result.get("evidence") ?? "";
    expect(evidence).toContain("Before.");
    expect(evidence).toContain("After.");
    expect(evidence).not.toContain("[fake](a.md)");
    expect(evidence).not.toContain("[still-fake](b.md)");

    const notes = result.get("notes") ?? "";
    expect(notes).toContain("Unclosed ");
    expect(notes).not.toContain("[hidden](c.md)");
    expect(notes).not.toContain("[also-hidden](d.md)");

    expect(result.get("next")).toContain("Visible [kept](e.md).");
  });

  test("adjacent real link and commented fake link preserves the real link and removes the comment", () => {
    const markdown = [
      "## Evidence",
      "",
      "[real](a.md) <!-- [fake](b.md) -->",
      "<!-- [fake-before](c.md) --> [also-real](d.md)",
      "<!-- don't use `tick --> [after-tick](e.md)",
    ].join("\r\n");

    const result = sectionsOf({ text: markdown });
    const evidence = result.get("evidence") ?? "";

    expect(evidence).toContain("[real](a.md)");
    expect(evidence).toContain("[also-real](d.md)");
    expect(evidence).toContain("[after-tick](e.md)");
    expect(evidence).not.toContain("[fake](b.md)");
    expect(evidence).not.toContain("[fake-before](c.md)");
    expect(evidence).toContain("\r\n");
  });

  test("literal <!-- inside a fenced code block or inline code span does not eat subsequent live prose", () => {
    const markdown = [
      "## Evidence",
      "",
      "```html",
      "<!-- unclosed inside fence",
      "```",
      "Live after fence [fence-ok](a.md).",
      "Inline `<!--` keeps [inline-ok](b.md).",
      "Double `` `<!--` `` keeps [double-ok](c.md).",
    ].join("\n");

    const result = sectionsOf({ text: markdown });
    const evidence = result.get("evidence") ?? "";

    expect(evidence).toContain("Live after fence [fence-ok](a.md).");
    expect(evidence).toContain("Inline  keeps [inline-ok](b.md).");
    expect(evidence).toContain("Double  keeps [double-ok](c.md).");
  });
});

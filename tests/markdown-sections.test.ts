import { describe, expect, test } from "bun:test";
import { parseObsidianNoteLayout } from "../src/note-surface/obsidian-section-edit.ts";
import {
  bodyOf,
  rawSectionsOf,
  sectionBodies,
  sectionsOf,
  splitMarkdownSections,
} from "../src/shared/markdown-sections.ts";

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
    const chars = ["`", "~"] as const;
    const lengths = [3, 4, 5] as const;
    const indents = ["", " ", "  ", "   "] as const;
    const infos = ["", "markdown"] as const;
    const eols = ["\n", "\r\n"] as const;
    const failures: string[] = [];
    let checked = 0;

    for (const char of chars) {
      for (const length of lengths) {
        const fence = char.repeat(length);
        const shorter = length > 3 ? char.repeat(length - 1) : null;
        for (const indent of indents) {
          for (const info of infos) {
            for (const eol of eols) {
              const inside =
                shorter === null
                  ? ["## Fake", `${fence}js`, "## Still fake"]
                  : [shorter, "## Fake", `${fence}js`, "## Still fake"];
              const closedText = [
                "## Real",
                "",
                `${indent}${fence}${info}`,
                ...inside,
                `${indent}${fence}  `,
                "",
                "## After",
                "",
                "Done.",
              ].join(eol);
              const closed = headingsFromAllCallers(closedText);
              const expectedClosed = ["real", "after"];
              for (const [caller, keys] of Object.entries(closed)) {
                if (keys.join(",") !== expectedClosed.join(",")) {
                  failures.push(
                    `closed ${caller} ${char}x${String(length)} indent=${String(indent.length)} eol=${JSON.stringify(eol)}: got ${JSON.stringify(keys)}`,
                  );
                }
              }

              const unclosedText = [
                "## Real",
                "",
                `${indent}${fence}${info}`,
                ...inside,
              ].join(eol);
              const unclosed = headingsFromAllCallers(unclosedText);
              const expectedUnclosed = ["real"];
              for (const [caller, keys] of Object.entries(unclosed)) {
                if (keys.join(",") !== expectedUnclosed.join(",")) {
                  failures.push(
                    `unclosed ${caller} ${char}x${String(length)} indent=${String(indent.length)} eol=${JSON.stringify(eol)}: got ${JSON.stringify(keys)}`,
                  );
                }
              }
              checked += 2;
            }
          }
        }
      }
    }

    expect(checked).toBeGreaterThan(150);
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

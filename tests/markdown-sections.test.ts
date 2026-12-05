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
    const fenceSpecs = (["`", "~"] as const).flatMap((char) =>
      ([3, 4, 5] as const).flatMap((length) =>
        (["", " ", "  ", "   "] as const).flatMap((indent) =>
          (["", "markdown"] as const).flatMap((info) =>
            (["\n", "\r\n"] as const).map((eol) => ({
              char,
              length,
              indent,
              info,
              eol,
              fence: char.repeat(length),
              shorter: length > 3 ? char.repeat(length - 1) : null,
            })),
          ),
        ),
      ),
    );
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

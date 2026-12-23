import { describe, expect, test } from "bun:test";
import { familyWikiFixture, runCoreCli } from "./support/family-wiki.ts";

function expectRefusedTable(
  family: Record<string, unknown>,
  ...expectedSubstrings: readonly string[]
) {
  const wiki = familyWikiFixture({ table: { families: [family] } });
  const run = runCoreCli(["family", "list", "--wiki", wiki]);
  expect(run.exitCode, run.envelope.message).toBe(3);
  expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
  for (const expected of expectedSubstrings) {
    expect(run.envelope.message).toContain(expected);
  }
  expect(run.envelope.message).toContain("Repair:");
  return run;
}

describe("family table heading plainText and sourceLines flags", () => {
  test("accepts plainText and sourceLines booleans on a family and separately on each variant", () => {
    const table = {
      families: [
        {
          family: "study",
          folder: "wiki/studies/",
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
              name: "shed",
              headings: [
                { name: "Notes", plainText: true },
                { name: "Sources", sourceLines: true },
              ],
            },
            {
              name: "kettle",
              headings: [{ name: "Summary", plainText: true }],
            },
          ],
        },
      ],
    };
    const wiki = familyWikiFixture({ table });
    const run = runCoreCli(["family", "list", "--wiki", wiki]);

    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(run.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
  });

  test("refuses a non-boolean plainText value on a family heading", () => {
    expectRefusedTable(
      {
        family: "pet",
        folder: "wiki/pets/",
        headings: [{ name: "Context", optional: false, plainText: "yes" }],
      },
      "plainText",
      "boolean",
    );
  });

  test("refuses a non-boolean sourceLines value on a family heading", () => {
    expectRefusedTable(
      {
        family: "pet",
        folder: "wiki/pets/",
        headings: [{ name: "Evidence", optional: false, sourceLines: 1 }],
      },
      "sourceLines",
      "boolean",
    );
  });

  test("refuses a non-boolean plainText value on a variant heading", () => {
    expectRefusedTable(
      {
        family: "study",
        folder: "wiki/studies/",
        headings: [{ name: "Question", optional: false }],
        variants: [
          {
            name: "shed",
            headings: [{ name: "Notes", plainText: "yes" }],
          },
        ],
      },
      "plainText",
      "boolean",
    );
  });

  test("refuses a non-boolean sourceLines value on a variant heading", () => {
    expectRefusedTable(
      {
        family: "study",
        folder: "wiki/studies/",
        headings: [{ name: "Question", optional: false }],
        variants: [
          {
            name: "shed",
            headings: [{ name: "Sources", sourceLines: 1 }],
          },
        ],
      },
      "sourceLines",
      "boolean",
    );
  });

  test("refuses two plainText headings in one family", () => {
    expectRefusedTable(
      {
        family: "pet",
        folder: "wiki/pets/",
        headings: [
          { name: "Context", optional: false, plainText: true },
          { name: "Care", optional: true, plainText: true },
        ],
      },
      "plainText",
      "Care",
      "Context",
    );
  });

  test("refuses two sourceLines headings in one family", () => {
    expectRefusedTable(
      {
        family: "pet",
        folder: "wiki/pets/",
        headings: [
          { name: "Evidence", optional: false, sourceLines: true },
          { name: "Care", optional: true, sourceLines: true },
        ],
      },
      "sourceLines",
      "Care",
      "Evidence",
    );
  });

  test("refuses two plainText headings in one variant", () => {
    expectRefusedTable(
      {
        family: "study",
        folder: "wiki/studies/",
        headings: [{ name: "Question", optional: false }],
        variants: [
          {
            name: "shed",
            headings: [
              { name: "Notes", plainText: true },
              { name: "Details", plainText: true },
            ],
          },
        ],
      },
      "plainText",
      "Details",
      "Notes",
    );
  });

  test("refuses two sourceLines headings in one variant", () => {
    expectRefusedTable(
      {
        family: "study",
        folder: "wiki/studies/",
        headings: [{ name: "Question", optional: false }],
        variants: [
          {
            name: "shed",
            headings: [
              { name: "Sources", sourceLines: true },
              { name: "Links", sourceLines: true },
            ],
          },
        ],
      },
      "sourceLines",
      "Links",
      "Sources",
    );
  });

  test("accepts two headings that set plainText and sourceLines to false", () => {
    const table = {
      families: [
        {
          family: "study",
          folder: "wiki/studies/",
          headings: [
            {
              name: "Context",
              optional: false,
              plainText: false,
              sourceLines: false,
            },
            {
              name: "Evidence",
              optional: false,
              plainText: false,
              sourceLines: false,
            },
          ],
        },
      ],
    };
    const wiki = familyWikiFixture({ table });
    const run = runCoreCli(["family", "list", "--wiki", wiki]);

    expect(run.exitCode, run.envelope.message).toBe(0);
  });
});

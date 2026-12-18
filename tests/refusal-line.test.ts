import { describe, expect, test } from "bun:test";
import {
  hasRepair,
  refusalLine,
  repairLine,
  splitRepair,
} from "../src/shared/refusal-line.ts";

describe("refusalLine", () => {
  test("joins a problem and a repair with one space before Repair: and no docs link", () => {
    const actual = refusalLine({
      problem: "Note header is missing created.",
      repair: "add a created date and run family check again.",
    });
    expect(actual).toBe(
      "Note header is missing created. Repair: add a created date and run family check again.",
    );
  });

  test("collapses trailing whitespace on the problem to exactly one space before Repair:", () => {
    const actual = refusalLine({
      problem: "Batch file is unreadable.   ",
      repair: "pass --batch one regular UTF-8 JSON file.",
    });
    expect(actual).toBe(
      "Batch file is unreadable. Repair: pass --batch one regular UTF-8 JSON file.",
    );
  });

  test("leaves a multi-sentence repair unchanged", () => {
    const actual = refusalLine({
      problem: "Item store identity file is missing.",
      repair:
        "create store-id.json beside family-table.json, holding version 1 and storeId. Never overwrite an existing one: a kept ID means the same store.",
    });
    expect(actual).toBe(
      "Item store identity file is missing. Repair: create store-id.json beside family-table.json, holding version 1 and storeId. Never overwrite an existing one: a kept ID means the same store.",
    );
  });

  test("preserves problem and repair invariants across generated problem and repair pairs", () => {
    const problems = [
      { raw: "Header field is invalid.", expected: "Header field is invalid." },
      {
        raw: "Path leaves the wiki root",
        expected: "Path leaves the wiki root",
      },
      {
        raw: "Record is missing a seal.  ",
        expected: "Record is missing a seal.",
      },
      {
        raw: 'Section "Relationship" has no blocks:\t',
        expected: 'Section "Relationship" has no blocks:',
      },
      {
        raw: "Store epoch mismatch (expected 3, got 2).",
        expected: "Store epoch mismatch (expected 3, got 2).",
      },
    ];
    const repairs = [
      "run family check again.",
      "fix the field and retry",
      "restore the block from git. Then run chapter plan again.",
      "pass --wiki <path> pointing to the wiki root; do not pass a subfolder.",
      "inspect `git diff -- wiki/people/ada.md` and restore it.",
      "  keep leading spaces unchanged.",
    ];

    let count = 0;
    for (const problem of problems) {
      for (const repair of repairs) {
        const line = refusalLine({ problem: problem.raw, repair });
        expect(line.startsWith(problem.expected)).toBe(true);
        expect(line.endsWith(repair)).toBe(true);
        expect(
          line.slice(problem.expected.length, line.length - repair.length),
        ).toBe(" Repair: ");
        expect(line.includes("  Repair:")).toBe(false);
        expect(line.includes("https://")).toBe(false);
        expect(hasRepair(line)).toBe(true);
        expect(splitRepair(line)).toEqual({
          problem: problem.expected,
          repair: repair.trim(),
        });
        count += 1;
      }
    }
    expect(count).toBe(problems.length * repairs.length);
  });

  test("preserves boundary strings when problem already carries Repair: or repair starts with spaces", () => {
    expect(
      refusalLine({
        problem: "Outer. Repair: inner.",
        repair: "final step.",
      }),
    ).toBe("Outer. Repair: inner. Repair: final step.");
    expect(
      refusalLine({
        problem: "Problem.",
        repair: "  indented repair",
      }),
    ).toBe("Problem. Repair:   indented repair");
  });
});

describe("repairLine", () => {
  test("prefixes Repair: without altering a multi-sentence repair", () => {
    expect(
      repairLine(
        "fix every finding by position and kind. Then push the batch again.",
      ),
    ).toBe(
      "Repair: fix every finding by position and kind. Then push the batch again.",
    );
  });
});

describe("hasRepair", () => {
  test("detects whether a message already carries Repair:", () => {
    expect(hasRepair("File is missing. Repair: create the file.")).toBe(true);
    expect(hasRepair("Repair: run with --json.")).toBe(true);
    expect(hasRepair("File is missing.")).toBe(false);
    expect(hasRepair("No repair action here.")).toBe(false);
  });
});

describe("splitRepair", () => {
  test("splits on the last Repair: and returns null when absent", () => {
    expect(splitRepair("No repair suffix here.")).toBeNull();
    expect(
      splitRepair("Problem one. Repair: first step. Second sentence."),
    ).toEqual({
      problem: "Problem one.",
      repair: "first step. Second sentence.",
    });
    expect(splitRepair("Repair: standalone step.")).toEqual({
      problem: "",
      repair: "standalone step.",
    });
    expect(splitRepair("Outer. Repair: inner. Repair: final step.")).toEqual({
      problem: "Outer. Repair: inner.",
      repair: "final step.",
    });
  });
});

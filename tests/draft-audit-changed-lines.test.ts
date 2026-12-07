import { describe, expect, test } from "bun:test";
import { parseDraftSection } from "../src/relationship/draft-audit/parse/rules.ts";
import { changedLinesForOtherBlocks } from "../src/relationship/draft-audit/section/changed-lines/rules.ts";
import { buildDraftSection } from "./support/draft-audit.ts";

function parseOtherBlock(bodyLines: readonly string[]) {
  const plain = ["### The story so far", "", ...bodyLines].join("\n");
  const parsed = parseDraftSection(
    buildDraftSection([plain], { summary: null }),
    "Relationship",
    () => ({ kind: "none" }),
  );
  expect(parsed.kind).toBe("ok");
  if (parsed.kind !== "ok") {
    throw new Error("Expected other block draft to parse.");
  }
  return { plain, blocks: parsed.blocks };
}

describe("spec I check 7: not due", () => {
  test("changedLines trims matching prefix and suffix so one edit in a 2,000-line block returns only that removal and addition", () => {
    const prefixLines = Array.from(
      { length: 1_000 },
      (_, index) => `- Shared prefix line ${index + 1}`,
    );
    const suffixLines = Array.from(
      { length: 1_000 },
      (_, index) => `- Shared suffix line ${index + 1}`,
    );
    const noteBodyLines = [
      ...prefixLines,
      "- Note middle line",
      ...suffixLines,
    ];
    const draftBodyLines = [
      ...prefixLines,
      "- Draft middle line",
      ...suffixLines,
    ];
    const notePlain = ["### The story so far", "", ...noteBodyLines].join("\n");
    const draft = parseOtherBlock(draftBodyLines);

    const changes = changedLinesForOtherBlocks(
      new Map([["The story so far", notePlain]]),
      draft.blocks,
    );
    expect(changes).toEqual([
      { kind: "removed", text: "- Note middle line" },
      { kind: "added", line: 1_005, text: "- Draft middle line" },
    ]);
  });

  test("changedLines bounds LCS memory at maxLcsCells and falls back to linear removal and addition with exact draft lines", () => {
    const sharedMiddleLine = "- Shared middle line";

    const atBudgetCount = 500;
    const atBudgetMiddle = 250;
    const atBudgetNoteLines = Array.from({ length: atBudgetCount }, (_, i) =>
      i === atBudgetMiddle ? sharedMiddleLine : `- Note budget line ${i + 1}`,
    );
    const atBudgetDraftLines = Array.from({ length: atBudgetCount }, (_, i) =>
      i === atBudgetMiddle ? sharedMiddleLine : `- Draft budget line ${i + 1}`,
    );
    const atBudgetDraft = parseOtherBlock(atBudgetDraftLines);
    const atBudgetChanges = changedLinesForOtherBlocks(
      new Map([
        [
          "The story so far",
          ["### The story so far", "", ...atBudgetNoteLines].join("\n"),
        ],
      ]),
      atBudgetDraft.blocks,
    );
    expect(atBudgetChanges).toHaveLength((atBudgetCount - 1) * 2);
    expect(
      atBudgetChanges.some((entry) => entry.text === sharedMiddleLine),
    ).toBe(false);

    const overBudgetCount = 501;
    const overBudgetMiddle = 250;
    const overBudgetNoteLines = Array.from(
      { length: overBudgetCount },
      (_, i) =>
        i === overBudgetMiddle ? sharedMiddleLine : `- Note over line ${i + 1}`,
    );
    const overBudgetDraftLines = Array.from(
      { length: overBudgetCount },
      (_, i) =>
        i === overBudgetMiddle
          ? sharedMiddleLine
          : `- Draft over line ${i + 1}`,
    );
    const overBudgetDraft = parseOtherBlock(overBudgetDraftLines);
    const overBudgetChanges = changedLinesForOtherBlocks(
      new Map([
        [
          "The story so far",
          ["### The story so far", "", ...overBudgetNoteLines].join("\n"),
        ],
      ]),
      overBudgetDraft.blocks,
    );
    expect(overBudgetChanges).toEqual([
      ...overBudgetNoteLines.map((text) => ({
        kind: "removed" as const,
        text,
      })),
      ...overBudgetDraftLines.map((text, index) => ({
        kind: "added" as const,
        line: 5 + index,
        text,
      })),
    ]);

    const largeDifferentCount = 650;
    const largeNoteLines = Array.from(
      { length: largeDifferentCount },
      (_, i) => `- Note unique line ${i + 1}`,
    );
    const largeDraftLines = Array.from(
      { length: largeDifferentCount },
      (_, i) => `- Draft unique line ${i + 1}`,
    );
    const largeDraft = parseOtherBlock(largeDraftLines);
    const largeChanges = changedLinesForOtherBlocks(
      new Map([
        [
          "The story so far",
          ["### The story so far", "", ...largeNoteLines].join("\n"),
        ],
      ]),
      largeDraft.blocks,
    );
    expect(largeChanges).toEqual([
      ...largeNoteLines.map((text) => ({
        kind: "removed" as const,
        text,
      })),
      ...largeDraftLines.map((text, index) => ({
        kind: "added" as const,
        line: 5 + index,
        text,
      })),
    ]);
  });
});

import { expect } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseWeeklyLogFiles } from "../../src/relationship/weekly-log/parse/rules.ts";
import {
  parseWeeklyLogRelativePath,
  weeklyLogHeader,
} from "../../src/relationship/weekly-log/rules.ts";
import { parseWeeklyLogFileKey } from "../../src/shared/local-day/rules.ts";
import { recordedChapter } from "./chapter-plan.ts";
import { expectNoLeak } from "./output-checks.ts";
import {
  collectFilesRecursively,
  makePatternLogLine,
} from "./pattern-detector.ts";

export function twoApprovedChapters2025() {
  return [
    recordedChapter({
      key: "2025-01 Q1 Jan to Mar",
      heading: "2025-01 Q1 Jan to Mar · Winter check-ins",
      summaryLine:
        "1 Jan to 31 Mar 2025 · 12 texts · no gaps · approved by Owner",
      window: "2025-01-01 to 2025-03-31 Australia/Sydney",
      approved: "2025-04-01 by Owner",
      appearance: "approved",
    }),
    recordedChapter({
      key: "2025-07 Q3 Jul to Sep",
      heading: "2025-07 Q3 Jul to Sep · Summer talks",
      summaryLine:
        "1 Jul to 30 Sep 2025 · 12 texts · no gaps · approved by Owner",
      window: "2025-07-01 to 2025-09-30 Australia/Sydney",
      approved: "2025-10-01 by Owner",
      appearance: "approved",
    }),
  ] as const;
}

export function parseSharedKindLogRows(lines: readonly string[]) {
  const fileKey = parseWeeklyLogFileKey("2025");
  const path = parseWeeklyLogRelativePath("weekly-log/2025.tsv");
  if (fileKey === null || path === null) {
    throw new Error("Invalid weekly log file key or path.");
  }
  const parsed = parseWeeklyLogFiles([
    {
      path,
      fileKey,
      text: `${[weeklyLogHeader, ...lines].join("\n")}\n`,
    },
  ]);
  expect(parsed.findings).toEqual([]);
  return parsed.rows;
}

export const makeSharedKindLogLine = makePatternLogLine;

export function writePersonNoteWithChapters(input: {
  readonly wiki: string;
  readonly fileName: string;
  readonly title: string;
  readonly recordId: string;
  readonly archetypes: readonly string[];
}): void {
  const lines = [
    "---",
    "family: person",
    `title: ${input.title}`,
    `record_id: ${input.recordId}`,
    `archetypes: [${input.archetypes.join(", ")}]`,
    "summary: Fictional peer record for shared-kinds testing.",
    "created: 2025-01-01",
    "tags: [wiki, person]",
    "---",
    "",
    "## Relationship",
    "",
    "### 2025-01 Q1 Jan to Mar · First quarter",
    "",
    "1 Jan to 31 Mar 2025 · 2 texts · no gaps · approved by Owner",
    "",
    "- Observed: Checked in early in the year.",
    "",
    "### 2025-07 Q3 Jul to Sep · Third quarter",
    "",
    "1 Jul to 30 Sep 2025 · 2 texts · no gaps · approved by Owner",
    "",
    "- Observed: Spoke mid-year.",
    "",
  ];
  writeFileSync(
    join(input.wiki, "wiki/people", input.fileName),
    lines.join("\n"),
    "utf8",
  );
}

const logRowIdPattern = /^L[1-9]\d*$/;

function logRowIdToken(rowId: string): RegExp {
  if (!logRowIdPattern.test(rowId)) {
    throw new Error(
      `Row ID sentinel "${rowId}" is not a weekly-log row ID (L1, L2, ...). Repair: pass row IDs only in rowIdSentinels and every other private value in sentinels.`,
    );
  }
  return new RegExp(`(?<![A-Za-z0-9])${rowId}(?![A-Za-z0-9])`);
}

function expectNoRowIdToken(
  text: string,
  rowIdSentinels: readonly string[],
  context: string,
): void {
  for (const rowId of rowIdSentinels) {
    expect(
      logRowIdToken(rowId).test(text),
      `Row ID sentinel "${rowId}" leaked as a whole token into ${context}`,
    ).toBe(false);
  }
}

export function assertZeroLeakAcrossOutputsAndState(input: {
  readonly sentinels: readonly string[];
  readonly rowIdSentinels: readonly string[];
  readonly jsonStdout: string;
  readonly jsonStderr: string;
  readonly plainStdout: string;
  readonly plainStderr: string;
  readonly inProcessJson: string;
  readonly stateHome: string;
}): void {
  expectNoLeak(input.inProcessJson, input.sentinels, {
    context: "in-process JSON",
  });
  expectNoLeak(input.jsonStdout, input.sentinels, { context: "CLI JSON" });
  expectNoLeak(input.jsonStderr, input.sentinels, {
    context: "CLI JSON stderr",
  });
  expectNoLeak(input.plainStdout, input.sentinels, { context: "CLI plain" });
  expectNoLeak(input.plainStderr, input.sentinels, {
    context: "CLI plain stderr",
  });
  const outputs = [
    ["in-process JSON", input.inProcessJson],
    ["CLI JSON", input.jsonStdout],
    ["CLI JSON stderr", input.jsonStderr],
    ["CLI plain", input.plainStdout],
    ["CLI plain stderr", input.plainStderr],
  ] as const;
  for (const [context, text] of outputs) {
    expectNoRowIdToken(text, input.rowIdSentinels, context);
  }
  const stateFiles = collectFilesRecursively(input.stateHome);
  expect(stateFiles.length).toBeGreaterThan(0);
  for (const stateFile of stateFiles) {
    expectNoRowIdToken(
      readFileSync(stateFile, "latin1"),
      input.rowIdSentinels,
      stateFile,
    );
    const bytes = readFileSync(stateFile);
    for (const sentinel of input.sentinels) {
      expect(
        bytes.includes(Buffer.from(sentinel, "utf8")),
        `Sentinel "${sentinel}" leaked into ${stateFile}`,
      ).toBe(false);
    }
  }
}

import { describe, expect, test } from "bun:test";
import { readRhythmStatus } from "../src/relationship/rhythm-status/read.ts";
import { readLists, statusInput } from "./support/rhythm-status-input.ts";

const unreadableRecord =
  "wiki/people/bea-quill.md cannot be read (not-utf8). Repair: remove or replace the named entry, then run the command again.";
const brokenTable = "family-table.json: Invalid JSON: Expected '}'";

function problemsOf(read: Awaited<ReturnType<typeof readRhythmStatus>>) {
  if (read.kind !== "read") throw new Error(`Expected a read: ${read.message}`);
  return read.data.problems.map((problem) => ({
    kind: problem.kind,
    detail: problem.detail,
  }));
}

describe("record refusals beside a family check refusal", () => {
  test("a record the surface refuses stays listed when family check refuses for another cause", async () => {
    const read = await readRhythmStatus(
      statusInput({
        readRecords: () =>
          Promise.resolve({ ...readLists, recordFaults: [unreadableRecord] }),
        readFamilyFindings: () =>
          Promise.resolve({
            kind: "refused",
            message: `${brokenTable} Repair: Fix the JSON in family-table.json, then run family check again.`,
          }),
      }),
    );
    expect(problemsOf(read)).toEqual([
      {
        kind: "refused",
        detail: `${brokenTable} Repair: Fix the JSON in family-table.json, then run family check again.`,
      },
      { kind: "record-refused", detail: unreadableRecord },
    ]);
  });

  test("a record refusal with the family refusal's own cause is listed once", async () => {
    const read = await readRhythmStatus(
      statusInput({
        readRecords: () =>
          Promise.resolve({ ...readLists, recordFaults: [unreadableRecord] }),
        readFamilyFindings: () =>
          Promise.resolve({ kind: "refused", message: unreadableRecord }),
      }),
    );
    expect(problemsOf(read)).toEqual([
      { kind: "refused", detail: unreadableRecord },
    ]);
  });

  test("a records refusal with the family refusal's cause but its own repair is listed once", async () => {
    const read = await readRhythmStatus(
      statusInput({
        readRecords: () =>
          Promise.resolve({
            kind: "refused",
            message: `${brokenTable} Repair: Fix family-table.json and run again.`,
          }),
        readFamilyFindings: () =>
          Promise.resolve({
            kind: "refused",
            message: `${brokenTable} Repair: Fix the JSON in family-table.json, then run family check again.`,
          }),
      }),
    );
    expect(problemsOf(read)).toEqual([
      {
        kind: "refused",
        detail: `${brokenTable} Repair: Fix the JSON in family-table.json, then run family check again.`,
      },
    ]);
  });
});

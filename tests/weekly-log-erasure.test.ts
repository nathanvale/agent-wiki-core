import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  parseErasureRequestId,
  remainingErasureSteps,
} from "../src/ingestion/erasure/rules.ts";
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import { runItemStoreErasure } from "../src/shared/item-store/erasure.ts";
import {
  eraseArguments,
  expectZeroRecordLeak,
  firstErasureRequestId,
  pushCombinedBatch,
  resumeEraseArguments,
  runCombinedInProcess,
  secondErasureRequestId,
} from "./support/ingestion-erasure.ts";
import {
  combinedFixtureEnv,
  expectNoLeak,
} from "./support/ingestion-erasure-settle.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  personNote,
  runFixtureProcess,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";

function writeLogFile(wiki: string, content: string): string {
  const dir = join(wiki, "weekly-log");
  mkdirSync(dir, { recursive: true });
  const filePath = join(dir, "2026.tsv");
  writeFileSync(filePath, content, "utf8");
  return filePath;
}

function stopErasureAfterRemove(
  stateHome: string,
  requestIdText: string,
  record: string,
): void {
  const requestId = parseErasureRequestId(requestIdText);
  if (requestId === null) throw new Error("Invalid test requestId");
  try {
    runItemStoreErasure({
      selection: storeSelectionIn(stateHome, firstStoreId),
      operationId: "op-stop-after-remove",
      mode: { kind: "erase", requestId, record, peopleListRows: [] },
      onStep: (mark) => {
        if (mark === "after-remove") {
          throw new Error("stop-after-remove");
        }
      },
    });
  } catch (error) {
    if (error instanceof Error && error.message === "stop-after-remove") {
      return;
    }
    throw error;
  }
}

async function seedRecordForErasure(recordId: string) {
  const stateHome = newStateHome();
  const wiki = ingestionWiki({
    storeId: firstStoreId,
    notes: {
      "wiki/people/ada-erased.md": [
        personNote(recordId, "Ada Erased"),
        "",
        "## Relationship",
        "",
        "### 2026-01 · Warm start",
        "",
        "1 chat · 2026-01-01 to 2026-01-31 · warm",
        "",
        "- [warm] First claim line.",
        "",
      ].join("\n"),
      "wiki/people/ben-kept.md": personNote("person_ben_kept", "Ben Kept"),
    },
  });
  const pushed = await pushCombinedBatch(stateHome, wiki, {
    version: 1,
    source: "chat",
    window: {
      from: "2026-04-01T00:00:00Z",
      through: "2026-04-15T00:00:00Z",
    },
    records: [recordId],
    items: [
      {
        id: "erased-chat-1",
        kind: "interaction",
        record: recordId,
        channel: "direct",
        locator: "chat:erased-1",
        occurred: "2026-04-02T10:00:00Z",
      },
    ],
  });
  expect(pushed.kind === "envelope" && pushed.exitCode === 0).toBe(true);
  return { stateHome, wiki };
}

describe("spec J AC 8: erasure logRows count, zero record-ID leak, and log resilience", () => {
  test("erasure reports exact logRows in JSON and plain output, leaves log bytes identical, leaks no record ID, and weekly-log plan lists danglingRows", async () => {
    const targetRecord = "person_ada_erased";
    const { stateHome, wiki } = await seedRecordForErasure(targetRecord);
    const logPath = writeLogFile(
      wiki,
      `${[
        weeklyLogHeader,
        `L1\t2026-04-02\t2026-W14\t${targetRecord}\tinteraction\tChecked in after the ferry.\t-\tchat:erased-1\t-\t-\tnormal\t-`,
        "L2\t2026-04-03\t2026-W14\tperson_ben_kept\tinteraction\tMet Ben for lunch.\t-\tchat:ben-1\t-\t-\tnormal\t-",
        `L3\t2026-04-04\t2026-W14\t${targetRecord}\tplan\tPlanned a June visit.\t2026-06-10\tchat:erased-1\t-\t-\tnormal\t-`,
      ].join("\n")}\n`,
    );
    const bytesBefore = readFileSync(logPath);

    const erased = await runCombinedInProcess(
      stateHome,
      eraseArguments(wiki, {
        version: 1,
        requestId: firstErasureRequestId,
        record: targetRecord,
      }),
    );
    expect(erased.kind).toBe("envelope");
    if (erased.kind !== "envelope") return;
    expect(erased.exitCode).toBe(0);
    expectZeroRecordLeak(erased.envelope, targetRecord);
    expectNoLeak({
      texts: [JSON.stringify(erased.envelope)],
      stateHome,
      recordId: targetRecord,
    });

    const data = readObject(
      erased.envelope.result.data,
      "erasure data",
      (r) => r,
    );
    expect(data["logRows"]).toBe(2);
    expect(data["noteCounts"]).toEqual({ chapters: 1, claims: 1 });
    expect(data["remainingOwnerSteps"]).toEqual(remainingErasureSteps);
    expect(readFileSync(logPath).equals(bytesBefore)).toBe(true);

    const planAfter = await runCombinedInProcess(stateHome, [
      "weekly-log",
      "plan",
      "--wiki",
      wiki,
      "--record",
      targetRecord,
    ]);
    expect(planAfter.kind === "envelope" && planAfter.exitCode === 0).toBe(
      true,
    );
    if (planAfter.kind === "envelope") {
      const planData = readObject(
        planAfter.envelope.result.data,
        "weekly-log plan data",
        (r) => r,
      );
      expect(planData["danglingRows"]).toEqual({
        count: 2,
        ids: ["L1", "L3"],
      });
    }
  });

  test("plain erasure output prints Weekly log left untouched without echoing the erased record ID", async () => {
    const targetRecord = "person_ada_plain";
    const { stateHome, wiki } = await seedRecordForErasure(targetRecord);
    const logPath = writeLogFile(
      wiki,
      `${[
        weeklyLogHeader,
        `L1\t2026-04-02\t2026-W14\t${targetRecord}\tinteraction\tChecked in after the ferry.\t-\tchat:erased-1\t-\t-\tnormal\t-`,
      ].join("\n")}\n`,
    );
    const bytesBefore = readFileSync(logPath);

    const plainRun = runFixtureProcess(
      stateHome,
      eraseArguments(wiki, {
        version: 1,
        requestId: firstErasureRequestId,
        record: targetRecord,
      }),
      { extraEnv: combinedFixtureEnv },
    );
    expect(plainRun.exitCode, plainRun.stderr).toBe(0);
    expect(plainRun.stdout).toContain("Weekly log left untouched: 1 log row.");
    expect(plainRun.stdout).not.toContain(targetRecord);
    expect(plainRun.stderr).not.toContain(targetRecord);
    expect(readFileSync(logPath).equals(bytesBefore)).toBe(true);
  });

  test("resume-erase after phase 2 omits logRows and echoes no record ID", async () => {
    const targetRecord = "person_ada_resume";
    const { stateHome, wiki } = await seedRecordForErasure(targetRecord);
    writeLogFile(
      wiki,
      `${[
        weeklyLogHeader,
        `L1\t2026-04-02\t2026-W14\t${targetRecord}\tinteraction\tChecked in after the ferry.\t-\tchat:erased-1\t-\t-\tnormal\t-`,
      ].join("\n")}\n`,
    );

    stopErasureAfterRemove(stateHome, firstErasureRequestId, targetRecord);

    const resumed = await runCombinedInProcess(
      stateHome,
      resumeEraseArguments(wiki, firstErasureRequestId),
    );
    expect(resumed.kind).toBe("envelope");
    if (resumed.kind !== "envelope") return;
    expect(resumed.exitCode).toBe(0);
    expectZeroRecordLeak(resumed.envelope, targetRecord);
    const data = readObject(
      resumed.envelope.result.data,
      "resumed erasure data",
      (r) => r,
    );
    expect(data["logRows"]).toBeUndefined();
  });

  test("erasure succeeds when weekly-log is missing, unreadable, or invalid", async () => {
    const missingRecord = "person_ada_missing_log";
    const missingSeed = await seedRecordForErasure(missingRecord);
    const missingRun = await runCombinedInProcess(
      missingSeed.stateHome,
      eraseArguments(missingSeed.wiki, {
        version: 1,
        requestId: firstErasureRequestId,
        record: missingRecord,
      }),
    );
    expect(missingRun.kind === "envelope" && missingRun.exitCode === 0).toBe(
      true,
    );
    if (missingRun.kind === "envelope") {
      const data = readObject(
        missingRun.envelope.result.data,
        "data",
        (r) => r,
      );
      expect(data["logRows"]).toBeUndefined();
    }

    const unreadableRecord = "person_ada_unreadable_log";
    const unreadableSeed = await seedRecordForErasure(unreadableRecord);
    const badDir = join(unreadableSeed.wiki, "weekly-log");
    mkdirSync(badDir, { recursive: true });
    writeFileSync(join(badDir, "2026.tsv"), Buffer.from([0xff, 0xfe, 0x0a]));
    const unreadableRun = await runCombinedInProcess(
      unreadableSeed.stateHome,
      eraseArguments(unreadableSeed.wiki, {
        version: 1,
        requestId: firstErasureRequestId,
        record: unreadableRecord,
      }),
    );
    expect(
      unreadableRun.kind === "envelope" && unreadableRun.exitCode === 0,
    ).toBe(true);
    if (unreadableRun.kind === "envelope") {
      const data = readObject(
        unreadableRun.envelope.result.data,
        "data",
        (r) => r,
      );
      expect(data["logRows"]).toBeUndefined();
    }

    const invalidRecord = "person_ada_invalid_log";
    const invalidSeed = await seedRecordForErasure(invalidRecord);
    writeLogFile(
      invalidSeed.wiki,
      `${[
        weeklyLogHeader,
        `L1\t2026-04-02\t2026-W14\t${invalidRecord}\tinteraction\tChecked in after the ferry.\t-\tchat:erased-1\t-\t-\tnormal\t-`,
        `L1\t2026-04-03\t2026-W14\t${invalidRecord}\tinteraction\tDuplicate row ID.\t-\tchat:erased-1\t-\t-\tnormal\t-`,
      ].join("\n")}\n`,
    );
    const invalidRun = await runCombinedInProcess(
      invalidSeed.stateHome,
      eraseArguments(invalidSeed.wiki, {
        version: 1,
        requestId: secondErasureRequestId,
        record: invalidRecord,
      }),
    );
    expect(invalidRun.kind === "envelope" && invalidRun.exitCode === 0).toBe(
      true,
    );
    if (invalidRun.kind === "envelope") {
      expectZeroRecordLeak(invalidRun.envelope, invalidRecord);
      const data = readObject(
        invalidRun.envelope.result.data,
        "data",
        (r) => r,
      );
      expect(data["logRows"]).toBe(1);
    }
  });

  test("erasure counts both core and named-archetype weekly-log rows accurately", async () => {
    const targetRecord = "person_ada_archetype";
    const { stateHome, wiki } = await seedRecordForErasure(targetRecord);
    writeFileSync(
      join(wiki, "archetypes.json"),
      JSON.stringify({
        formatVersion: 1,
        archetypes: {
          neighbour: {
            version: 1,
            about: "Fictional neighbour archetype.",
            privacyLevel: "normal",
            sections: [],
            kinds: [
              { name: "favour", means: "A small favour given or received." },
            ],
            questions: [],
          },
        },
      }),
      "utf8",
    );
    const sealRows = (rows: readonly string[]): readonly string[] => {
      let prev = "";
      return rows.map((row) => {
        const hex = createHash("sha256")
          .update(`${prev}\n${row}`, "utf8")
          .digest("hex");
        prev = hex;
        return `${row}\tv1:sha256:${hex}`;
      });
    };
    writeLogFile(
      wiki,
      `${[
        weeklyLogHeader,
        ...sealRows([
          `L1\t2026-04-02\t2026-W14\t${targetRecord}\tinteraction\tChecked in after the ferry.\t-\tchat:erased-1\t-\t-\tnormal`,
          `L2\t2026-04-03\t2026-W14\t${targetRecord}\tfavour\tLent a garden ladder.\t-\tchat:erased-1\t-\tneighbour\tnormal`,
          "L3\t2026-04-04\t2026-W14\tperson_ben_kept\tfavour\tBorrowed pruning shears.\t-\tchat:ben-1\t-\tneighbour\tnormal",
        ]),
      ].join("\n")}\n`,
    );

    const erased = await runCombinedInProcess(
      stateHome,
      eraseArguments(wiki, {
        version: 1,
        requestId: firstErasureRequestId,
        record: targetRecord,
      }),
    );
    expect(erased.kind).toBe("envelope");
    if (erased.kind !== "envelope") return;
    expect(erased.exitCode).toBe(0);
    expectZeroRecordLeak(erased.envelope, targetRecord);
    const data = readObject(
      erased.envelope.result.data,
      "erasure data",
      (r) => r,
    );
    expect(data["logRows"]).toBe(2);
  });
});

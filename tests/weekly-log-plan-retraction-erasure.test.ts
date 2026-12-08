import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseErasureRequestId } from "../src/ingestion/erasure/rules.ts";
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import { runItemStoreErasure } from "../src/shared/item-store/erasure.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { pushBatchInProcess, recordedChapter } from "./support/chapter-plan.ts";
import {
  epochFloorPathIn,
  firstErasureRequestId,
} from "./support/ingestion-erasure.ts";
import { firstStoreId, storeSelectionIn } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import { testFolder } from "./support/test-folder.ts";

const fixedClock = "2026-05-15T12:00:00Z";

function mountedCli(stateHome: string) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date(fixedClock),
    },
  });
}

function writeLogFile(wiki: string, yearFile: string, content: string): string {
  const dir = join(wiki, "weekly-log");
  mkdirSync(dir, { recursive: true });
  const filePath = join(dir, yearFile);
  writeFileSync(filePath, content, "utf8");
  return filePath;
}

function stopErasureAfterPrepare(
  stateHome: string,
  requestIdText: string,
  record: string,
): void {
  const requestId = parseErasureRequestId(requestIdText);
  if (requestId === null) throw new Error("Invalid test requestId");
  try {
    runItemStoreErasure({
      selection: storeSelectionIn(stateHome, firstStoreId),
      operationId: "op-stop-after-prepare",
      mode: { kind: "erase", requestId, record, peopleListRows: [] },
      onStep: (mark) => {
        if (mark === "after-prepare-commit") {
          throw new Error("stop-after-prepare");
        }
      },
    });
  } catch (error) {
    if (error instanceof Error && error.message === "stop-after-prepare") {
      return;
    }
    throw error;
  }
}

describe("spec J ticket 2: retraction danglingRows, Spec G refusals, and read-only immutability", () => {
  test("retracting a cited item lists that row in danglingRows while chapter-ref-only rows are never dangling and family check stays clean", async () => {
    const seeded = await writeRecordedBlocks([
      recordedChapter({
        key: "2026-04 April",
        heading: "2026-04 April · Spring notes",
        summaryLine:
          "1 Apr to 30 Apr 2026 · 1 text · no gaps · approved by Ada",
        window: "2026-04-01 to 2026-04-30 Europe/Lisbon",
        approved: "2026-05-01 by Ada",
        appearance: "approved",
      }),
    ]);
    const cli = mountedCli(seeded.stateHome);
    await pushBatchInProcess(cli, seeded.wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-05-01T00:00:00Z",
        through: "2026-05-10T12:00:00Z",
      },
      records: ["person_ada"],
      items: [
        {
          id: "retract-me",
          kind: "interaction",
          record: "person_ada",
          locator: "chat:retract-me",
          occurred: "2026-05-05T10:00:00Z",
          channel: "direct",
        },
      ],
    });
    writeLogFile(
      seeded.wiki,
      "2026.tsv",
      `${[
        weeklyLogHeader,
        "L1\t2026-05-05\t2026-W19\tperson_ada\tinteraction\tCited message.\t-\tchat:retract-me\t-\t-\tnormal\t-",
        "L2\t2026-05-06\t2026-W19\tperson_ada\tplan\tChapter ref only.\t-\tchapter 2026-04\t-\t-\tnormal\t-",
      ].join("\n")}\n`,
    );

    await pushBatchInProcess(cli, seeded.wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-05-10T12:00:00Z",
        through: "2026-05-15T12:00:00Z",
      },
      records: ["person_ada"],
      items: [],
      retractions: [{ id: "retract-me", record: "person_ada" }],
    });

    const plan = await cli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      seeded.wiki,
      "--record",
      "person_ada",
    ]);
    expect(plan.kind).toBe("envelope");
    if (plan.kind !== "envelope") return;
    expect(plan.exitCode, plan.envelope.message).toBe(0);
    const data = readObject(plan.envelope.result.data, "data", (r) => r);
    expect(data["danglingRows"]).toEqual({ count: 1, ids: ["L1"] });

    const check = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      seeded.wiki,
    ]);
    expect(check.kind).toBe("envelope");
    if (check.kind !== "envelope") return;
    expect(check.exitCode, check.envelope.message).toBe(0);
    const weeklyLogFindings = readFamilyCheckFindings(
      check.envelope.result.data,
    ).filter((finding) => finding.check === "weekly-log");
    expect(weeklyLogFindings).toEqual([]);
  });

  test("pending erasure fires ahead of corrupt weekly-log refusal and below-floor store fires DOMAIN_INGESTION_STORE_BELOW_FLOOR", async () => {
    const pendingSeeded = await writeRecordedBlocks([]);
    const pendingCli = mountedCli(pendingSeeded.stateHome);
    await pushBatchInProcess(pendingCli, pendingSeeded.wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-05-01T00:00:00Z",
        through: "2026-05-10T12:00:00Z",
      },
      records: ["person_ada"],
      items: [
        {
          id: "seed-1",
          kind: "interaction",
          record: "person_ada",
          locator: "chat:seed-1",
          occurred: "2026-05-05T10:00:00Z",
          channel: "direct",
        },
      ],
    });
    writeLogFile(pendingSeeded.wiki, "2026.tsv", "corrupt-header\n");
    stopErasureAfterPrepare(
      pendingSeeded.stateHome,
      firstErasureRequestId,
      "person_ada",
    );

    const pendingOutcome = await pendingCli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      pendingSeeded.wiki,
      "--record",
      "person_ada",
    ]);
    expect(pendingOutcome.kind).toBe("envelope");
    if (pendingOutcome.kind !== "envelope") return;
    expect(pendingOutcome.exitCode).toBe(3);
    expect(pendingOutcome.envelope.result.causeCode).toBe(
      "DOMAIN_INGESTION_ERASURE_PENDING",
    );

    const floorSeeded = await writeRecordedBlocks([]);
    const floorCli = mountedCli(floorSeeded.stateHome);
    await pushBatchInProcess(floorCli, floorSeeded.wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-05-01T00:00:00Z",
        through: "2026-05-10T12:00:00Z",
      },
      records: ["person_ada"],
      items: [],
    });
    writeFileSync(
      epochFloorPathIn(floorSeeded.stateHome, firstStoreId),
      "99\n",
      "utf8",
    );

    const floorOutcome = await floorCli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      floorSeeded.wiki,
      "--record",
      "person_ada",
    ]);
    expect(floorOutcome.kind).toBe("envelope");
    if (floorOutcome.kind !== "envelope") return;
    expect(floorOutcome.exitCode).toBe(3);
    expect(floorOutcome.envelope.result.causeCode).toBe(
      "DOMAIN_INGESTION_STORE_BELOW_FLOOR",
    );
  });

  test("weekly-log plan creates no store file when absent and leaves clean store and weekly-log bytes unchanged with and without --draft", async () => {
    const emptySeeded = await writeRecordedBlocks([]);
    const emptyCli = mountedCli(emptySeeded.stateHome);
    const storePathAbsent = storeSelectionIn(
      emptySeeded.stateHome,
      firstStoreId,
    ).path;
    expect(existsSync(storePathAbsent)).toBe(false);

    const draftDir = testFolder("weekly-log-readonly-");
    const draftPath = join(draftDir, "draft.tsv");
    writeFileSync(
      draftPath,
      "L1\t2026-05-15\t2026-W20\tperson_ada\tinteraction\tWalk.\t-\tchat:missing\t-\t-\tnormal\t-\n",
      "utf8",
    );

    const planAbsent = await emptyCli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      emptySeeded.wiki,
      "--record",
      "person_ada",
    ]);
    expect(planAbsent.kind === "envelope" && planAbsent.exitCode === 0).toBe(
      true,
    );
    const draftAbsent = await emptyCli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      emptySeeded.wiki,
      "--record",
      "person_ada",
      "--draft",
      draftPath,
    ]);
    expect(draftAbsent.kind === "envelope" && draftAbsent.exitCode === 0).toBe(
      true,
    );
    expect(existsSync(storePathAbsent)).toBe(false);

    const populated = await writeRecordedBlocks([]);
    const popCli = mountedCli(populated.stateHome);
    await pushBatchInProcess(popCli, populated.wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-05-01T00:00:00Z",
        through: "2026-05-15T12:00:00Z",
      },
      records: ["person_ada"],
      items: [
        {
          id: "keep-1",
          kind: "interaction",
          record: "person_ada",
          locator: "chat:keep-1",
          occurred: "2026-05-10T10:00:00Z",
          channel: "direct",
        },
      ],
    });
    const logPath = writeLogFile(
      populated.wiki,
      "2026.tsv",
      `${[
        weeklyLogHeader,
        "L1\t2026-05-10\t2026-W19\tperson_ada\tinteraction\tCoffee.\t-\tchat:keep-1\t-\t-\tnormal\t-",
      ].join("\n")}\n`,
    );
    const storePath = storeSelectionIn(populated.stateHome, firstStoreId).path;
    const storeBytesBefore = readFileSync(storePath);
    const logBytesBefore = readFileSync(logPath);

    const validDraftPath = join(draftDir, "valid-draft.tsv");
    writeFileSync(
      validDraftPath,
      "L2\t2026-05-15\t2026-W20\tperson_ada\tinteraction\tSecond coffee.\t-\tchat:keep-1\t-\t-\tnormal\t-\n",
      "utf8",
    );

    const popPlan = await popCli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      populated.wiki,
      "--record",
      "person_ada",
    ]);
    expect(popPlan.kind === "envelope" && popPlan.exitCode === 0).toBe(true);
    const popDraft = await popCli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      populated.wiki,
      "--record",
      "person_ada",
      "--draft",
      validDraftPath,
    ]);
    expect(popDraft.kind === "envelope" && popDraft.exitCode === 0).toBe(true);
    expect(readFileSync(storePath).equals(storeBytesBefore)).toBe(true);
    expect(readFileSync(logPath).equals(logBytesBefore)).toBe(true);
  });
});

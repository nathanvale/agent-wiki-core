import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  briefRefreshRecords,
  runBriefRefreshInProcess,
} from "./support/brief-refresh.ts";
import {
  makeLogLine,
  seedGeneratedBlocksOnDisk,
  testRelationshipSettings,
  writeWeeklyLog,
} from "./support/generated-blocks-seed.ts";
import { ingestionWiki, newStateHome } from "./support/ingestion-wiki.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

const recordId = "person_ada_example";

describe("brief refresh upgrades a legacy sealed brief", () => {
  test("the first run upgrades a legacy read brief and adds Coming up, and the second run replies unchanged", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const rows = writeWeeklyLog(wiki, [
      makeLogLine({
        id: "L1",
        date: "2026-11-10",
        kind: "commitment",
        what: "Send book link",
      }),
    ]);
    const noteLabel = await seedGeneratedBlocksOnDisk({
      wiki,
      stateHome,
      timeZone: "UTC",
      writtenAt: new Date("2026-12-01T00:15:00Z"),
      rows,
      storeArrival: 0,
      legacyRead: "2026-04-02",
    });
    const notePath = join(wiki, noteLabel);
    const legacyText = readFileSync(notePath, "utf8");
    expect(legacyText).not.toContain("Coming up");
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      relationship: testRelationshipSettings("UTC"),
      calendar: {
        timeZone: "UTC",
        clock: () => new Date("2026-12-05T00:00:00Z"),
      },
    });
    const refresh = () =>
      runBriefRefreshInProcess(cli, wiki, ["--record", recordId]);

    const first = await refresh();
    expect(first.exitCode, first.envelope.message).toBe(0);
    expect(briefRefreshRecords(first.envelope.result.data)["records"]).toEqual([
      {
        status: "written",
        record: recordId,
        headingsWritten: ["The story so far", "Coming up"],
      },
    ]);
    const upgradedBytes = readFileSync(notePath);
    const upgraded = upgradedBytes.toString("utf8");
    expect(upgraded).toContain("> - **Open loop:** Send book link");
    expect(upgraded).toContain(
      "> [!info] Coming up · rebuilt nightly, last 5 Dec 12:00 am",
    );
    const checked = await cli.inProcess(["family", "check", "--wiki", wiki]);
    if (checked.kind !== "envelope") throw new Error("Expected an envelope.");
    expect(readFamilyCheckFindings(checked.envelope.result.data)).toEqual([]);

    const second = await refresh();
    expect(second.exitCode, second.envelope.message).toBe(0);
    expect(briefRefreshRecords(second.envelope.result.data)["records"]).toEqual(
      [{ status: "unchanged", record: recordId }],
    );
    expect(readFileSync(notePath)).toEqual(upgradedBytes);
  });
});

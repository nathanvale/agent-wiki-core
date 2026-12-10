import { describe, expect, test } from "bun:test";
import {
  openRowsFor,
  pendingSuggestionsFor,
  suggestionStatesFor,
} from "../src/relationship/weekly-log/open-rows/rules.ts";
import { pushBatchInProcess } from "./support/chapter-plan.ts";
import { readObject } from "./support/json.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import {
  calendarBatch,
  calendarItem,
  mountedOpenRowsCli,
  parseTestRows,
  planRecordEnvelope,
  writeOpenRowsLogFile,
} from "./support/weekly-log-open-rows.ts";

describe("spec T ticket 3: open-row and suggestion settlement across privacy levels and corrections", () => {
  test("closes normal next-time and settles normal suggestion via withheld high rows without leaking withheld text", async () => {
    const seeded = await writeRecordedBlocks([]);
    const cli = mountedOpenRowsCli(seeded.stateHome);
    const highDoneSentinel = "HIGH_DONE_SENTINEL_3961";
    const highAcceptSentinel = "HIGH_ACCEPT_SENTINEL_3962";
    await pushBatchInProcess(
      cli,
      seeded.wiki,
      calendarBatch([calendarItem("m-past", "2026-05-10T10:00:00Z")]),
    );
    await pushBatchInProcess(cli, seeded.wiki, {
      version: 1,
      source: "chat",
      window: { from: "2026-05-11T00:00:00Z", through: "2026-05-16T00:00:00Z" },
      records: ["person_ada"],
      items: [
        {
          id: "c1",
          kind: "interaction",
          record: "person_ada",
          locator: "chat:c1",
          occurred: "2026-05-14T10:00:00Z",
          channel: "direct",
        },
      ],
    });
    writeOpenRowsLogFile(seeded.wiki, "2026.tsv", [
      "L1\t2026-05-08\t2026-W19\tperson_ada\tnext-time\tBring photo album.\t-\tcalendar:m-past\t-\t-\tnormal\t-",
      `L2\t2026-05-14\t2026-W20\tperson_ada\tdone\t${highDoneSentinel}\t-\tcalendar:m-past\tL1\t-\thigh\t-`,
      "L3\t2026-05-14\t2026-W20\tperson_ada\tsuggestion\tcare: Check in after trip.\t-\tchat:c1\t-\t-\tnormal\t-",
      `L4\t2026-05-15\t2026-W20\tperson_ada\tcare\t${highAcceptSentinel}\t-\tchat:c1\tL3\t-\thigh\t-`,
    ]);

    const plan = await planRecordEnvelope(cli, seeded.wiki);
    expect(plan.data["comingUp"]).toEqual([]);
    expect(plan.data["dueNotes"]).toEqual([]);
    expect(plan.data["pendingSuggestions"]).toEqual([]);
    expect(plan.raw).not.toContain(highDoneSentinel);
    expect(plan.raw).not.toContain(highAcceptSentinel);

    const checkInOutcome = await cli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      seeded.wiki,
      "--check-in",
    ]);
    expect(checkInOutcome.kind).toBe("envelope");
    if (checkInOutcome.kind !== "envelope") return;
    expect(checkInOutcome.exitCode, checkInOutcome.envelope.message).toBe(0);
    const rawCheckIn = JSON.stringify(checkInOutcome.envelope);
    expect(rawCheckIn).not.toContain(highDoneSentinel);
    expect(rawCheckIn).not.toContain(highAcceptSentinel);
    const seen = readObject(
      checkInOutcome.envelope.result.data,
      "check-in",
      (r) => r,
    )["seen"];
    expect(Array.isArray(seen) ? seen.length : -1).toBe(1);
    const firstSeen = Array.isArray(seen)
      ? readObject(seen[0], "seen[0]", (r) => r)
      : {};
    expect(firstSeen["dueNotes"]).toEqual([]);
    expect(firstSeen["pendingSuggestions"]).toEqual([]);
  });

  test("re-opens rows when correction withdraws done or declining correction, and lets earlier withheld decline beat later accept", () => {
    const reopenedRows = parseTestRows([
      "L1\t2026-05-08\t2026-W19\tperson_ada\tnext-time\tBring photo album.\t-\tchat:c1\t-\t-\tnormal\t-",
      "L2\t2026-05-10\t2026-W19\tperson_ada\tdone\tClosed in error.\t-\tchat:c1\tL1\t-\tnormal\t-",
      "L3\t2026-05-11\t2026-W20\tperson_ada\tcorrection\tWithdraw premature done.\t-\tchat:c1\tL2\t-\tnormal\t-",
    ]);
    expect(
      openRowsFor({ rows: reopenedRows }).map((row) => String(row.id)),
    ).toEqual(["L1"]);

    const unDeclinedRows = parseTestRows([
      "L1\t2026-05-11\t2026-W20\tperson_ada\tsuggestion\tplan: Dinner.\t-\tchat:c1\t-\t-\tnormal\t-",
      "L2\t2026-05-12\t2026-W20\tperson_ada\tcorrection\tDecline dinner.\t-\tchat:c1\tL1\t-\tnormal\t-",
      "L3\t2026-05-13\t2026-W20\tperson_ada\tcorrection\tWithdraw the decline.\t-\tchat:c1\tL2\t-\tnormal\t-",
    ]);
    const unDeclinedStates = suggestionStatesFor({ rows: unDeclinedRows });
    expect(unDeclinedStates.map((state) => state.status)).toEqual(["pending"]);
    expect(
      pendingSuggestionsFor(unDeclinedStates).map((item) => String(item.id)),
    ).toEqual(["L1"]);

    const earlierDeclineAll = parseTestRows([
      "L1\t2026-05-11\t2026-W20\tperson_ada\tsuggestion\tplan: Dinner.\t-\tchat:c1\t-\t-\tnormal\t-",
      "L2\t2026-05-12\t2026-W20\tperson_ada\tcorrection\tWithheld earlier decline.\t-\tchat:c1\tL1\t-\thigh\t-",
      "L3\t2026-05-13\t2026-W20\tperson_ada\tplan\tLater accepting plan.\t2026-06-05\tchat:c1\tL1\t-\tnormal\t-",
    ]);
    const visibleOnly = earlierDeclineAll.filter(
      (row) => row.level === "normal",
    );
    const earlierDeclineStates = suggestionStatesFor({
      rows: visibleOnly,
      allRecordRows: earlierDeclineAll,
    });
    expect(earlierDeclineStates.map((state) => state.status)).toEqual([
      "declined",
    ]);
    expect(pendingSuggestionsFor(earlierDeclineStates)).toEqual([]);
  });

  test("redacts contact values in pending suggestion proposedKind", () => {
    const rows = parseTestRows([
      "L1\t2026-05-11\t2026-W20\tperson_ada\tsuggestion\tsecret@example.com: Dinner.\t-\tchat:c1\t-\t-\tnormal\t-",
    ]);
    const pending = pendingSuggestionsFor(suggestionStatesFor({ rows }));
    expect(pending.length).toBe(1);
    expect(pending[0]?.proposedKind).not.toContain("secret@example.com");
    expect(pending[0]?.proposedKind).toContain("[redacted-email]");
  });
});

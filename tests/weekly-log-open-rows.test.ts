import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readSharedKinds } from "../src/relationship/pattern/shared-kinds/read.ts";
import {
  dueNextTimeNotes,
  nextTimeDueDate,
  nextTimeDueDatePlaceholder,
  openRowsFor,
  pendingSuggestionsFor,
  suggestionStatesFor,
} from "../src/relationship/weekly-log/open-rows/rules.ts";
import { parseWeeklyLogFiles } from "../src/relationship/weekly-log/parse/rules.ts";
import {
  type WeeklyLogRow,
  openableLogKinds,
  parseWeeklyLogRelativePath,
  weeklyLogHeader,
} from "../src/relationship/weekly-log/rules.ts";
import { parseWeeklyLogFileKey } from "../src/shared/local-day/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { pushBatchInProcess, recordedChapter } from "./support/chapter-plan.ts";
import { exampleDeclarationsOracle } from "./support/ingestion.ts";
import { readObject } from "./support/json.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";

const fixedClock = "2026-05-15T12:00:00Z";
const scheduledSources = new Set(["calendar"]);
const ingestionSourcesWithCalendar = {
  ...exampleDeclarationsOracle.sources,
  calendar: { channels: ["meeting"], scheduled: true as const },
};

function mountedCli(stateHome: string, clock = fixedClock) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    ingestionSources: ingestionSourcesWithCalendar,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date(clock),
    },
  });
}

function writeLogFile(
  wiki: string,
  yearFile: string,
  rows: readonly string[],
): void {
  const dir = join(wiki, "weekly-log");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, yearFile),
    `${[weeklyLogHeader, ...rows].join("\n")}\n`,
    "utf8",
  );
}

function parseTestRows(lines: readonly string[]): readonly WeeklyLogRow[] {
  const path = parseWeeklyLogRelativePath("weekly-log/2026.tsv");
  const fileKey = parseWeeklyLogFileKey("2026");
  if (path === null || fileKey === null) {
    throw new Error("Invalid test weekly log path.");
  }
  const parsed = parseWeeklyLogFiles([
    { path, fileKey, text: `${[weeklyLogHeader, ...lines].join("\n")}\n` },
  ]);
  if (parsed.findings.length > 0) {
    throw new Error(
      `Invalid test log rows: ${parsed.findings.map((f) => f.detail).join("; ")}`,
    );
  }
  return parsed.rows;
}

function calendarItem(id: string, occurred: string) {
  return {
    id,
    kind: "interaction",
    record: "person_ada",
    locator: `calendar:${id}`,
    occurred,
    channel: "meeting",
  };
}

function calendarBatch(
  items: readonly ReturnType<typeof calendarItem>[],
  retractions?: readonly { readonly id: string; readonly record: string }[],
) {
  return {
    version: 1,
    source: "calendar",
    window: { from: "2026-05-01T00:00:00Z", through: "2026-07-01T00:00:00Z" },
    records: ["person_ada"],
    items,
    ...(retractions === undefined ? {} : { retractions }),
  };
}

async function planRecord(
  cli: ReturnType<typeof mountedCli>,
  wiki: string,
  record = "person_ada",
): Promise<Record<string, unknown>> {
  const outcome = await cli.inProcess([
    "weekly-log",
    "plan",
    "--wiki",
    wiki,
    "--record",
    record,
  ]);
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") {
    throw new Error("Expected envelope outcome.");
  }
  expect(outcome.exitCode, outcome.envelope.message).toBe(0);
  return readObject(outcome.envelope.result.data, "plan data", (r) => r);
}

describe("spec T ticket 3: dynamic next-time due dates and done closure", () => {
  test("tracks attached next-time across revision, retraction fallback, Nothing booked yet sort order, passed dueNotes, and idempotent done closure", async () => {
    const seeded = await writeRecordedBlocks([]);
    const cli = mountedCli(seeded.stateHome);
    await pushBatchInProcess(
      cli,
      seeded.wiki,
      calendarBatch([
        calendarItem("m1", "2026-05-22T10:00:00Z"),
        calendarItem("m2", "2026-06-25T10:00:00Z"),
        calendarItem("m-past", "2026-05-10T10:00:00Z"),
      ]),
    );

    writeLogFile(seeded.wiki, "2026.tsv", [
      "L1\t2026-05-11\t2026-W20\tperson_ada\tnext-time\tAsk about Lisbon move.\t-\tcalendar:m1\t-\t-\tnormal\t-",
      "L2\t2026-05-12\t2026-W20\tperson_ada\tplan\tSummer dinner.\t2026-06-05\tcalendar:m1\t-\t-\tnormal\t-",
    ]);
    const initial = await planRecord(cli, seeded.wiki);
    expect(initial["comingUp"]).toEqual([
      {
        id: "L1",
        date: "2026-05-11",
        kind: "next-time",
        eventDate: "2026-05-22",
        what: "Ask about Lisbon move.",
      },
      {
        id: "L2",
        date: "2026-05-12",
        kind: "plan",
        eventDate: "2026-06-05",
        what: "Summer dinner.",
      },
    ]);
    expect(initial["dueNotes"]).toEqual([]);

    await pushBatchInProcess(
      cli,
      seeded.wiki,
      calendarBatch([calendarItem("m1", "2026-06-18T10:00:00Z")]),
    );
    const revised = await planRecord(cli, seeded.wiki);
    expect(revised["comingUp"]).toEqual([
      {
        id: "L2",
        date: "2026-05-12",
        kind: "plan",
        eventDate: "2026-06-05",
        what: "Summer dinner.",
      },
      {
        id: "L1",
        date: "2026-05-11",
        kind: "next-time",
        eventDate: "2026-06-18",
        what: "Ask about Lisbon move.",
      },
    ]);

    await pushBatchInProcess(
      cli,
      seeded.wiki,
      calendarBatch([], [{ id: "m1", record: "person_ada" }]),
    );
    const retractedOnce = await planRecord(cli, seeded.wiki);
    expect(retractedOnce["comingUp"]).toEqual([
      {
        id: "L2",
        date: "2026-05-12",
        kind: "plan",
        eventDate: "2026-06-05",
        what: "Summer dinner.",
      },
      {
        id: "L1",
        date: "2026-05-11",
        kind: "next-time",
        eventDate: "2026-06-25",
        what: "Ask about Lisbon move.",
      },
    ]);
    expect(retractedOnce["dueNotes"]).toEqual([]);

    await pushBatchInProcess(
      cli,
      seeded.wiki,
      calendarBatch([], [{ id: "m2", record: "person_ada" }]),
    );
    const retractedAll = await planRecord(cli, seeded.wiki);
    expect(retractedAll["comingUp"]).toEqual([
      {
        id: "L2",
        date: "2026-05-12",
        kind: "plan",
        eventDate: "2026-06-05",
        what: "Summer dinner.",
      },
      {
        id: "L1",
        date: "2026-05-11",
        kind: "next-time",
        eventDate: nextTimeDueDatePlaceholder,
        what: "Ask about Lisbon move.",
      },
    ]);

    writeLogFile(seeded.wiki, "2026.tsv", [
      "L1\t2026-05-08\t2026-W19\tperson_ada\tnext-time\tBring photo album.\t-\tcalendar:m-past\t-\t-\tnormal\t-",
      "L2\t2026-05-12\t2026-W20\tperson_ada\tplan\tSummer dinner.\t2026-06-05\tcalendar:m-past\t-\t-\tnormal\t-",
    ]);
    const passed = await planRecord(cli, seeded.wiki);
    expect(passed["dueNotes"]).toEqual([
      {
        id: "L1",
        date: "2026-05-08",
        what: "Bring photo album.",
        dueDate: nextTimeDueDatePlaceholder,
      },
    ]);

    writeLogFile(seeded.wiki, "2026.tsv", [
      "L1\t2026-05-08\t2026-W19\tperson_ada\tnext-time\tBring photo album.\t-\tcalendar:m-past\t-\t-\tnormal\t-",
      "L2\t2026-05-12\t2026-W20\tperson_ada\tplan\tSummer dinner.\t2026-06-05\tcalendar:m-past\t-\t-\tnormal\t-",
      "L3\t2026-05-15\t2026-W20\tperson_ada\tdone\tBrought photo album and finished dinner.\t-\tcalendar:m-past\tL1, L2\t-\tnormal\t-",
      "L4\t2026-05-15\t2026-W20\tperson_ada\tdone\tRepeated closure is idempotent.\t-\tcalendar:m-past\tL1\t-\tnormal\t-",
    ]);
    const closed = await planRecord(cli, seeded.wiki);
    expect(closed["comingUp"]).toEqual([]);
    expect(closed["dueNotes"]).toEqual([]);
  });

  test("multi-locator next-time picks the earliest future scheduled item", () => {
    const [row] = parseTestRows([
      "L1\t2026-05-11\t2026-W20\tperson_ada\tnext-time\tCheck holiday dates.\t-\tcalendar:late,calendar:early,chat:msg-1\t-\t-\tnormal\t-",
    ]);
    expect(row).toBeDefined();
    if (row === undefined) return;
    const due = nextTimeDueDate({
      row,
      eligibleItems: [
        {
          source: "calendar",
          record: "person_ada",
          locator: "calendar:late",
          occurredMilliseconds: Date.parse("2026-06-20T10:00:00Z"),
        },
        {
          source: "calendar",
          record: "person_ada",
          locator: "calendar:early",
          occurredMilliseconds: Date.parse("2026-05-24T10:00:00Z"),
        },
        {
          source: "chat",
          record: "person_ada",
          locator: "chat:msg-1",
          occurredMilliseconds: Date.parse("2026-05-16T10:00:00Z"),
        },
      ],
      scheduledSources,
      nowMilliseconds: Date.parse(fixedClock),
      timeZone: "Europe/Lisbon",
    });
    expect(String(due)).toBe("2026-05-24");
  });
});

describe("spec T ticket 3: suggestion lifecycle across plan counts, patternCandidates, and sharedKinds", () => {
  test("excludes suggestions from counts, chapter plan patternCandidates, and sharedKinds; counts accepted once and declined zero", async () => {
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
      window: { from: "2026-04-01T00:00:00Z", through: "2026-05-15T12:00:00Z" },
      records: ["person_ada"],
      items: [
        {
          id: "c1",
          kind: "interaction",
          record: "person_ada",
          locator: "chat:c1",
          occurred: "2026-04-10T10:00:00Z",
          channel: "direct",
        },
        {
          id: "c2",
          kind: "interaction",
          record: "person_ada",
          locator: "chat:c2",
          occurred: "2026-05-10T10:00:00Z",
          channel: "direct",
        },
      ],
    });

    const pendingRows = [
      "L1\t2026-04-10\t2026-W15\tperson_ada\tsuggestion\tconflict: Missed call tension.\t-\tchat:c1\t-\t-\tnormal\t-",
      "L2\t2026-05-10\t2026-W19\tperson_ada\tsuggestion\tconflict: Follow-up tension.\t-\tchat:c2\t-\t-\tnormal\t-",
    ];
    writeLogFile(seeded.wiki, "2026.tsv", pendingRows);
    const pendingPlan = await planRecord(cli, seeded.wiki);
    expect(pendingPlan["pendingSuggestions"]).toEqual([
      {
        id: "L1",
        date: "2026-04-10",
        proposedKind: "conflict",
        what: "conflict: Missed call tension.",
      },
      {
        id: "L2",
        date: "2026-05-10",
        proposedKind: "conflict",
        what: "conflict: Follow-up tension.",
      },
    ]);
    const pendingCounts = readObject(pendingPlan["counts"], "counts", (r) => r);
    expect(
      readObject(pendingCounts["yearToDate"], "yearToDate", (r) => r)["total"],
    ).toBe(0);

    const chapterOutcome = await cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      seeded.wiki,
      "--record",
      "person_ada",
    ]);
    expect(chapterOutcome.kind).toBe("envelope");
    if (chapterOutcome.kind !== "envelope") return;
    expect(chapterOutcome.exitCode, chapterOutcome.envelope.message).toBe(0);
    expect(
      readObject(chapterOutcome.envelope.result.data, "chapter", (r) => r)[
        "patternCandidates"
      ],
    ).toEqual([]);

    const shared = await readSharedKinds({
      targetRecordId: "person_target",
      targetNoteLevel: "high",
      targetCandidateKinds: ["suggestion", "done"],
      weeklyLogRows: parseTestRows(pendingRows),
      readOtherRecordState: () =>
        Promise.resolve({
          kind: "readable",
          noteLevel: "normal",
          spans: [],
        }),
    });
    expect(shared).toEqual([]);

    writeLogFile(seeded.wiki, "2026.tsv", [
      ...pendingRows,
      "L3\t2026-05-11\t2026-W20\tperson_ada\tconflict\tWe talked through the missed call.\t-\tchat:c1\tL1\t-\tnormal\t-",
      "L4\t2026-05-12\t2026-W20\tperson_ada\tcorrection\tDecline second suggestion.\t-\tchat:c2\tL2\t-\tnormal\t-",
    ]);
    const settledPlan = await planRecord(cli, seeded.wiki);
    expect(settledPlan["pendingSuggestions"]).toEqual([]);
    const settledCounts = readObject(settledPlan["counts"], "counts", (r) => r);
    expect(
      readObject(settledCounts["yearToDate"], "yearToDate", (r) => r)["byKind"],
    ).toEqual([
      { kind: "conflict", count: 1 },
      { kind: "correction", count: 1 },
    ]);
  });
});

describe("spec T ticket 3: property-style open-row and suggestion invariants", () => {
  test("generated openable rows stay open until done or correction, and suggestions partition cleanly into pending, accepted, or declined", () => {
    const lines: string[] = [];
    let nextId = 1;
    for (const kind of openableLogKinds) {
      const openId = `L${String(nextId++)}`;
      const doneTargetId = `L${String(nextId++)}`;
      const withdrawnTargetId = `L${String(nextId++)}`;
      lines.push(
        `${openId}\t2026-05-01\t2026-W18\tperson_ada\t${kind}\tOpen ${kind} item.\t-\tchat:gen\t-\t-\tnormal\t-`,
        `${doneTargetId}\t2026-05-02\t2026-W18\tperson_ada\t${kind}\tClosed ${kind} item.\t-\tchat:gen\t-\t-\tnormal\t-`,
        `${withdrawnTargetId}\t2026-05-03\t2026-W18\tperson_ada\t${kind}\tWithdrawn ${kind} item.\t-\tchat:gen\t-\t-\tnormal\t-`,
        `L${String(nextId++)}\t2026-05-04\t2026-W19\tperson_ada\tdone\tClosed ${kind}.\t-\tchat:gen\t${doneTargetId}\t-\tnormal\t-`,
        `L${String(nextId++)}\t2026-05-05\t2026-W19\tperson_ada\tcorrection\tWithdrew ${kind}.\t-\tchat:gen\t${withdrawnTargetId}\t-\tnormal\t-`,
      );
    }
    const pendingSugId = `L${String(nextId++)}`;
    const acceptedSugId = `L${String(nextId++)}`;
    const declinedSugId = `L${String(nextId++)}`;
    lines.push(
      `${pendingSugId}\t2026-05-06\t2026-W19\tperson_ada\tsuggestion\tcare: Pending care.\t-\tchat:gen\t-\t-\tnormal\t-`,
      `${acceptedSugId}\t2026-05-06\t2026-W19\tperson_ada\tsuggestion\tcare: Accepted care.\t-\tchat:gen\t-\t-\tnormal\t-`,
      `${declinedSugId}\t2026-05-06\t2026-W19\tperson_ada\tsuggestion\tcare: Declined care.\t-\tchat:gen\t-\t-\tnormal\t-`,
      `L${String(nextId++)}\t2026-05-07\t2026-W19\tperson_ada\tcare\tAccepted care note.\t-\tchat:gen\t${acceptedSugId}\t-\tnormal\t-`,
      `L${String(nextId)}\t2026-05-08\t2026-W19\tperson_ada\tcorrection\tDeclined care note.\t-\tchat:gen\t${declinedSugId}\t-\tnormal\t-`,
    );

    const rows = parseTestRows(lines);
    const open = openRowsFor({ rows });
    expect(open.map((row) => row.kind.name)).toEqual([
      ...openableLogKinds,
      "care",
    ]);
    const states = suggestionStatesFor({ rows });
    expect(states.map((state) => state.status)).toEqual([
      "pending",
      "accepted",
      "declined",
    ]);
    expect(
      pendingSuggestionsFor(states).map((item) => String(item.id)),
    ).toEqual([pendingSugId]);
    expect(
      dueNextTimeNotes({
        openRows: open,
        eligibleItems: [],
        scheduledSources,
        nowMilliseconds: Date.parse(fixedClock),
        timeZone: "Europe/Lisbon",
      }),
    ).toEqual([]);
  });
});

import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { pushBatchInProcess, recordedChapter } from "./support/chapter-plan.ts";
import { runFixtureProcess } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { root, spawnCliPlain, testTimeoutForCommands } from "./support/wiki.ts";

const realProcessTimeout = testTimeoutForCommands(6);
const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
const fixedClock = "2026-05-15T12:00:00Z";

function mountedCli(
  stateHome: string,
  options: {
    readonly clock?: string;
    readonly chapterLength?: "monthly" | "quarterly";
  } = {},
) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: options.chapterLength ?? "monthly",
      clock: () => new Date(options.clock ?? fixedClock),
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

describe("spec J ticket 2: weekly-log plan mounting and planning", () => {
  test(
    "recorded-surface.json lists weekly-log plan with options, Spec G stations, zero diagnostics, and single-option omission",
    () => {
      const surface: unknown = JSON.parse(
        readFileSync(join(root, "recorded-surface.json"), "utf8"),
      );
      const surfaceRecord = readObject(surface, "recorded-surface", (r) => r);
      const fixtureDiscovery = readObject(
        surfaceRecord["fixtureDiscovery"],
        "fixtureDiscovery",
        (r) => r,
      );
      expect(fixtureDiscovery["availablePaths"]).toContain(
        "fixture-wiki.weekly-log.plan",
      );
      const result = readObject(fixtureDiscovery["result"], "result", (r) => r);
      const data = readObject(result["data"], "data", (r) => r);
      const commands: readonly unknown[] = Array.isArray(data["commands"])
        ? data["commands"]
        : [];
      const weeklyLogEntry: unknown = commands.find((entry) => {
        if (typeof entry !== "object" || entry === null) return false;
        const cmd = readObject(entry, "entry", (r) => r)["command"];
        if (typeof cmd !== "object" || cmd === null) return false;
        return (
          readObject(cmd, "command", (r) => r)["commandIdentity"] ===
          "fixture-wiki.weekly-log.plan"
        );
      });
      expect(weeklyLogEntry).toBeDefined();
      const entryRecord = readObject(
        weeklyLogEntry,
        "weeklyLogEntry",
        (r) => r,
      );
      const command = readObject(entryRecord["command"], "command", (r) => r);
      expect(command["route"]).toEqual(["weekly-log", "plan"]);
      expect(command["effectClass"]).toBe("inspect");
      expect(entryRecord["diagnostics"]).toBeUndefined();
      const input = readObject(entryRecord["input"], "input", (r) => r);
      const optionNames = (
        Array.isArray(input["options"]) ? input["options"] : []
      ).map((option) => readObject(option, "option", (r) => r)["name"]);
      expect(optionNames).toEqual([
        "--wiki",
        "--record",
        "--draft",
        "--check-in",
        "--week",
        "--unattended",
      ]);
      const stations = (
        Array.isArray(entryRecord["stations"]) ? entryRecord["stations"] : []
      ).map((station) => readObject(station, "station", (r) => r)["causeCode"]);
      expect(stations).toContain("DOMAIN_INGESTION_ERASURE_PENDING");
      expect(stations).toContain("DOMAIN_INGESTION_STORE_BELOW_FLOOR");

      const ingestionOnly = spawnCliPlain(consumerCliPath, ["--help"], {
        timeoutMilliseconds: realProcessTimeout,
        extraEnv: { FIXTURE_WIKI_INGESTION: "on" },
      });
      expect(ingestionOnly.exitCode, ingestionOnly.stderr).toBe(0);
      expect(ingestionOnly.stdout).not.toContain("weekly-log");

      const relationshipOnly = spawnCliPlain(consumerCliPath, ["--help"], {
        timeoutMilliseconds: realProcessTimeout,
        extraEnv: { FIXTURE_WIKI_RELATIONSHIP: "on" },
      });
      expect(relationshipOnly.exitCode, relationshipOnly.stderr).toBe(0);
      expect(relationshipOnly.stdout).not.toContain("weekly-log");

      const bothEnabled = spawnCliPlain(consumerCliPath, ["--help"], {
        timeoutMilliseconds: realProcessTimeout,
        extraEnv: {
          FIXTURE_WIKI_INGESTION: "on",
          FIXTURE_WIKI_RELATIONSHIP: "on",
        },
      });
      expect(bothEnabled.exitCode, bothEnabled.stderr).toBe(0);
      expect(bothEnabled.stdout).toContain("weekly-log");
    },
    realProcessTimeout,
  );

  test("no weekly-log folder yields loggedThrough none, zero counts, empty comingUp, and empty danglingRows", async () => {
    const seeded = await writeRecordedBlocks([]);
    const cli = mountedCli(seeded.stateHome);
    const outcome = await cli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      seeded.wiki,
      "--record",
      "person_ada",
    ]);
    expect(outcome.kind).toBe("envelope");
    if (outcome.kind !== "envelope") return;
    expect(outcome.exitCode, outcome.envelope.message).toBe(0);
    expect(outcome.envelope.result.data).toEqual({
      draftLevel: "normal",
      loggedThrough: { kind: "none" },
      uncited: [],
      counts: {
        chapterWindow: {
          window: {
            firstLocalDate: "2025-11-01",
            lastLocalDate: "2025-11-30",
          },
          total: 0,
          byKind: [],
        },
        yearToDate: {
          window: {
            firstLocalDate: "2026-01-01",
            lastLocalDate: "2026-05-15",
          },
          total: 0,
          byKind: [],
        },
      },
      comingUp: [],
      dueNotes: [],
      pendingSuggestions: [],
      withheldRows: [],
      danglingRows: { count: 0, ids: [] },
    });
  });

  test(
    "computes loggedThrough, uncited (with reflection text only), counts by row.date, and comingUp boundary in process and as real process",
    async () => {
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
          from: "2025-12-01T00:00:00Z",
          through: "2026-05-15T12:00:00Z",
        },
        records: ["person_ada"],
        items: [
          {
            id: "old-cited",
            kind: "interaction",
            record: "person_ada",
            locator: "chat:dec-cited",
            occurred: "2025-12-10T10:00:00Z",
            channel: "direct",
          },
          {
            id: "may-cited-old-file",
            kind: "interaction",
            record: "person_ada",
            locator: "chat:may-cited-prev",
            occurred: "2026-05-02T10:00:00Z",
            channel: "direct",
          },
          {
            id: "may-cited-cur-file",
            kind: "interaction",
            record: "person_ada",
            locator: "chat:may-cited-cur",
            occurred: "2026-05-04T10:00:00Z",
            channel: "direct",
          },
          {
            id: "may-uncited-chat",
            kind: "interaction",
            record: "person_ada",
            locator: "chat:may-uncited-1",
            occurred: "2026-05-08T10:00:00Z",
            channel: "direct",
          },
          {
            id: "apr-out-of-window",
            kind: "interaction",
            record: "person_ada",
            locator: "chat:apr-outside",
            occurred: "2026-04-20T10:00:00Z",
            channel: "direct",
          },
        ],
      });

      await pushBatchInProcess(cli, seeded.wiki, {
        version: 1,
        source: "reflection",
        window: {
          from: "2026-05-01T00:00:00Z",
          through: "2026-05-15T12:00:00Z",
        },
        records: ["person_ada"],
        items: [
          {
            id: "may-ref-uncited",
            kind: "own-words",
            record: "person_ada",
            locator: "reflection:may-uncited",
            occurred: "2026-05-15T10:00:00Z",
            text: "Shared dinner plans by the harbour.",
            refersTo: { from: "2026-05-09", through: "2026-05-10" },
          },
          {
            id: "apr-ref-earlier",
            kind: "own-words",
            record: "person_ada",
            locator: "reflection:apr-earlier",
            occurred: "2026-05-14T10:00:00Z",
            text: "Remembered April walk.",
            refersTo: { from: "2026-04-12", through: "2026-04-12" },
          },
        ],
      });

      writeLogFile(seeded.wiki, "2025.tsv", [
        "L1\t2025-12-10\t2025-W50\tperson_ada\tinteraction\tWinter coffee catch-up.\t-\tchat:dec-cited, chat:may-cited-prev\t-\t-\tnormal\t-",
      ]);
      writeLogFile(seeded.wiki, "2026.tsv", [
        "L2\t2026-02-10\t2026-W07\tperson_ada\tbooking\tBooked spring train.\t2026-05-14\tchat:may-cited-cur\t-\t-\tnormal\t-",
        "L3\t2026-03-01\t2026-W09\tperson_ada\tplan\tPlanned summer coast walk.\t2026-05-15\tchat:may-cited-cur\t-\t-\tnormal\t-",
        "L4\t2026-05-04\t2026-W19\tperson_ada\ttrip\tCoast trip booked.\t2026-06-10..2026-06-12\tchat:may-cited-cur\t-\t-\tnormal\t-",
        "L5\t2026-05-05\t2026-W19\tperson_ada\tcorrection\tCorrected trip departure day.\t-\tchat:may-cited-cur\tL4\t-\tnormal\t-",
        "L6\t2026-05-06\t2026-W19\tperson_ada\tbooking\tBooked evening concert.\t2026-05-15\tchat:may-cited-cur\t-\t-\tnormal\t-",
      ]);

      const expectedData = {
        draftLevel: "normal",
        loggedThrough: {
          kind: "row",
          id: "L6",
          date: "2026-05-06",
          week: "2026-W19",
        },
        uncited: [
          {
            localDay: "2026-05-08",
            source: "chat",
            channel: "direct",
            kind: "interaction",
            locator: "chat:may-uncited-1",
          },
          {
            localDay: "2026-05-10",
            source: "reflection",
            channel: null,
            kind: "own-words",
            locator: "reflection:may-uncited",
            text: "Shared dinner plans by the harbour.",
          },
        ],
        counts: {
          chapterWindow: {
            window: {
              firstLocalDate: "2026-05-01",
              lastLocalDate: "2026-05-15",
            },
            total: 3,
            byKind: [
              { kind: "booking", count: 1 },
              { kind: "correction", count: 1 },
              { kind: "trip", count: 1 },
            ],
          },
          yearToDate: {
            window: {
              firstLocalDate: "2026-01-01",
              lastLocalDate: "2026-05-15",
            },
            total: 5,
            byKind: [
              { kind: "booking", count: 2 },
              { kind: "correction", count: 1 },
              { kind: "plan", count: 1 },
              { kind: "trip", count: 1 },
            ],
          },
        },
        comingUp: [
          {
            id: "L3",
            date: "2026-03-01",
            kind: "plan",
            eventDate: "2026-05-15",
            what: "Planned summer coast walk.",
          },
          {
            id: "L6",
            date: "2026-05-06",
            kind: "booking",
            eventDate: "2026-05-15",
            what: "Booked evening concert.",
          },
          {
            id: "L4",
            date: "2026-05-04",
            kind: "trip",
            eventDate: "2026-06-10..2026-06-12",
            what: "Coast trip booked.",
          },
        ],
        dueNotes: [],
        pendingSuggestions: [],
        withheldRows: [],
        danglingRows: { count: 0, ids: [] },
      };

      const inProcess = await cli.inProcess([
        "weekly-log",
        "plan",
        "--wiki",
        seeded.wiki,
        "--record",
        "person_ada",
      ]);
      expect(inProcess.kind).toBe("envelope");
      if (inProcess.kind !== "envelope") return;
      expect(inProcess.exitCode, inProcess.envelope.message).toBe(0);
      expect(inProcess.envelope.result.data).toEqual(expectedData);

      const real = runFixtureProcess(
        seeded.stateHome,
        [
          "weekly-log",
          "plan",
          "--wiki",
          seeded.wiki,
          "--record",
          "person_ada",
          "--json",
        ],
        {
          extraEnv: {
            FIXTURE_WIKI_INGESTION: "on",
            FIXTURE_WIKI_RELATIONSHIP: "on",
            FIXTURE_WIKI_CLOCK: fixedClock,
            FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
          },
        },
      );
      expect(real.exitCode, `${real.stderr}${real.stdout}`).toBe(0);
      const parsed: unknown = JSON.parse(real.stdout);
      const envelope = readObject(parsed, "envelope", (r) => r);
      const result = readObject(envelope["result"], "result", (r) => r);
      expect(result["data"]).toEqual(expectedData);
    },
    realProcessTimeout,
  );

  test("redacts contact values in comingUp.what while keeping clean comingUp summaries verbatim", async () => {
    const seeded = await writeRecordedBlocks([]);
    const cli = mountedCli(seeded.stateHome);
    writeLogFile(seeded.wiki, "2026.tsv", [
      "L1\t2026-05-04\t2026-W19\tperson_ada\tplan\tConfirm coast walk with ada@example.com before departure.\t2026-05-20\tchat:cited-1\t-\t-\tnormal\t-",
      "L2\t2026-05-05\t2026-W19\tperson_ada\tbooking\tBooked evening concert.\t2026-05-25\tchat:cited-1\t-\t-\tnormal\t-",
    ]);

    const outcome = await cli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      seeded.wiki,
      "--record",
      "person_ada",
    ]);
    expect(outcome.kind).toBe("envelope");
    if (outcome.kind !== "envelope") return;
    expect(outcome.exitCode, outcome.envelope.message).toBe(0);
    expect(JSON.stringify(outcome.envelope)).not.toContain("ada@example.com");
    const data = readObject(outcome.envelope.result.data, "data", (r) => r);
    expect(data["comingUp"]).toEqual([
      {
        id: "L1",
        date: "2026-05-04",
        kind: "plan",
        eventDate: "2026-05-20",
        what: "Confirm coast walk with [redacted-email] before departure.",
      },
      {
        id: "L2",
        date: "2026-05-05",
        kind: "booking",
        eventDate: "2026-05-25",
        what: "Booked evening concert.",
      },
    ]);
  });
});

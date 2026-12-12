import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  parseJsonRecord,
  readObject,
  readRecordArray,
  readString,
  readStringArray,
} from "./support/json.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import { testFolder } from "./support/test-folder.ts";
import {
  cleanDraftRow,
  createWeeklyLogApplyCli,
  seedWeeklyLogApplyWiki,
  writeWeeklyLogDraft,
} from "./support/weekly-log-apply.ts";
import { root } from "./support/wiki.ts";

const row1Fields = cleanDraftRow({
  id: "L1",
  date: "2026-05-10",
  week: "2026-W19",
  what: "Walked by the harbour.",
  evidence: "chat:c1",
});
const row2Fields = cleanDraftRow({
  id: "L2",
  date: "2026-05-12",
  week: "2026-W20",
  what: "Booked train tickets.",
  evidence: "chat:c2",
});

const goldenRow1Literal =
  "v1:sha256:d981fa6d7fc2479a5784b6c450c1ab9d690070f4f9f38a564b0a28b2b31f8fce";
const goldenRow2Literal =
  "v1:sha256:747e865f818508e94f652815901c224c21fca5393a34c2a9914e497561001049";

const goldenRow1Seal =
  "v1:sha256:" +
  createHash("sha256")
    .update(`\n${row1Fields.split("\t").slice(0, 11).join("\t")}`, "utf8")
    .digest("hex");
const goldenRow2Seal =
  "v1:sha256:" +
  createHash("sha256")
    .update(
      `${goldenRow1Seal.slice("v1:sha256:".length)}\n${row2Fields.split("\t").slice(0, 11).join("\t")}`,
      "utf8",
    )
    .digest("hex");

describe("spec P ticket 2 AC 1: discovery, stations, and mount gating", () => {
  test("recorded-surface.json lists fixture-wiki.weekly-log.apply with all required stations", () => {
    const surface = parseJsonRecord(
      readFileSync(join(root, "recorded-surface.json"), "utf8"),
      "recorded-surface.json",
    );
    const fixtureDiscovery = readObject(
      surface["fixtureDiscovery"],
      "fixtureDiscovery",
      (record) => record,
    );
    const availablePaths = readStringArray(
      fixtureDiscovery["availablePaths"],
      "availablePaths",
    );
    expect(availablePaths).toContain("fixture-wiki.weekly-log.apply");

    const result = readObject(
      fixtureDiscovery["result"],
      "result",
      (record) => record,
    );
    const data = readObject(result["data"], "data", (record) => record);
    const rawCommands = data["commands"];
    expect(Array.isArray(rawCommands)).toBe(true);
    if (!Array.isArray(rawCommands)) return;
    const applyEntry = rawCommands
      .map((entry, index) =>
        readObject(entry, `commands[${String(index)}]`, (record) => record),
      )
      .find((entry) => {
        const cmd = readObject(entry["command"], "command", (record) => record);
        return cmd["commandIdentity"] === "fixture-wiki.weekly-log.apply";
      });
    expect(applyEntry).toBeDefined();
    if (applyEntry === undefined) return;
    const stations = readRecordArray(
      applyEntry["stations"],
      "stations",
      (record, p) => readString(record["causeCode"], `${p}.causeCode`),
    );
    for (const requiredCause of [
      "SUCCESS_COMPLETED",
      "DOMAIN_PRECONDITION_UNMET",
      "DOMAIN_WIKI_WRITE_REFUSED",
      "DOMAIN_WIKI_WRITE_UNAVAILABLE",
      "DOMAIN_WIKI_WRITE_HELD",
      "DOMAIN_WIKI_WRITE_UNRESOLVED",
      "DOMAIN_WIKI_WRITE_UNCONFIRMED",
      "DOMAIN_INGESTION_ERASURE_PENDING",
      "DOMAIN_INGESTION_STORE_BELOW_FLOOR",
    ]) {
      expect(stations).toContain(requiredCause);
    }
  });

  test("a tool mounting only ingestion or only relationship omits weekly-log apply from --help", async () => {
    const stateHome = testFolder("weekly-log-mount-state-");
    const ingestionOnly = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
    });
    const ingestionHelp = await ingestionOnly.inProcess(["--help"]);
    expect(ingestionHelp.kind).toBe("envelope");
    if (ingestionHelp.kind === "envelope") {
      expect(JSON.stringify(ingestionHelp.envelope)).not.toContain(
        "weekly-log.apply",
      );
    }

    const relationshipOnly = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      relationship: defaultCombinedRelationshipSettings,
    });
    const relationshipHelp = await relationshipOnly.inProcess(["--help"]);
    expect(relationshipHelp.kind).toBe("envelope");
    if (relationshipHelp.kind === "envelope") {
      expect(JSON.stringify(relationshipHelp.envelope)).not.toContain(
        "weekly-log.apply",
      );
    }

    const bothMounted = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      relationship: defaultCombinedRelationshipSettings,
    });
    const bothHelp = await bothMounted.inProcess(["--help"]);
    expect(bothHelp.kind).toBe("envelope");
    if (bothHelp.kind === "envelope") {
      expect(bothHelp.envelope.availablePaths).toContain(
        "fixture-wiki.weekly-log.apply",
      );
    }
  });
});

describe("spec P ticket 2 AC 2: clean append, golden vector, and family check", () => {
  test("creates missing weekly-log folder and year file, seals rows matching golden vector, and passes family check with 1-char flip positive control", async () => {
    const { wiki, cli } = await seedWeeklyLogApplyWiki();
    const logPath = join(wiki, "weekly-log", "2026.tsv");
    expect(existsSync(logPath)).toBe(false);

    const draftPath = writeWeeklyLogDraft([row1Fields, row2Fields]);
    const run = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      draftPath,
    ]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(run.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(run.envelope.result.effects.completed).toEqual([
      "weekly-log.append",
    ]);
    expect(run.envelope.result.data).toEqual({
      status: "written",
      file: "weekly-log/2026.tsv",
      rowIds: ["L1", "L2"],
    });

    expect(goldenRow1Seal).toBe(goldenRow1Literal);
    expect(goldenRow2Seal).toBe(goldenRow2Literal);
    const expectedFileText =
      [
        weeklyLogHeader,
        `${row1Fields.split("\t").slice(0, 11).join("\t")}\t${goldenRow1Literal}`,
        `${row2Fields.split("\t").slice(0, 11).join("\t")}\t${goldenRow2Literal}`,
      ].join("\n") + "\n";
    expect(readFileSync(logPath, "utf8")).toBe(expectedFileText);

    const cleanCheck = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(cleanCheck.kind).toBe("envelope");
    if (cleanCheck.kind === "envelope") {
      expect(readFamilyCheckFindings(cleanCheck.envelope.result.data)).toEqual(
        [],
      );
    }

    writeFileSync(
      logPath,
      expectedFileText.replace("harbour", "Harbour"),
      "utf8",
    );
    const flippedCheck = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(flippedCheck.kind).toBe("envelope");
    if (flippedCheck.kind === "envelope") {
      const findings = readFamilyCheckFindings(
        flippedCheck.envelope.result.data,
      );
      expect(
        findings.some(
          (finding) =>
            finding.check === "seal" && finding.kind === "seal-broken",
        ),
      ).toBe(true);
    }
  });
});

describe("spec P ticket 2 AC 7: ISO week-year rollover boundary", () => {
  test("2027-01-03 appends to 2026.tsv while 2027-01-04 creates 2027.tsv chaining from 2026.tsv and passes family check", async () => {
    const { wiki, stateHome } = await seedWeeklyLogApplyWiki();
    const jan3Cli = createWeeklyLogApplyCli({
      stateHome,
      clockIso: "2027-01-03T12:00:00Z",
    });
    const draft2026 = writeWeeklyLogDraft([
      cleanDraftRow({
        id: "L1",
        date: "2026-12-28",
        week: "2026-W53",
        what: "Year-end walk.",
        evidence: "chat:c1",
      }),
    ]);
    const runJan3 = await jan3Cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      draft2026,
    ]);
    expect(runJan3.kind).toBe("envelope");
    if (runJan3.kind !== "envelope") return;
    expect(runJan3.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(runJan3.envelope.result.data).toEqual({
      status: "written",
      file: "weekly-log/2026.tsv",
      rowIds: ["L1"],
    });

    const bytes2026Before = readFileSync(join(wiki, "weekly-log", "2026.tsv"));
    const jan4Cli = createWeeklyLogApplyCli({
      stateHome,
      clockIso: "2027-01-04T12:00:00Z",
    });
    const draft2027 = writeWeeklyLogDraft([
      cleanDraftRow({
        id: "L2",
        date: "2026-12-30",
        week: "2026-W53",
        what: "Late December reflection landed in new ISO week-year.",
        evidence: "chat:c2",
      }),
    ]);
    const runJan4 = await jan4Cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      draft2027,
    ]);
    expect(runJan4.kind).toBe("envelope");
    if (runJan4.kind !== "envelope") return;
    expect(runJan4.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(runJan4.envelope.result.data).toEqual({
      status: "written",
      file: "weekly-log/2027.tsv",
      rowIds: ["L2"],
    });

    expect(
      readFileSync(join(wiki, "weekly-log", "2026.tsv")).equals(
        bytes2026Before,
      ),
    ).toBe(true);
    expect(existsSync(join(wiki, "weekly-log", "2027.tsv"))).toBe(true);

    const checkRun = await jan4Cli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(checkRun.kind).toBe("envelope");
    if (checkRun.kind === "envelope") {
      expect(readFamilyCheckFindings(checkRun.envelope.result.data)).toEqual(
        [],
      );
    }
  });
});

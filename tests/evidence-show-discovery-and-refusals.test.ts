import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { readRecordsArray } from "./support/chapter-plan.ts";
import {
  captureProcessRun,
  evidenceShowCli,
  seedEvidenceShowWiki,
} from "./support/evidence-show.ts";
import {
  assertNoSentinels,
  fixedClock,
  seedStrictestRecordWithSentinels,
} from "./support/highest-level.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  parseJsonRecord,
  readObject,
  readString,
  readStringArray,
} from "./support/json.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { root } from "./support/wiki.ts";

describe("spec M ticket 4: evidence show discovery and mounting", () => {
  test("recorded-surface.json lists evidence show as an inspect route with --record and optional --reference", () => {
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
      "fixtureDiscovery.availablePaths",
    );
    expect(availablePaths).toContain("fixture-wiki.evidence.show");

    const result = readObject(fixtureDiscovery["result"], "result", (r) => r);
    const data = readObject(result["data"], "data", (r) => r);
    const commands = readRecordsArray(data["commands"], "data.commands");
    const entry = commands.find((candidate) => {
      const command = readObject(candidate["command"], "command", (r) => r);
      return command["commandIdentity"] === "fixture-wiki.evidence.show";
    });
    expect(entry).toBeDefined();
    if (entry === undefined) return;
    const command = readObject(entry["command"], "command", (r) => r);
    expect(command["effectClass"]).toBe("inspect");
    expect(readStringArray(command["route"], "command.route")).toEqual([
      "evidence",
      "show",
    ]);
    const input = readObject(entry["input"], "input", (r) => r);
    const options = readRecordsArray(input["options"], "input.options");
    const referenceOption = options.find(
      (opt) => opt["name"] === "--reference",
    );
    expect(referenceOption?.["required"]).toBe(false);
    expect(options.some((opt) => opt["name"] === "--record")).toBe(true);
  });

  test("mounted only when both ingestion and relationship are enabled", async () => {
    const stateHome = newStateHome();
    const bothOn = evidenceShowCli({ stateHome });
    const ingestionOnly = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
    });
    const relationshipOnly = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      relationship: defaultCombinedRelationshipSettings,
    });

    const bothDisc = await bothOn.inProcess(["--discover-all"]);
    const ingDisc = await ingestionOnly.inProcess(["--discover-all"]);
    const relDisc = await relationshipOnly.inProcess(["--discover-all"]);

    expect(bothDisc.kind).toBe("envelope");
    expect(ingDisc.kind).toBe("envelope");
    expect(relDisc.kind).toBe("envelope");
    if (
      bothDisc.kind === "envelope" &&
      ingDisc.kind === "envelope" &&
      relDisc.kind === "envelope"
    ) {
      expect(bothDisc.envelope.availablePaths).toContain(
        "fixture-wiki.evidence.show",
      );
      expect(ingDisc.envelope.availablePaths).not.toContain(
        "fixture-wiki.evidence.show",
      );
      expect(relDisc.envelope.availablePaths).not.toContain(
        "fixture-wiki.evidence.show",
      );
    }
  });

  test("discovers fixture-wiki.evidence.show via --discover-command", async () => {
    const cli = evidenceShowCli({ stateHome: newStateHome() });
    const discovery = await cli.inProcess([
      "--discover-command",
      "fixture-wiki.evidence.show",
    ]);
    expect(discovery.kind).toBe("envelope");
    if (discovery.kind !== "envelope") return;
    expect(discovery.exitCode, discovery.envelope.message).toBe(0);
    const data = readObject(discovery.envelope.result.data, "data", (r) => r);
    const command = readObject(data["command"], "command", (r) => r);
    expect(command["commandIdentity"]).toBe("fixture-wiki.evidence.show");
    expect(command["effectClass"]).toBe("inspect");
    expect(readStringArray(command["route"], "command.route")).toEqual([
      "evidence",
      "show",
    ]);
    const input = readObject(data["input"], "input", (r) => r);
    const options = readRecordsArray(input["options"], "input.options");
    expect(options.map((opt) => opt["name"])).toEqual([
      "--wiki",
      "--record",
      "--reference",
    ]);
  });
});

describe("spec M ticket 4: evidence show refusals", () => {
  test("refuses blank record, unknown record, unparseable reference, full date, and missing claim address", async () => {
    const { wiki, cli } = await seedEvidenceShowWiki();
    const cases: readonly {
      readonly argv: readonly string[];
      readonly expected: RegExp;
    }[] = [
      {
        argv: ["evidence", "show", "--wiki", wiki, "--record", "   "],
        expected: /cannot be blank.*Repair:/,
      },
      {
        argv: [
          "evidence",
          "show",
          "--wiki",
          wiki,
          "--record",
          "person_missing",
        ],
        expected: /not found.*Repair:/,
      },
      {
        argv: [
          "evidence",
          "show",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--reference",
          "not-a-valid-ref",
        ],
        expected: /could not be parsed.*Repair:/,
      },
      {
        argv: [
          "evidence",
          "show",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--reference",
          "2026-07-01",
        ],
        expected: /full date.*yyyy-mm.*Repair:/,
      },
      {
        argv: [
          "evidence",
          "show",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--reference",
          "claim 2026-04 99",
        ],
        expected: /no recorded claim evidence.*Repair:/,
      },
      {
        argv: [
          "evidence",
          "show",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--reference",
          "brief 99",
        ],
        expected: /no recorded claim evidence.*Repair:/,
      },
    ];

    for (const testCase of cases) {
      const outcome = await cli.inProcess(testCase.argv);
      expect(outcome.kind).toBe("envelope");
      if (outcome.kind === "envelope") {
        expect(outcome.exitCode, outcome.envelope.message).not.toBe(0);
        expect(outcome.envelope.result.causeCode).toBe(
          "DOMAIN_PRECONDITION_UNMET",
        );
        expect(outcome.envelope.message).toMatch(testCase.expected);
      }
    }
  });

  test("refuses ambiguous claim <yyyy-mm> <n> when two chapters share a key", async () => {
    const { wiki, cli, notePath } = await seedEvidenceShowWiki();
    const current = readFileSync(notePath, "utf8");
    const duplicateChapter = [
      "### 2026-04 April · Duplicate chapter",
      "",
      "1 Apr to 30 Apr 2026 · 1 text · no gaps · approved by Ada",
      "",
      "- Observed: Duplicate entry for testing ambiguity.",
    ].join("\n");
    const updated = current.includes("\n## Evidence")
      ? current.replace("\n## Evidence", `\n${duplicateChapter}\n\n## Evidence`)
      : `${current.trimEnd()}\n\n${duplicateChapter}\n`;
    writeFileSync(notePath, updated, "utf8");

    const claimOutcome = await cli.inProcess([
      "evidence",
      "show",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--reference",
      "claim 2026-04 1",
    ]);
    expect(claimOutcome.kind).toBe("envelope");
    if (claimOutcome.kind === "envelope") {
      expect(claimOutcome.exitCode, claimOutcome.envelope.message).not.toBe(0);
      expect(claimOutcome.envelope.message).toMatch(
        /ambiguous.*2026-04.*Repair:/,
      );
    }

    const chapterOutcome = await cli.inProcess([
      "evidence",
      "show",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--reference",
      "2026-04",
    ]);
    expect(chapterOutcome.kind).toBe("envelope");
    if (chapterOutcome.kind === "envelope") {
      expect(chapterOutcome.exitCode, chapterOutcome.envelope.message).not.toBe(
        0,
      );
      expect(chapterOutcome.envelope.message).toMatch(
        /2026-04.*ambiguous.*Repair:/,
      );
    }

    const chapterRefOutcome = await cli.inProcess([
      "evidence",
      "show",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--reference",
      "chapter 2026-04",
    ]);
    expect(chapterRefOutcome.kind).toBe("envelope");
    if (chapterRefOutcome.kind === "envelope") {
      expect(
        chapterRefOutcome.exitCode,
        chapterRefOutcome.envelope.message,
      ).not.toBe(0);
      expect(chapterRefOutcome.envelope.message).toMatch(
        /ambiguous.*2026-04.*Repair:/,
      );
    }
  });

  test("marks chapter evidence entry as ambiguous on claim resolution when two chapters share a key", async () => {
    const { wiki, cli, notePath } = await seedEvidenceShowWiki();
    const current = readFileSync(notePath, "utf8");
    const duplicateMarch = [
      "### 2026-03 March · Duplicate March chapter",
      "",
      "1 Mar to 31 Mar 2026 · 1 text · no gaps · approved by Ada",
      "",
      "- Observed: Duplicate March entry.",
    ].join("\n");
    const updated = current.includes("\n## Evidence")
      ? current.replace("\n## Evidence", `\n${duplicateMarch}\n\n## Evidence`)
      : `${current.trimEnd()}\n\n${duplicateMarch}\n`;
    writeFileSync(notePath, updated, "utf8");

    const claimRun = await cli.inProcess([
      "evidence",
      "show",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--reference",
      "brief 1",
    ]);
    expect(claimRun.kind).toBe("envelope");
    if (claimRun.kind !== "envelope") return;
    expect(claimRun.exitCode, claimRun.envelope.message).toBe(0);
    const data = readObject(claimRun.envelope.result.data, "data", (r) => r);
    const claim = readObject(data["claim"], "claim", (r) => r);
    const entries = readRecordsArray(claim["entries"], "claim.entries");
    expect(entries).toEqual([
      {
        kind: "ambiguous",
        entryKind: "chapter",
        raw: "chapter 2026-03",
      },
    ]);

    const plainRun = await captureProcessRun(cli, [
      "evidence",
      "show",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--reference",
      "brief 1",
    ]);
    expect(plainRun.exitCode, plainRun.stderr).toBe(0);
    expect(plainRun.stdout).toContain("chapter 2026-03 (ambiguous: chapter)");
  });

  test("refuses privacy-refused records above wiki highestLevel and invalid archetypes.json", async () => {
    const seeded = await seedStrictestRecordWithSentinels();
    const strictestCli = fixtureWiki({
      environment: { XDG_STATE_HOME: seeded.stateHome },
      ingestion: true,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        highestLevel: "high",
        clock: () => new Date(fixedClock),
      },
    });
    const privacyRun = await strictestCli.inProcess([
      "evidence",
      "show",
      "--wiki",
      seeded.wiki,
      "--record",
      "person_ada",
    ]);
    expect(privacyRun.kind).toBe("envelope");
    if (privacyRun.kind === "envelope") {
      expect(privacyRun.exitCode, privacyRun.envelope.message).not.toBe(0);
      expect(readString(privacyRun.envelope.message, "message")).toContain(
        "privacy-refused",
      );
      assertNoSentinels(JSON.stringify(privacyRun.envelope));
    }

    const { wiki, cli } = await seedEvidenceShowWiki();
    writeFileSync(join(wiki, "archetypes.json"), "{ invalid json", "utf8");
    const badArchetypeRun = await cli.inProcess([
      "evidence",
      "show",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
    ]);
    expect(badArchetypeRun.kind).toBe("envelope");
    if (badArchetypeRun.kind === "envelope") {
      expect(
        badArchetypeRun.exitCode,
        badArchetypeRun.envelope.message,
      ).not.toBe(0);
      expect(badArchetypeRun.envelope.message).toMatch(
        /archetypes\.json.*Repair:/,
      );
    }
  });
});

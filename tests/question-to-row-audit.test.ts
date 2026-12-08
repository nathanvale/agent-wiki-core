import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  plansHeader,
  plansHeading,
} from "../src/relationship/fact-tables/plans/rules.ts";
import {
  standingFactsHeader,
  standingFactsHeading,
} from "../src/relationship/fact-tables/rules.ts";
import {
  parseRelationshipSection,
  plansBlockOf,
  standingFactsBlockOf,
  supersededFactsBlockOf,
} from "../src/relationship/section/rules.ts";
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import { readSection } from "../src/note-section/section.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { readRecordsArray } from "./support/chapter-plan.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import {
  blockPutArgv,
  recordedRelationshipWiki,
} from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";

const fixedClock = "2026-06-15T10:00:00Z";

function tablePlain(
  heading: string,
  header: readonly string[],
  rows: readonly string[],
): string {
  const separator = `| ${header.map(() => "---").join(" | ")} |`;
  return [
    `### ${heading}`,
    "",
    `| ${header.join(" | ")} |`,
    separator,
    ...rows,
  ].join("\n");
}

function answerFromTables(parsed: ReturnType<typeof parseRelationshipSection>) {
  const standing = standingFactsBlockOf(parsed);
  const plans = plansBlockOf(parsed);

  const findStanding = (group: string) => {
    if (standing === null || standing.blockEntry === null) return null;
    for (const row of standing.table.rows) {
      if (row.parsed.kind !== "valid-shape") continue;
      const meta = standing.blockEntry.rows.get(row.rowNumber);
      if (meta?.classification.factGroup === group) {
        return {
          fact: row.parsed.fact,
          value: row.parsed.value,
          evidence: meta.evidence.map((e) => e.raw),
        };
      }
    }
    return null;
  };

  const findOpenPlan = () => {
    if (plans === null || plans.blockEntry === null) return null;
    for (const row of plans.table.rows) {
      if (row.parsed.kind !== "valid-shape" || row.parsed.planStatus !== "open")
        continue;
      const meta = plans.blockEntry.rows.get(row.rowNumber);
      if (meta === undefined) continue;
      return {
        plan: row.parsed.plan,
        evidence: meta.evidence.map((e) => e.raw),
      };
    }
    return null;
  };

  return {
    petName: findStanding("people-and-animals"),
    healthScare: findStanding("health"),
    lifePlan: findOpenPlan(),
  };
}

function tablesMatching(
  parsed: ReturnType<typeof parseRelationshipSection>,
  needle: string,
): readonly string[] {
  const lowered = needle.toLowerCase();
  const hasNeedle = (
    rows: readonly { readonly rawEntries: readonly string[] }[],
  ) =>
    rows.some((row) =>
      row.rawEntries.some((cell) => cell.toLowerCase().includes(lowered)),
    );
  const matched: string[] = [];
  const standing = standingFactsBlockOf(parsed);
  if (standing !== null && hasNeedle(standing.table.rows)) {
    matched.push(standingFactsHeading);
  }
  const plans = plansBlockOf(parsed);
  if (plans !== null && hasNeedle(plans.table.rows)) {
    matched.push(plansHeading);
  }
  const superseded = supersededFactsBlockOf(parsed);
  if (superseded !== null && hasNeedle(superseded.table.rows)) {
    matched.push("Superseded facts");
  }
  return matched;
}

async function seedSixQuestionWiki() {
  const wiki = recordedRelationshipWiki();
  const folder = join(wiki, "weekly-log");
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, "2026.tsv"),
    `${[
      weeklyLogHeader,
      "L1\t2026-04-10\t2026-W15\tperson_ada\tfact-new\tAdopted terrier named Piper\t-\tchat:m1\t-\t-\tnormal\t-",
      "L2\t2026-05-02\t2026-W18\tperson_ada\thealth\tBrief dizzy spell checked at clinic\t-\tchat:m2\t-\t-\tnormal\t-",
      "L3\t2026-05-12\t2026-W20\tperson_ada\tplan\tMove closer to the coast next year\t-\tchat:m3\t-\t-\tnormal\t-",
      "L4\t2026-05-20\t2026-W21\tperson_ada\tplan\tAutumn rail trip to Porto\t2026-09-10..2026-09-14\tchat:m4\t-\t-\tnormal\t-",
      "L5\t2026-06-01\t2026-W23\tperson_ada\tbooking\tFerry tickets booked for Porto\t2026-09-10\tmail:b1\t-\t-\tnormal\t-",
      "L6\t2026-03-15\t2026-W11\tperson_ada\ttrip\tWeekend trip to Sintra\t2026-03-14..2026-03-15\tchat:m5\t-\t-\tnormal\t-",
    ].join("\n")}\n`,
    "utf8",
  );

  const stateHome = newStateHome();
  const cli = fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      clock: () => new Date(fixedClock),
    },
  });

  await cli.inProcess(
    blockPutArgv(wiki, {
      key: standingFactsHeading,
      plain: tablePlain(standingFactsHeading, standingFactsHeader, [
        "| Pet | Piper (terrier) | 2026-04 | 2026-04-10 |",
        "| Dizzy spell | Checked at clinic, cleared | 2026-05 | 2026-05-02 |",
      ]),
      appearance: "command",
      fields:
        "row 1: group=people-and-animals; known-by=said; evidence=log L1 | row 2: group=health; known-by=said; evidence=log L2",
    }),
  );
  await cli.inProcess(
    blockPutArgv(wiki, {
      key: plansHeading,
      plain: tablePlain(plansHeading, plansHeader, [
        "| Move closer to the coast | 2026-05-12 | open |",
      ]),
      appearance: "command",
      fields: "row 1: evidence=log L3",
    }),
  );

  return { wiki, cli };
}

describe("spec K ticket 2 AC 5: 6-question audit map proof", () => {
  test("answers all six question types from their single owning table or weekly-log plan", async () => {
    const { wiki, cli } = await seedSixQuestionWiki();

    const access = cli.sectionAccessFor(wiki);
    const readOutcome = await readSection(access, "person_ada", "Relationship");
    expect(readOutcome.kind).toBe("read");
    if (readOutcome.kind !== "read") throw new Error("Expected read section");
    const parsed = parseRelationshipSection(
      readOutcome.section,
      "Relationship",
    );

    const tableAnswers = answerFromTables(parsed);
    expect(tableAnswers.petName).toEqual({
      fact: "Pet",
      value: "Piper (terrier)",
      evidence: ["log L1"],
    });
    expect(tableAnswers.healthScare).toEqual({
      fact: "Dizzy spell",
      value: "Checked at clinic, cleared",
      evidence: ["log L2"],
    });
    expect(tableAnswers.lifePlan).toEqual({
      plan: "Move closer to the coast",
      evidence: ["log L3"],
    });
    expect(tablesMatching(parsed, "Piper")).toEqual([standingFactsHeading]);
    expect(tablesMatching(parsed, "Dizzy spell")).toEqual([
      standingFactsHeading,
    ]);
    expect(tablesMatching(parsed, "Move closer to the coast")).toEqual([
      plansHeading,
    ]);

    const logPlan = await cli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
    ]);
    expect(logPlan.kind).toBe("envelope");
    if (logPlan.kind !== "envelope") throw new Error("Expected envelope");
    expect(logPlan.exitCode, logPlan.envelope.message).toBe(0);
    const logData = readObject(
      logPlan.envelope.result.data,
      "weekly-log plan data",
      (r) => r,
    );
    const comingUp = readRecordsArray(logData["comingUp"], "comingUp");
    expect(
      comingUp.some((row) => row["id"] === "L4" && row["kind"] === "plan"),
    ).toBe(true);
    expect(
      comingUp.some((row) => row["id"] === "L5" && row["kind"] === "booking"),
    ).toBe(true);
    const counts = readObject(logData["counts"], "counts", (r) => r);
    const yearToDate = readObject(
      counts["yearToDate"],
      "counts.yearToDate",
      (r) => r,
    );
    const byKind = readRecordsArray(
      yearToDate["byKind"],
      "counts.yearToDate.byKind",
    );
    expect(
      byKind.some((entry) => entry["kind"] === "trip" && entry["count"] === 1),
    ).toBe(true);
    expect(
      byKind.some(
        (entry) => entry["kind"] === "booking" && entry["count"] === 1,
      ),
    ).toBe(true);
  });

  test("negative control: moving a plan row out of Plans into Standing facts leaves lifePlan null while preserving standing answers", async () => {
    const { wiki, cli } = await seedSixQuestionWiki();

    const putMovedStanding = await cli.inProcess(
      blockPutArgv(wiki, {
        key: standingFactsHeading,
        plain: tablePlain(standingFactsHeading, standingFactsHeader, [
          "| Pet | Piper (terrier) | 2026-04 | 2026-04-10 |",
          "| Dizzy spell | Checked at clinic, cleared | 2026-05 | 2026-05-02 |",
          "| Coast move | Move closer to the coast | 2026-05 | 2026-05-12 |",
        ]),
        appearance: "command",
        fields:
          "row 1: group=people-and-animals; known-by=said; evidence=log L1 | row 2: group=health; known-by=said; evidence=log L2 | row 3: group=situation; known-by=said; evidence=log L3",
      }),
    );
    expect(putMovedStanding.kind).toBe("envelope");
    if (putMovedStanding.kind === "envelope") {
      expect(putMovedStanding.exitCode, putMovedStanding.envelope.message).toBe(
        0,
      );
    }
    const putMovedPlans = await cli.inProcess(
      blockPutArgv(wiki, {
        key: plansHeading,
        plain: tablePlain(plansHeading, plansHeader, [
          "| Finish ceramics class | 2026-05-01 | done |",
        ]),
        appearance: "command",
        fields: "row 1: evidence=log L1",
      }),
    );
    expect(putMovedPlans.kind).toBe("envelope");
    if (putMovedPlans.kind === "envelope") {
      expect(putMovedPlans.exitCode, putMovedPlans.envelope.message).toBe(0);
    }
    const access = cli.sectionAccessFor(wiki);
    const movedRead = await readSection(access, "person_ada", "Relationship");
    expect(movedRead.kind).toBe("read");
    if (movedRead.kind !== "read") throw new Error("Expected read section");
    const movedOutParsed = parseRelationshipSection(
      movedRead.section,
      "Relationship",
    );
    expect(plansBlockOf(movedOutParsed)).not.toBeNull();
    expect(tablesMatching(movedOutParsed, "Move closer to the coast")).toEqual([
      standingFactsHeading,
    ]);
    const movedAnswers = answerFromTables(movedOutParsed);
    expect(movedAnswers.lifePlan).toBeNull();
    expect(movedAnswers.petName).toEqual({
      fact: "Pet",
      value: "Piper (terrier)",
      evidence: ["log L1"],
    });
    expect(movedAnswers.healthScare).toEqual({
      fact: "Dizzy spell",
      value: "Checked at clinic, cleared",
      evidence: ["log L2"],
    });
  });
});

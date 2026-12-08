import { describe, expect, test } from "bun:test";
import {
  plansHeader,
  plansHeading,
} from "../src/relationship/fact-tables/plans/rules.ts";
import {
  standingFactsHeader,
  standingFactsHeading,
} from "../src/relationship/fact-tables/rules.ts";
import {
  supersededFactsHeader,
  supersededFactsHeading,
} from "../src/relationship/fact-tables/superseded/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  blockPutArgv,
  recordedRelationshipWiki,
} from "./support/relationship-recorded.ts";
import {
  defaultCombinedRelationshipSettings,
  defaultRelationshipSettings,
  relationshipPersonNote,
  relationshipPersonTable,
  runInProcessFamilyCheckOutcome,
} from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

function tableBlock(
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

function makePlansNote(relationship: string): string {
  return relationshipPersonNote({
    recordId: "person_ada",
    relationship,
  });
}

async function checkMarkdownRelationship(relationship: string) {
  const wiki = familyWikiFixture({
    table: relationshipPersonTable,
    notes: {
      "wiki/people/ada-mercer.md": makePlansNote(relationship),
    },
  });
  return runInProcessFamilyCheckOutcome(wiki, defaultRelationshipSettings);
}

describe("spec K ticket 2 AC 1: Plans and Superseded facts family check rules", () => {
  test("valid Standing facts, Plans, chapter, and Superseded facts in outline order produce zero findings", async () => {
    const section = [
      "### The story so far",
      "",
      "- **Next cue:** Catch up next month.",
      "",
      tableBlock(standingFactsHeading, standingFactsHeader, [
        "| Pet | Piper (terrier) | 2024 | 2026-06-01 |",
      ]),
      "",
      tableBlock(plansHeading, plansHeader, [
        "| Move closer to the coast | 2026-06-01 | open |",
      ]),
      "",
      "### 2026-04 April · Quiet catch-up",
      "",
      "1 Apr to 30 Apr 2026 · no messages · no gaps · approved by Owner",
      "",
      tableBlock(supersededFactsHeading, supersededFactsHeader, [
        "| Role | Designer at Northline | 2022 | 2025-11 |",
      ]),
    ].join("\n");

    const outcome = await checkMarkdownRelationship(section);
    expect(outcome.findings).toEqual([]);
  });

  test("wrong Plans header reports fact-table-header", async () => {
    const section = tableBlock(
      plansHeading,
      ["Plan", "As of", "Status"],
      ["| Move closer to the coast | 2026-06-01 | open |"],
    );
    const outcome = await checkMarkdownRelationship(section);
    expect(outcome.findings.map((f) => f.kind)).toContain("fact-table-header");
  });

  test("Plans row with wrong cell count or empty Plan reports fact-row-shape", async () => {
    const section = tableBlock(plansHeading, plansHeader, [
      "| Move closer to the coast | 2026-06-01 |",
      "| - | 2026-06-01 | open |",
    ]);
    const outcome = await checkMarkdownRelationship(section);
    const shapeFindings = outcome.findings.filter(
      (f) => f.kind === "fact-row-shape",
    );
    expect(shapeFindings.length).toBe(2);
  });

  test("invalid Plan status reports plan-status-invalid without echoing raw value", async () => {
    const secretStatus = "secret-status-99";
    const section = tableBlock(plansHeading, plansHeader, [
      `| Move closer to the coast | 2026-06-01 | ${secretStatus} |`,
    ]);
    const outcome = await checkMarkdownRelationship(section);
    const statusFindings = outcome.findings.filter(
      (f) => f.kind === "plan-status-invalid",
    );
    expect(statusFindings.length).toBe(1);
    expect(statusFindings[0]?.detail).not.toContain(secretStatus);
  });

  test("label word in a Plan cell reports label-word while Standing facts Value stays exempt", async () => {
    const section = [
      tableBlock(standingFactsHeading, standingFactsHeader, [
        "| Note | Sometimes flaky under stress | 2025 | 2026-06-01 |",
      ]),
      "",
      tableBlock(plansHeading, plansHeader, [
        "| Stop being flaky about holidays | 2026-06-01 | open |",
      ]),
    ].join("\n");
    const outcome = await checkMarkdownRelationship(section);
    const labelFindings = outcome.findings.filter(
      (f) => f.kind === "label-word",
    );
    expect(labelFindings.length).toBe(1);
    expect(labelFindings[0]?.detail).toContain("Plans row 1");
  });

  test("contact value in a Plan cell reports fact-contact-value with zero leak", async () => {
    const fakePhone = "+61 400 555 019";
    const section = tableBlock(plansHeading, plansHeader, [
      `| Call ${fakePhone} about trip | 2026-06-01 | open |`,
    ]);
    const outcome = await checkMarkdownRelationship(section);
    const contactFindings = outcome.findings.filter(
      (f) => f.kind === "fact-contact-value",
    );
    expect(contactFindings.length).toBe(1);
    expect(contactFindings[0]?.detail).not.toContain(fakePhone);
    expect(contactFindings[0]?.detail).not.toContain("555");
  });

  test("wrong Superseded facts header reports fact-table-header", async () => {
    const section = tableBlock(
      supersededFactsHeading,
      ["Fact", "Value", "Since", "Ended"],
      ["| Role | Designer | 2022 | 2025-11 |"],
    );
    const outcome = await checkMarkdownRelationship(section);
    expect(outcome.findings.map((f) => f.kind)).toContain("fact-table-header");
  });

  test("invalid Until in Superseded facts reports fact-until-invalid without echoing raw value", async () => {
    const badUntil = "not-a-date-xyz";
    const section = tableBlock(supersededFactsHeading, supersededFactsHeader, [
      `| Role | Designer | 2022 | ${badUntil} |`,
    ]);
    const outcome = await checkMarkdownRelationship(section);
    const untilFindings = outcome.findings.filter(
      (f) => f.kind === "fact-until-invalid",
    );
    expect(untilFindings.length).toBe(1);
    expect(untilFindings[0]?.detail).not.toContain(badUntil);
  });

  test("contact value in Superseded facts reports fact-contact-value with zero leak", async () => {
    const fakeEmail = "ada.example@invalid.test";
    const section = tableBlock(supersededFactsHeading, supersededFactsHeader, [
      `| Work contact | ${fakeEmail} | 2022 | 2025-11 |`,
    ]);
    const outcome = await checkMarkdownRelationship(section);
    const contactFindings = outcome.findings.filter(
      (f) => f.kind === "fact-contact-value",
    );
    expect(contactFindings.length).toBe(1);
    expect(contactFindings[0]?.detail).not.toContain(fakeEmail);
  });

  test("out-of-order Plans or Superseded facts reports fact-table-order", async () => {
    const plansBeforeStanding = [
      tableBlock(plansHeading, plansHeader, [
        "| Move closer to the coast | 2026-06-01 | open |",
      ]),
      "",
      tableBlock(standingFactsHeading, standingFactsHeader, [
        "| Pet | Piper | 2024 | 2026-06-01 |",
      ]),
    ].join("\n");
    const firstOutcome = await checkMarkdownRelationship(plansBeforeStanding);
    expect(firstOutcome.findings.map((f) => f.kind)).toContain(
      "fact-table-order",
    );

    const supersededBeforeChapter = [
      tableBlock(supersededFactsHeading, supersededFactsHeader, [
        "| Role | Designer | 2022 | 2025-11 |",
      ]),
      "",
      "### 2026-04 April · Quiet catch-up",
      "",
      "1 Apr to 30 Apr 2026 · no messages · no gaps · approved by Owner",
    ].join("\n");
    const secondOutcome = await checkMarkdownRelationship(
      supersededBeforeChapter,
    );
    expect(secondOutcome.findings.map((f) => f.kind)).toContain(
      "fact-table-order",
    );
  });

  test("empty or invalid block-entry evidence on Plans and Superseded facts reports exact findings via store", async () => {
    const wiki = recordedRelationshipWiki();
    const stateHome = newStateHome();
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      relationship: defaultCombinedRelationshipSettings,
    });

    const putPlans = await cli.inProcess(
      blockPutArgv(wiki, {
        key: plansHeading,
        plain: tableBlock(plansHeading, plansHeader, [
          "| Move closer to the coast | 2026-06-01 | open |",
        ]),
        appearance: "command",
        fields: "row 1: evidence=-",
      }),
    );
    expect(putPlans.kind).toBe("envelope");
    if (putPlans.kind !== "envelope") throw new Error("Expected envelope");
    expect(putPlans.exitCode, putPlans.envelope.message).toBe(0);

    const putSuperseded = await cli.inProcess(
      blockPutArgv(wiki, {
        key: supersededFactsHeading,
        plain: tableBlock(supersededFactsHeading, supersededFactsHeader, [
          "| Allergy | Cedar pollen | 2020 | 2025 |",
        ]),
        appearance: "command",
        fields: "row 1: group=health; known-by=observed; evidence=chat:m1",
      }),
    );
    expect(putSuperseded.kind).toBe("envelope");
    if (putSuperseded.kind !== "envelope") throw new Error("Expected envelope");
    expect(putSuperseded.exitCode, putSuperseded.envelope.message).toBe(0);

    const checked = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(checked.kind).toBe("envelope");
    if (checked.kind !== "envelope") throw new Error("Expected envelope");
    const findings = readFamilyCheckFindings(checked.envelope.result.data);
    expect(findings.map((f) => f.kind)).toContain("fact-evidence-empty");
    expect(findings.map((f) => f.kind)).toContain("health-fact-observed");
  });
});

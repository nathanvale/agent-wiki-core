import { describe, expect, test } from "bun:test";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  standingFactsHeader,
  standingFactsHeading,
} from "../src/relationship/fact-tables/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { personNoteFiles, personNoteWikiRoot } from "./support/person-note.ts";
import {
  approvedChapterPlain,
  briefPlain,
  chapterFields,
  checkRecordedBlocks,
} from "./support/relationship-recorded.ts";
import {
  defaultRelationshipSettings,
  relationshipPersonNote,
  relationshipPersonTable,
  runInProcessFamilyCheckOutcome,
} from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import { testFolder } from "./support/test-folder.ts";
import {
  formatReferenceDriftFindings,
  liveFormatReferenceLabels,
  removeFormatReferenceCodeSpan,
} from "./support/wiki-skill-format-reference.ts";

const relationshipsSkillPath = resolve(
  import.meta.dirname,
  "../skills/wiki/references/relationships.md",
);

function standingFactsPlain(rows: readonly string[]): string {
  return [
    `### ${standingFactsHeading}`,
    "",
    `| ${standingFactsHeader.join(" | ")} |`,
    "| --- | --- | --- | --- |",
    ...rows,
  ].join("\n");
}

async function checkPlainStandingFacts(relationshipBody: string) {
  const wiki = familyWikiFixture({
    table: relationshipPersonTable,
    notes: {
      "wiki/people/ada-mercer.md": relationshipPersonNote({
        recordId: "person_ada",
        relationship: relationshipBody,
      }),
    },
  });
  const outcome = await runInProcessFamilyCheckOutcome(
    wiki,
    defaultRelationshipSettings,
  );
  return outcome.findings.filter((finding) => finding.check === "relationship");
}

function extractAdaStandingFactsPlain(): string {
  const adaText = readFileSync(
    join(personNoteWikiRoot, personNoteFiles.ada),
    "utf8",
  );
  const start = adaText.indexOf("> [!info] Standing facts");
  expect(start).toBeGreaterThan(-1);
  const rest = adaText.slice(start);
  const end = rest.indexOf("\n\n");
  const calloutLines = rest.slice(0, end).split("\n");
  const tableLines = calloutLines
    .slice(2)
    .map((line) => (line.startsWith("> ") ? line.slice(2) : line));
  return [`### ${standingFactsHeading}`, "", ...tableLines].join("\n");
}

describe("spec K ticket 1 AC 1: Ada Mercer fixture with relationship enabled", () => {
  test("passes family check with zero findings on a copy without Coming up, and catches a planted malformed row", async () => {
    const cleanWiki = testFolder("standing-facts-ada-clean-");
    cpSync(personNoteWikiRoot, cleanWiki, { recursive: true });
    rmSync(join(cleanWiki, "wiki/people/clara-holloway.md"), { force: true });
    rmSync(join(cleanWiki, "wiki/people/sam-okafor.md"), { force: true });
    const standingFactsBlock = extractAdaStandingFactsPlain();
    expect(standingFactsBlock).toContain(
      "| Fact    | Value                                   | Since      | As of      |",
    );
    expect(standingFactsBlock).toContain("| Partner |");
    expect(standingFactsBlock).toContain("| Dog     |");

    const adaCopyPath = join(cleanWiki, personNoteFiles.ada);
    const adaCopy = readFileSync(adaCopyPath, "utf8");
    const relationshipIndex = adaCopy.indexOf("## Relationship");
    const myNotesIndex = adaCopy.indexOf("## My notes");
    expect(relationshipIndex).toBeGreaterThan(-1);
    expect(myNotesIndex).toBeGreaterThan(relationshipIndex);
    const updatedAda = [
      adaCopy.slice(0, relationshipIndex).trimEnd(),
      "",
      "## Relationship",
      "",
      standingFactsBlock,
      "",
      adaCopy.slice(myNotesIndex).trimStart(),
    ].join("\n");
    writeFileSync(adaCopyPath, updatedAda, "utf8");

    const cli = fixtureWiki({
      environment: {},
      ingestion: false,
      relationship: defaultRelationshipSettings,
    });
    const cleanRun = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      cleanWiki,
    ]);
    expect(cleanRun.kind).toBe("envelope");
    if (cleanRun.kind !== "envelope") throw new Error("Expected envelope");
    expect(cleanRun.exitCode).toBe(0);
    expect(readFamilyCheckFindings(cleanRun.envelope.result.data)).toEqual([]);

    const brokenWiki = testFolder("standing-facts-ada-broken-");
    cpSync(cleanWiki, brokenWiki, { recursive: true });
    const brokenAdaPath = join(brokenWiki, personNoteFiles.ada);
    const brokenAda = readFileSync(brokenAdaPath, "utf8").replace(
      "| Dog     | Border collie Piper                     | 2025-09-14 | 2026-10-04 |",
      "| Dog | Border collie Piper | 2025-09-14 |",
    );
    writeFileSync(brokenAdaPath, brokenAda, "utf8");

    const brokenRun = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      brokenWiki,
    ]);
    expect(brokenRun.kind).toBe("envelope");
    if (brokenRun.kind !== "envelope") throw new Error("Expected envelope");
    expect(brokenRun.exitCode).toBe(0);
    const brokenFindings = readFamilyCheckFindings(
      brokenRun.envelope.result.data,
    );
    expect(
      brokenFindings.some(
        (finding) =>
          finding.check === "relationship" && finding.kind === "fact-row-shape",
      ),
    ).toBe(true);
  });
});

describe("spec K ticket 1 AC 2: Standing facts shape, contact, and block-entry rules", () => {
  test("fact-table-header: wrong header fails and exact 4-part header passes", async () => {
    const valid = await checkPlainStandingFacts(
      standingFactsPlain(["| Dog | Piper | 2025-09-14 | 2026-10-04 |"]),
    );
    expect(valid).toEqual([]);

    const wrongHeader = [
      `### ${standingFactsHeading}`,
      "",
      "| Fact | Value | Since |",
      "| --- | --- | --- |",
      "| Dog | Piper | 2025-09-14 |",
    ].join("\n");
    const findings = await checkPlainStandingFacts(wrongHeader);
    expect(findings.map((finding) => finding.kind)).toContain(
      "fact-table-header",
    );
  });

  test("fact-row-shape: wrong entry count fails", async () => {
    const findings = await checkPlainStandingFacts(
      standingFactsPlain(["| Dog | Piper | 2025-09-14 |"]),
    );
    expect(findings.map((finding) => finding.kind)).toEqual(["fact-row-shape"]);
  });

  test("fact-table-order: Standing facts after a chapter fails and after brief passes", async () => {
    const valid = await checkRecordedBlocks([
      {
        key: "The story so far",
        plain: briefPlain,
        appearance: "generated",
        fields: "claim evidence 1: chapter 2026-07",
      },
      {
        key: standingFactsHeading,
        plain: standingFactsPlain([
          "| Dog | Border collie Piper | 2025-09-14 | 2026-10-04 |",
        ]),
        appearance: "command",
        fields:
          "row 1: group=people-and-animals; known-by=said; evidence=chat:msg-1",
      },
      {
        key: "2026-07 Q3 Jul to Sep",
        plain: approvedChapterPlain,
        appearance: "approved",
        fields: chapterFields({
          claimEvidence:
            "1: chat:t62-0924 | 2: chat:t62-0925 | 3: chapter 2026-04, chapter 2026-07",
        }),
      },
    ]);
    expect(
      valid.filter((finding) => finding.kind === "fact-table-order"),
    ).toEqual([]);

    const outOfOrder = await checkRecordedBlocks([
      {
        key: "2026-07 Q3 Jul to Sep",
        plain: approvedChapterPlain,
        appearance: "approved",
        fields: chapterFields({
          claimEvidence:
            "1: chat:t62-0924 | 2: chat:t62-0925 | 3: chapter 2026-04, chapter 2026-07",
        }),
      },
      {
        key: standingFactsHeading,
        plain: standingFactsPlain([
          "| Dog | Border collie Piper | 2025-09-14 | 2026-10-04 |",
        ]),
        appearance: "command",
        fields:
          "row 1: group=people-and-animals; known-by=said; evidence=chat:msg-1",
      },
    ]);
    expect(outOfOrder.map((finding) => finding.kind)).toContain(
      "fact-table-order",
    );
  });

  test("fact-since-invalid: partial YYYY, YYYY-MM, spans, and - pass while malformed Since fails", async () => {
    const valid = await checkPlainStandingFacts(
      standingFactsPlain([
        "| Coffee | Oat flat white | - | 2026-10-04 |",
        "| City | Brampton Bay | 2024 | 2026-10-04 |",
        "| Studio | Ceramic studio | 2024-03 | 2026-10-04 |",
        "| Study | Pottery evening class | 2024-01..2025-06 | 2026-10-04 |",
      ]),
    );
    expect(valid).toEqual([]);

    const invalid = await checkPlainStandingFacts(
      standingFactsPlain(["| Dog | Piper | autumn 2024 | 2026-10-04 |"]),
    );
    expect(invalid.map((finding) => finding.kind)).toEqual([
      "fact-since-invalid",
    ]);
  });

  test("fact-as-of-invalid: valid date and lowercase check pass while bad date and misspelled check fail", async () => {
    const valid = await checkPlainStandingFacts(
      standingFactsPlain([
        "| Dog | Piper | 2025-09-14 | 2026-10-04 |",
        "| Work | Ceramic studio | 2024-03-10 | 2026-01-01 check |",
      ]),
    );
    expect(valid).toEqual([]);

    const badDate = await checkPlainStandingFacts(
      standingFactsPlain(["| Dog | Piper | 2025-09-14 | 2026-02-30 |"]),
    );
    expect(badDate.map((finding) => finding.kind)).toEqual([
      "fact-as-of-invalid",
    ]);

    const badCheckSpelling = await checkPlainStandingFacts(
      standingFactsPlain(["| Dog | Piper | 2025-09-14 | 2026-10-04 Check |"]),
    );
    expect(badCheckSpelling.map((finding) => finding.kind)).toEqual([
      "fact-as-of-invalid",
    ]);
  });

  test("fact-held-by-contact: Birthday row fails", async () => {
    const findings = await checkPlainStandingFacts(
      standingFactsPlain(["| Birthday | 18 December | - | 2026-10-04 |"]),
    );
    expect(findings.map((finding) => finding.kind)).toEqual([
      "fact-held-by-contact",
    ]);
  });

  test("fact-contact-value: phone, email, and postal address fail with zero private value echoed", async () => {
    const phone = "+61 412 555 019";
    const email = "ada.mercer@example.test";
    const postal = "42 Elm Street, Brampton Bay";

    const phoneFindings = await checkPlainStandingFacts(
      standingFactsPlain([`| Phone | ${phone} | - | 2026-10-04 |`]),
    );
    expect(phoneFindings.map((finding) => finding.kind)).toContain(
      "fact-contact-value",
    );
    expect(
      phoneFindings.every((finding) => !finding.detail.includes(phone)),
    ).toBe(true);

    const emailFindings = await checkPlainStandingFacts(
      standingFactsPlain([`| Contact | ${email} | - | 2026-10-04 |`]),
    );
    expect(emailFindings.map((finding) => finding.kind)).toContain(
      "fact-contact-value",
    );
    expect(
      emailFindings.every((finding) => !finding.detail.includes(email)),
    ).toBe(true);

    const postalFindings = await checkPlainStandingFacts(
      standingFactsPlain([`| Home | ${postal} | - | 2026-10-04 |`]),
    );
    expect(postalFindings.map((finding) => finding.kind)).toContain(
      "fact-contact-value",
    );
    expect(
      postalFindings.every((finding) => !finding.detail.includes("42 Elm")),
    ).toBe(true);
  });

  test("label word in Standing facts Value gives zero findings", async () => {
    const findings = await checkPlainStandingFacts(
      standingFactsPlain([
        "| Work | Left a toxic workplace in spring | 2026-04 | 2026-10-04 |",
      ]),
    );
    expect(findings).toEqual([]);
  });

  test("fact-group-invalid: unknown fact group in block entry fails", async () => {
    const findings = await checkRecordedBlocks([
      {
        key: standingFactsHeading,
        plain: standingFactsPlain([
          "| Dog | Piper | 2025-09-14 | 2026-10-04 |",
        ]),
        appearance: "command",
        fields: "row 1: group=pets; known-by=said; evidence=chat:msg-1",
      },
    ]);
    expect(findings.map((finding) => finding.kind)).toEqual([
      "fact-group-invalid",
    ]);
  });

  test("fact-known-by-invalid: unknown known-by in block entry fails", async () => {
    const findings = await checkRecordedBlocks([
      {
        key: standingFactsHeading,
        plain: standingFactsPlain([
          "| Dog | Piper | 2025-09-14 | 2026-10-04 |",
        ]),
        appearance: "command",
        fields:
          "row 1: group=people-and-animals; known-by=guessed; evidence=chat:msg-1",
      },
    ]);
    expect(findings.map((finding) => finding.kind)).toEqual([
      "fact-known-by-invalid",
    ]);
  });

  test("health-fact-observed: health + observed fails while health + said and health + document pass", async () => {
    const observed = await checkRecordedBlocks([
      {
        key: standingFactsHeading,
        plain: standingFactsPlain([
          "| Health | Severe peanut allergy | 2025-08-12 | 2026-10-04 |",
        ]),
        appearance: "command",
        fields: "row 1: group=health; known-by=observed; evidence=chat:msg-1",
      },
    ]);
    expect(observed.map((finding) => finding.kind)).toEqual([
      "health-fact-observed",
    ]);

    const saidAndDocument = await checkRecordedBlocks([
      {
        key: standingFactsHeading,
        plain: standingFactsPlain([
          "| Health | Severe peanut allergy | 2025-08-12 | 2026-10-04 |",
          "| Allergy plan | Carries spare pen | 2025-08-12 | 2026-10-04 |",
        ]),
        appearance: "command",
        fields:
          "row 1: group=health; known-by=said; evidence=chat:msg-1 | row 2: group=health; known-by=document; evidence=mail:doc-1",
      },
    ]);
    expect(saidAndDocument).toEqual([]);
  });

  test("fact-evidence-empty: empty evidence in block entry fails", async () => {
    const findings = await checkRecordedBlocks([
      {
        key: standingFactsHeading,
        plain: standingFactsPlain([
          "| Dog | Piper | 2025-09-14 | 2026-10-04 |",
        ]),
        appearance: "command",
        fields: "row 1: group=people-and-animals; known-by=said; evidence=-",
      },
    ]);
    expect(findings.map((finding) => finding.kind)).toEqual([
      "fact-evidence-empty",
    ]);
  });

  test("evidence-log-missing: log reference to missing weekly log row fails", async () => {
    const findings = await checkRecordedBlocks([
      {
        key: standingFactsHeading,
        plain: standingFactsPlain([
          "| Dog | Piper | 2025-09-14 | 2026-10-04 |",
        ]),
        appearance: "command",
        fields:
          "row 1: group=people-and-animals; known-by=said; evidence=log L99",
      },
    ]);
    expect(findings.map((finding) => finding.kind)).toEqual([
      "evidence-log-missing",
    ]);
  });
});

describe("spec K ticket 1 AC 5: skill format reference matches standingFactsHeader", () => {
  test("matches live standingFactsHeader and catches planted header drift", () => {
    const markdown = readFileSync(relationshipsSkillPath, "utf8");
    const expectedSpan = standingFactsHeader.join(" | ");
    const labels = liveFormatReferenceLabels();
    expect(labels.some((label) => label.span === expectedSpan)).toBe(true);
    expect(formatReferenceDriftFindings(markdown, labels)).toEqual([]);

    const drifted = removeFormatReferenceCodeSpan({
      markdown,
      label: { scope: "format-reference", span: expectedSpan },
    });
    expect(formatReferenceDriftFindings(drifted, labels)).toContain(
      expectedSpan,
    );
  });
});

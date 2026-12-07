import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pushBatchInProcess, recordedChapter } from "./support/chapter-plan.ts";
import {
  buildChapterBlock,
  buildDraftSection,
  createDraftAuditCli,
  draftAuditClosingDay,
  readPlanStems,
  runChapterPlanDraftInProcess,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import {
  firstStoreId,
  newStateHome,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import {
  approvedChapterPlainWith,
  briefPlain,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import {
  relationshipPersonNote,
  relationshipPersonTable,
} from "./support/relationship.ts";

const partyLinkedAda =
  "pk1_a873f72d1f1a3d55acf3e43245f212956e431f95e01bc9a48598af6472ed68f2";
const partyUnlinked =
  "pk1_f45ae0047c6e9360c91cdc6319c56484d43497684fa115446a9217741a94c7b2";
const partyBoundedAda =
  "pk1_1111111111111111111111111111111111111111111111111111111111111111";
const partyLinkedSam =
  "pk1_2222222222222222222222222222222222222222222222222222222222222222";

function sha256OfFile(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

async function setupLocatorAuditWiki() {
  const noteBriefPlain = briefPlain.replaceAll("2026-07", "2026-03");
  const briefFields = "claim evidence 1: chapter 2026-03; read 2026-04-02";
  const marchHeading = "2026-03 March · Spring beds cleared";
  const marchSummary =
    "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada";
  const marchPlain = approvedChapterPlainWith(marchHeading, marchSummary);

  const base = await writeRecordedBlocks([
    {
      key: "The story so far",
      plain: noteBriefPlain,
      appearance: "generated",
      fields: briefFields,
    },
    recordedChapter({
      key: "2026-03 March",
      heading: marchHeading,
      summaryLine: marchSummary,
      window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
      approved: "2026-04-02 by Ada",
      appearance: "approved",
    }),
  ]);

  writeFileSync(
    join(base.wiki, "wiki/people/sam.md"),
    relationshipPersonNote({
      title: "Sam Mercer",
      recordId: "person_sam",
    }),
    "utf8",
  );
  writeFileSync(
    join(base.wiki, "people-list.json"),
    `${JSON.stringify(
      {
        version: 1,
        rows: [
          { party: partyLinkedAda, record: "person_ada" },
          {
            party: partyBoundedAda,
            record: "person_ada",
            from: "2026-04-10T00:00:00Z",
            through: "2026-04-20T00:00:00Z",
          },
          { party: partyLinkedSam, record: "person_sam" },
        ],
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  const cli = createDraftAuditCli(base.stateHome);
  await pushBatchInProcess(cli, base.wiki, {
    version: 1,
    source: "chat",
    window: {
      from: "2026-02-01T00:00:00Z",
      through: "2026-05-01T00:00:00Z",
    },
    records: ["person_ada", "person_sam"],
    parties: [partyLinkedAda, partyUnlinked, partyBoundedAda, partyLinkedSam],
    items: [
      {
        id: "ada-april",
        kind: "interaction",
        record: "person_ada",
        channel: "direct",
        locator: "chat:ada-april",
        occurred: "2026-04-12T10:00:00Z",
      },
      {
        id: "ada-earlier",
        kind: "interaction",
        record: "person_ada",
        channel: "direct",
        locator: "chat:ada-earlier",
        occurred: "2026-03-10T10:00:00Z",
      },
      {
        id: "sam-april",
        kind: "interaction",
        record: "person_sam",
        channel: "direct",
        locator: "chat:sam-april",
        occurred: "2026-04-12T11:00:00Z",
      },
      {
        id: "party-ada-april",
        kind: "interaction",
        party: partyLinkedAda,
        channel: "direct",
        locator: "chat:party-ada-april",
        occurred: "2026-04-14T10:00:00Z",
      },
      {
        id: "party-ada-earlier",
        kind: "interaction",
        party: partyLinkedAda,
        channel: "direct",
        locator: "chat:party-ada-earlier",
        occurred: "2026-03-14T10:00:00Z",
      },
      {
        id: "party-unlinked-april",
        kind: "interaction",
        party: partyUnlinked,
        channel: "direct",
        locator: "chat:party-unlinked-april",
        occurred: "2026-04-15T10:00:00Z",
      },
      {
        id: "party-bounded-before",
        kind: "interaction",
        party: partyBoundedAda,
        channel: "direct",
        locator: "chat:party-bounded-before",
        occurred: "2026-04-09T23:59:59Z",
      },
      {
        id: "party-bounded-at-from",
        kind: "interaction",
        party: partyBoundedAda,
        channel: "direct",
        locator: "chat:party-bounded-at-from",
        occurred: "2026-04-10T00:00:00Z",
      },
      {
        id: "party-bounded-at-through",
        kind: "interaction",
        party: partyBoundedAda,
        channel: "direct",
        locator: "chat:party-bounded-at-through",
        occurred: "2026-04-20T00:00:00Z",
      },
      {
        id: "party-sam-april",
        kind: "interaction",
        party: partyLinkedSam,
        channel: "direct",
        locator: "chat:party-sam-april",
        occurred: "2026-04-16T10:00:00Z",
      },
    ],
  });

  const stems = await readPlanStems(cli, base.wiki);
  expect(stems.chapterKey).toBe("2026-04");
  return {
    wiki: base.wiki,
    stateHome: base.stateHome,
    cli,
    stems,
    noteBriefPlain,
    briefFields,
    marchPlain,
  };
}

describe("spec I check 4: locators", () => {
  test("each not-held case in the new chapter gives exactly one locator-not-held naming the claim's own draft line", async () => {
    const fixture = await setupLocatorAuditWiki();

    const notHeldCases: readonly {
      readonly label: string;
      readonly locator: string;
    }[] = [
      { label: "locator absent from store", locator: "chat:absent" },
      { label: "locator named for another record", locator: "chat:sam-april" },
      {
        label: "party key named by no people list row",
        locator: "chat:party-unlinked-april",
      },
      {
        label: "people list row does not cover event time (before from)",
        locator: "chat:party-bounded-before",
      },
      {
        label: "people list row does not cover event time (at through)",
        locator: "chat:party-bounded-at-through",
      },
      {
        label: "people list links party key to another record",
        locator: "chat:party-sam-april",
      },
    ];

    for (const testCase of notHeldCases) {
      const block = buildChapterBlock({
        heading: "2026-04 April · Seedlings planted",
        summaryLine: `${fixture.stems.summaryStem} · approved by Ada`,
        claims: [
          "- Observed: We met at the allotment gate.",
          "- Observed: We swapped seed packets by the shed.",
        ],
        provenanceLine: `${fixture.stems.provenanceStem}; claim evidence 1: chat:ada-april | 2: ${testCase.locator}; approved ${draftAuditClosingDay} by Ada`,
      });
      const draftPath = writeDraftFile(
        buildDraftSection([fixture.noteBriefPlain, block, fixture.marchPlain]),
      );

      const audit = await runChapterPlanDraftInProcess(
        fixture.cli,
        fixture.wiki,
        draftPath,
      );
      expect(audit.status, testCase.label).toBe("findings");
      expect(
        audit.findings.map(({ check, kind, line }) => ({ check, kind, line })),
        testCase.label,
      ).toEqual([{ check: "draft-audit", kind: "locator-not-held", line: 16 }]);
      expect(audit.findings[0]?.detail, testCase.label).toContain(
        testCase.locator,
      );
      expect(audit.findings[0]?.detail, testCase.label).toContain("Repair:");
    }
  });

  test("not-held locator in the map entry of a line added to The story so far gives locator-not-held naming the added brief line", async () => {
    const fixture = await setupLocatorAuditWiki();

    const briefWithAddedNotHeld = [
      fixture.noteBriefPlain,
      "- **Open loop:** Return the borrowed trowel next week.",
      "provenance: claim evidence 1: chapter 2026-03 | 2: chat:absent; read 2026-05-15",
    ].join("\n");
    const validAprilBlock = buildChapterBlock({
      heading: "2026-04 April · Seedlings planted",
      summaryLine: `${fixture.stems.summaryStem} · approved by Ada`,
      claims: ["- Observed: We met at the allotment gate."],
      provenanceLine: `${fixture.stems.provenanceStem}; claim evidence 1: chat:ada-april; approved ${draftAuditClosingDay} by Ada`,
    });
    const faultyDraftPath = writeDraftFile(
      buildDraftSection([
        briefWithAddedNotHeld,
        validAprilBlock,
        fixture.marchPlain,
      ]),
    );

    const faultyAudit = await runChapterPlanDraftInProcess(
      fixture.cli,
      fixture.wiki,
      faultyDraftPath,
    );
    expect(faultyAudit.status).toBe("findings");
    expect(
      faultyAudit.findings.map(({ check, kind, line }) => ({
        check,
        kind,
        line,
      })),
    ).toEqual([{ check: "draft-audit", kind: "locator-not-held", line: 10 }]);
    expect(faultyAudit.findings[0]?.detail).toContain("chat:absent");

    const briefWithAddedHeld = [
      fixture.noteBriefPlain,
      "- **Open loop:** Return the borrowed trowel next week.",
      "provenance: claim evidence 1: chapter 2026-03 | 2: chat:party-ada-april; read 2026-05-15",
    ].join("\n");
    const cleanDraftPath = writeDraftFile(
      buildDraftSection([
        briefWithAddedHeld,
        validAprilBlock,
        fixture.marchPlain,
      ]),
    );
    expect(
      await runChapterPlanDraftInProcess(
        fixture.cli,
        fixture.wiki,
        cleanDraftPath,
      ),
    ).toEqual({
      status: "awaiting-approval",
      findings: [],
    });
  });

  test("negative controls: held locators named for this record or linked by a covering row, from current or earlier windows, give zero findings", async () => {
    const fixture = await setupLocatorAuditWiki();

    const heldLocators = [
      "chat:ada-april",
      "chat:party-ada-april",
      "chat:ada-earlier",
      "chat:party-ada-earlier",
      "chat:party-bounded-at-from",
    ] as const;

    const block = buildChapterBlock({
      heading: "2026-04 April · Seedlings planted",
      summaryLine: `${fixture.stems.summaryStem} · approved by Ada`,
      claims: heldLocators.map(
        (_locator, index) =>
          `- Observed: Allotment check-in note ${String(index + 1)}.`,
      ),
      provenanceLine: `${fixture.stems.provenanceStem}; claim evidence ${heldLocators
        .map((locator, index) => `${String(index + 1)}: ${locator}`)
        .join(" | ")}; approved ${draftAuditClosingDay} by Ada`,
    });
    const draftPath = writeDraftFile(
      buildDraftSection([fixture.noteBriefPlain, block, fixture.marchPlain]),
    );

    expect(
      await runChapterPlanDraftInProcess(fixture.cli, fixture.wiki, draftPath),
    ).toEqual({
      status: "awaiting-approval",
      findings: [],
    });
  });

  test("generated class check: resolution kind and claim position matrix across held and not-held locators", async () => {
    const fixture = await setupLocatorAuditWiki();

    const matrix: readonly {
      readonly locator: string;
      readonly held: boolean;
    }[] = [
      { locator: "chat:ada-april", held: true },
      { locator: "chat:ada-earlier", held: true },
      { locator: "chat:party-ada-april", held: true },
      { locator: "chat:party-ada-earlier", held: true },
      { locator: "chat:party-bounded-at-from", held: true },
      { locator: "chat:absent", held: false },
      { locator: "chat:sam-april", held: false },
      { locator: "chat:party-unlinked-april", held: false },
      { locator: "chat:party-bounded-before", held: false },
      { locator: "chat:party-bounded-at-through", held: false },
      { locator: "chat:party-sam-april", held: false },
    ];

    for (const entry of matrix) {
      for (const claimPosition of [1, 2, 3] as const) {
        const evidenceByPosition = [1, 2, 3].map((pos) =>
          pos === claimPosition
            ? `${String(pos)}: ${entry.locator}`
            : `${String(pos)}: chat:ada-april`,
        );
        const block = buildChapterBlock({
          heading: "2026-04 April · Seedlings planted",
          summaryLine: `${fixture.stems.summaryStem} · approved by Ada`,
          claims: [
            "- Observed: First check-in line.",
            "- Observed: Second check-in line.",
            "- Observed: Third check-in line.",
          ],
          provenanceLine: `${fixture.stems.provenanceStem}; claim evidence ${evidenceByPosition.join(" | ")}; approved ${draftAuditClosingDay} by Ada`,
        });
        const draftPath = writeDraftFile(
          buildDraftSection([block, fixture.marchPlain]),
        );
        const audit = await runChapterPlanDraftInProcess(
          fixture.cli,
          fixture.wiki,
          draftPath,
        );
        const expectedLine = 10 + claimPosition;
        expect(
          audit.findings.map(({ check, kind, line }) => ({
            check,
            kind,
            line,
          })),
          `${entry.locator} at claim ${String(claimPosition)}`,
        ).toEqual(
          entry.held
            ? []
            : [
                {
                  check: "draft-audit",
                  kind: "locator-not-held",
                  line: expectedLine,
                },
              ],
        );
      }
    }
  });
});

describe("spec I check 8: no write with locators", () => {
  test("auditing a draft with held and not-held locators creates no store file, leaves clean store bytes unchanged, and writes no note", async () => {
    const emptyWiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {
        "wiki/people/ada.md": relationshipPersonNote({
          recordId: "person_ada",
        }),
      },
      extraFiles: {
        "item-store-id.json": `${JSON.stringify({ version: 1, storeId: firstStoreId })}\n`,
      },
    });
    const emptyStateHome = newStateHome();
    const emptyStorePath = storePathIn(emptyStateHome, firstStoreId);
    const emptyNotePath = join(emptyWiki, "wiki/people/ada.md");
    const emptyNoteHashBefore = sha256OfFile(emptyNotePath);

    const emptyCli = createDraftAuditCli(emptyStateHome);
    const emptyStems = await readPlanStems(emptyCli, emptyWiki);
    const emptyDraftPath = writeDraftFile(
      buildDraftSection([
        buildChapterBlock({
          heading: "2025-11 November · Quiet autumn catch-up",
          summaryLine: `${emptyStems.summaryStem} · approved by Ada`,
          claims: ["- Observed: We met near the park."],
          provenanceLine: `${emptyStems.provenanceStem}; claim evidence 1: chat:missing; approved ${draftAuditClosingDay} by Ada`,
        }),
      ]),
    );
    const emptyAudit = await runChapterPlanDraftInProcess(
      emptyCli,
      emptyWiki,
      emptyDraftPath,
    );
    expect(emptyAudit.status).toBe("findings");
    expect(
      emptyAudit.findings.map(({ check, kind, line }) => ({
        check,
        kind,
        line,
      })),
    ).toEqual([{ check: "draft-audit", kind: "locator-not-held", line: 11 }]);
    expect(existsSync(emptyStorePath)).toBe(false);
    expect(sha256OfFile(emptyNotePath)).toBe(emptyNoteHashBefore);

    const fixture = await setupLocatorAuditWiki();
    const cleanStorePath = storePathIn(fixture.stateHome, firstStoreId);
    const cleanNotePath = join(fixture.wiki, "wiki/people/ada-mercer.md");
    const storeHashBefore = sha256OfFile(cleanStorePath);
    const noteHashBefore = sha256OfFile(cleanNotePath);

    const mixedDraftPath = writeDraftFile(
      buildDraftSection([
        fixture.noteBriefPlain,
        buildChapterBlock({
          heading: "2026-04 April · Seedlings planted",
          summaryLine: `${fixture.stems.summaryStem} · approved by Ada`,
          claims: [
            "- Observed: We met at the allotment gate.",
            "- Observed: We planned a May visit.",
          ],
          provenanceLine: `${fixture.stems.provenanceStem}; claim evidence 1: chat:ada-april | 2: chat:missing; approved ${draftAuditClosingDay} by Ada`,
        }),
        fixture.marchPlain,
      ]),
    );
    const mixedAudit = await runChapterPlanDraftInProcess(
      fixture.cli,
      fixture.wiki,
      mixedDraftPath,
    );
    expect(mixedAudit.status).toBe("findings");
    expect(
      mixedAudit.findings.map(({ check, kind, line }) => ({
        check,
        kind,
        line,
      })),
    ).toEqual([{ check: "draft-audit", kind: "locator-not-held", line: 16 }]);
    expect(sha256OfFile(cleanStorePath)).toBe(storeHashBefore);
    expect(sha256OfFile(cleanNotePath)).toBe(noteHashBefore);
  });
});

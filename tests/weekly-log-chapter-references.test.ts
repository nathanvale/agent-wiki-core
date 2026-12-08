import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { pushBatchInProcess } from "./support/chapter-plan.ts";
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
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  approvedChapterPlainWith,
  blockPutArgv,
  briefPlain,
  chapterFields,
  recordedRelationshipWiki,
  singleClaimApprovedChapterPlain,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import {
  defaultCombinedRelationshipSettings,
  defaultRelationshipSettings,
  relationshipPersonNote,
  relationshipPersonTable,
} from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

const validHeader =
  "id\tdate\tweek\trecord\tkind\twhat\tevent\tevidence\trefs\tarchetype\tlevel\tseal";

function writeLogFiles(
  wiki: string,
  files: Readonly<Record<string, string>>,
): void {
  const folder = join(wiki, "weekly-log");
  mkdirSync(folder, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(folder, name), content);
  }
}

function q3ChapterFields(claimEvidence: string): string {
  return chapterFields({
    window: "2026-07-01 to 2026-09-30 Europe/Lisbon",
    counted: "12 texts",
    writtenEpisodes: "2",
    otherEpisodes: "0",
    reflections: "0",
    claimEvidence,
    approved: "2026-10-03 by Ada",
  });
}

async function setupSealedChapterWiki(claimEvidence: string) {
  const wiki = recordedRelationshipWiki({ relationship: "" });
  const stateHome = newStateHome();
  const cli = fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: defaultCombinedRelationshipSettings,
  });
  const put = await cli.inProcess(
    blockPutArgv(wiki, {
      key: "2026-07 Q3 Jul to Sep",
      plain: singleClaimApprovedChapterPlain,
      appearance: "approved",
      fields: q3ChapterFields(claimEvidence),
    }),
  );
  expect(put.kind).toBe("envelope");
  if (put.kind !== "envelope") {
    throw new Error("Expected envelope from fixture-block put.");
  }
  expect(put.exitCode).toBe(0);
  return { wiki, cli, stateHome };
}

async function setupBriefAndChapterWiki(
  briefEvidence: string,
  chapterEvidence = "1: chat:msg-1",
) {
  const setup = await writeRecordedBlocks([
    {
      key: "The story so far",
      plain: briefPlain,
      appearance: "generated",
      fields: `claim evidence ${briefEvidence}`,
    },
    {
      key: "2026-07 Q3 Jul to Sep",
      plain: singleClaimApprovedChapterPlain,
      appearance: "approved",
      fields: q3ChapterFields(chapterEvidence),
    },
  ]);
  const cli = fixtureWiki({
    environment: { XDG_STATE_HOME: setup.stateHome },
    ingestion: true,
    relationship: defaultCombinedRelationshipSettings,
  });
  return { ...setup, cli };
}

function writeBenNote(wiki: string): void {
  writeFileSync(
    join(wiki, "wiki/people/ben-okafor.md"),
    relationshipPersonNote({ recordId: "person_ben_okafor" }).replaceAll(
      "Ada Mercer",
      "Ben Okafor",
    ),
  );
}

async function checkFindingsFor(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
) {
  const outcome = await cli.inProcess(["family", "check", "--wiki", wiki]);
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") throw new Error("Expected envelope.");
  expect(outcome.exitCode).toBe(0);
  return readFamilyCheckFindings(outcome.envelope.result.data);
}

describe("weekly-log multi-year valid log and chapter log <id> references", () => {
  test("valid multi-year log across 2025.tsv and 2026.tsv passes with zero findings", async () => {
    const wiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {
        "wiki/people/ada-mercer.md": relationshipPersonNote({
          recordId: "person_ada_mercer",
        }),
      },
    });
    writeLogFiles(wiki, {
      "2025.tsv":
        [
          validHeader,
          "L1\t2025-11-10\t2025-W46\tperson_ada_mercer\tbooking\tBooked ferry to Lisbon for March.\t2026-03-14\tmail:m-10\t-\t-\tnormal\t-",
          "L2\t2025-12-02\t2025-W49\tperson_ada_mercer\ttrip\tPlanned coastal walking trip.\t2026-04-02..2026-04-06\tchat:c-20\t-\t-\tnormal\t-",
        ].join("\n") + "\n",
      "2026.tsv":
        [
          validHeader,
          "L3\t2025-12-18\t2025-W51\tperson_ada_mercer\tcorrection\tFerry sails on March fifteenth instead.\t2026-03-15\tmail:m-11\tL1\t-\tnormal\t-",
          "L4\t2026-01-12\t2026-W03\tperson_ada_mercer\tplan\tAgreed to revisit the garden schedule.\t2026-02\tchat:c-21\t-\t-\thigh\t-",
        ].join("\n") + "\n",
    });

    const cli = fixtureWiki({
      environment: {},
      ingestion: false,
      relationship: defaultRelationshipSettings,
    });
    expect(await checkFindingsFor(cli, wiki)).toEqual([]);
  });

  test("sealed approved chapter citing log L1 passes; missing log L99 and other-record log L2 fail", async () => {
    const validSetup = await setupSealedChapterWiki("1: log L1");
    writeLogFiles(validSetup.wiki, {
      "2026.tsv":
        [
          validHeader,
          "L1\t2026-07-12\t2026-W28\tperson_ada\tinteraction\tCleared the north garden bed together.\t-\tchat:msg-1\t-\t-\tnormal\t-",
        ].join("\n") + "\n",
    });
    expect(await checkFindingsFor(validSetup.cli, validSetup.wiki)).toEqual([]);

    const noFolderSetup = await setupSealedChapterWiki("1: log L99");
    expect(
      await checkFindingsFor(noFolderSetup.cli, noFolderSetup.wiki),
    ).toEqual([
      {
        path: "wiki/people/ada-mercer.md",
        check: "relationship",
        kind: "evidence-log-missing",
        detail:
          'Chapter "2026-07 Q3 Jul to Sep · A summer of small repairs" claim 1 cites "log L99", which does not match any weekly log row.',
      },
    ]);

    const otherRecordSetup = await setupSealedChapterWiki("1: log L2");
    writeBenNote(otherRecordSetup.wiki);
    writeLogFiles(otherRecordSetup.wiki, {
      "2026.tsv":
        [
          validHeader,
          "L1\t2026-07-12\t2026-W28\tperson_ada\tinteraction\tCleared the north garden bed together.\t-\tchat:msg-1\t-\t-\tnormal\t-",
          "L2\t2026-07-15\t2026-W29\tperson_ben_okafor\tinteraction\tDiscussed compost bin repairs.\t-\tchat:msg-2\t-\t-\tnormal\t-",
        ].join("\n") + "\n",
    });
    expect(
      await checkFindingsFor(otherRecordSetup.cli, otherRecordSetup.wiki),
    ).toEqual([
      {
        path: "wiki/people/ada-mercer.md",
        check: "relationship",
        kind: "evidence-log-other-record",
        detail:
          'Chapter "2026-07 Q3 Jul to Sep · A summer of small repairs" claim 1 cites "log L2", which belongs to record "person_ben_okafor", not "person_ada".',
      },
    ]);

    const unterminatedSetup = await setupSealedChapterWiki("1: log L2");
    writeLogFiles(unterminatedSetup.wiki, {
      "2026.tsv": [
        validHeader,
        "L1\t2026-07-12\t2026-W28\tperson_ada\tinteraction\tCleared the north garden bed together.\t-\tchat:msg-1\t-\t-\tnormal\t-",
        "L2\t2026-07-15\t2026-W29\tperson_ada\tinteraction\tRepaired the watering can.\t-\tchat:msg-2\t-\t-\tnormal\t-",
      ].join("\n"),
    });
    expect(
      (
        await checkFindingsFor(unterminatedSetup.cli, unterminatedSetup.wiki)
      ).map((finding) => finding.kind),
    ).toEqual(["evidence-log-missing", "log-file-shape"]);
  });

  test("weekly log row citing existing chapter YYYY-MM passes; missing chapter YYYY-MM reports log-evidence-chapter-missing", async () => {
    const validSetup = await setupSealedChapterWiki("1: chat:msg-1");
    writeLogFiles(validSetup.wiki, {
      "2026.tsv":
        [
          validHeader,
          "L1\t2026-07-12\t2026-W28\tperson_ada\tinteraction\tCleared the north garden bed together.\t-\tchapter 2026-07\t-\t-\tnormal\t-",
        ].join("\n") + "\n",
    });
    expect(await checkFindingsFor(validSetup.cli, validSetup.wiki)).toEqual([]);

    const missingChapterSetup = await setupSealedChapterWiki("1: chat:msg-1");
    writeLogFiles(missingChapterSetup.wiki, {
      "2026.tsv":
        [
          validHeader,
          "L1\t2026-07-12\t2026-W28\tperson_ada\tinteraction\tCleared the north garden bed together.\t-\tchapter 2026-06\t-\t-\tnormal\t-",
        ].join("\n") + "\n",
    });
    expect(
      await checkFindingsFor(missingChapterSetup.cli, missingChapterSetup.wiki),
    ).toEqual([
      {
        path: "weekly-log/2026.tsv",
        check: "weekly-log",
        kind: "log-evidence-chapter-missing",
        detail:
          'weekly-log/2026.tsv:2: Chapter reference "chapter 2026-06" does not match any chapter in record "person_ada".',
      },
    ]);
  });

  test("brief line citing valid log L1 passes; missing log L99 and other-record log L2 report read-model findings", async () => {
    const runBriefCase = async (
      claimEvidence: string,
      logRows: readonly string[],
    ) => {
      const setup = await setupBriefAndChapterWiki(claimEvidence);
      writeBenNote(setup.wiki);
      if (logRows.length > 0) {
        writeLogFiles(setup.wiki, {
          "2026.tsv": `${[validHeader, ...logRows].join("\n")}\n`,
        });
      }
      return checkFindingsFor(setup.cli, setup.wiki);
    };

    const twoRows = [
      "L1\t2026-07-12\t2026-W28\tperson_ada\tinteraction\tCleared the north garden bed together.\t-\tchat:msg-1\t-\t-\tnormal\t-",
      "L2\t2026-07-15\t2026-W29\tperson_ben_okafor\tinteraction\tDiscussed compost bin repairs.\t-\tchat:msg-2\t-\t-\tnormal\t-",
    ];

    expect(await runBriefCase("1: log L1", twoRows)).toEqual([]);
    expect(await runBriefCase("1: log L99", twoRows)).toEqual([
      {
        path: "wiki/people/ada-mercer.md",
        check: "relationship",
        kind: "read-model-log-missing",
        detail:
          'Brief line 1 cites "log L99", which does not match any weekly log row.',
      },
    ]);
    expect(await runBriefCase("1: log L2", twoRows)).toEqual([
      {
        path: "wiki/people/ada-mercer.md",
        check: "relationship",
        kind: "read-model-log-other-record",
        detail:
          'Brief line 1 cites "log L2", which belongs to record "person_ben_okafor", not "person_ada".',
      },
    ]);
  });

  test("draft chapter audited via chapter plan --draft validates log <id> citations", async () => {
    const marchHeading = "2026-03 March · Spring beds cleared";
    const marchSummary =
      "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada";
    const base = await writeRecordedBlocks([
      {
        key: "2026-03 March",
        plain: approvedChapterPlainWith(marchHeading, marchSummary),
        appearance: "approved",
        fields: chapterFields({
          window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
          counted: "12 texts",
          writtenEpisodes: "2",
          otherEpisodes: "0",
          reflections: "0",
          approved: "2026-04-02 by Ada",
        }),
      },
    ]);
    writeBenNote(base.wiki);
    writeLogFiles(base.wiki, {
      "2026.tsv":
        [
          validHeader,
          "L1\t2026-04-08\t2026-W15\tperson_ada\tinteraction\tPlanted beans along the south fence.\t-\tchat:april-1\t-\t-\tnormal\t-",
          "L2\t2026-04-09\t2026-W15\tperson_ben_okafor\tinteraction\tRepaired the gate latch.\t-\tchat:april-2\t-\t-\tnormal\t-",
        ].join("\n") + "\n",
    });

    const cli = createDraftAuditCli(base.stateHome);
    await pushBatchInProcess(cli, base.wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-04-01T00:00:00+01:00",
        through: "2026-05-01T00:00:00+01:00",
      },
      records: ["person_ada"],
      items: [
        {
          id: "april-1",
          kind: "interaction",
          record: "person_ada",
          channel: "direct",
          locator: "chat:april-1",
          occurred: "2026-04-08T10:00:00+01:00",
        },
      ],
    });
    const stems = await readPlanStems(cli, base.wiki);

    const makeDraft = (claimEvidence: string) =>
      buildDraftSection([
        buildChapterBlock({
          heading: "2026-04 April · South fence planted",
          summaryLine: `${stems.summaryStem} · approved by Ada`,
          claims: ["- Observed: Planted beans along the south fence."],
          provenanceLine: `${stems.provenanceStem}; claim evidence ${claimEvidence}; approved ${draftAuditClosingDay} by Ada`,
        }),
        buildChapterBlock({
          heading: marchHeading,
          summaryLine: marchSummary,
          claims: [
            "- Observed: We met twice for coffee after the August mix-up.",
          ],
        }),
      ]);

    const passPath = writeDraftFile(makeDraft("1: log L1"), "valid.md");
    const passDraft = await runChapterPlanDraftInProcess(
      cli,
      base.wiki,
      passPath,
    );
    expect(passDraft.findings).toEqual([]);
    expect(passDraft.status).toBe("awaiting-approval");

    const missingPath = writeDraftFile(makeDraft("1: log L99"), "missing.md");
    const missingDraft = await runChapterPlanDraftInProcess(
      cli,
      base.wiki,
      missingPath,
    );
    expect(
      missingDraft.findings.map((finding) => ({
        kind: finding.kind,
        detail: finding.detail,
      })),
    ).toContainEqual({
      kind: "evidence-log-missing",
      detail:
        'Chapter "2026-04 April · South fence planted" claim 1 cites "log L99", which does not match any weekly log row.',
    });

    const otherPath = writeDraftFile(makeDraft("1: log L2"), "other.md");
    const otherDraft = await runChapterPlanDraftInProcess(
      cli,
      base.wiki,
      otherPath,
    );
    expect(
      otherDraft.findings.map((finding) => ({
        kind: finding.kind,
        detail: finding.detail,
      })),
    ).toContainEqual({
      kind: "evidence-log-other-record",
      detail:
        'Chapter "2026-04 April · South fence planted" claim 1 cites "log L2", which belongs to record "person_ben_okafor", not "person_ada".',
    });

    writeLogFiles(base.wiki, {
      "2026.tsv":
        [
          validHeader,
          "L1\t2026-04-08\t2026-W15\tperson_ada\tinteraction\tPlanted beans along the south fence.\t-\tchat:april-1\t-\t-\tnormal\t-",
          "L1\t2026-04-09\t2026-W15\tperson_ada\tinteraction\tDuplicate row ID.\t-\tchat:april-1\t-\t-\tnormal\t-",
        ].join("\n") + "\n",
    });
    const invalidLogDraft = await runChapterPlanDraftInProcess(
      cli,
      base.wiki,
      passPath,
    );
    expect(invalidLogDraft.status).toBe("findings");
    expect(
      invalidLogDraft.findings.some(
        (finding) => finding.kind === "evidence-log-missing",
      ),
    ).toBe(false);
    const invalidLogFinding = invalidLogDraft.findings.find(
      (finding) => finding.kind === "weekly-log-invalid",
    );
    expect(invalidLogFinding?.detail).toContain("weekly-log/2026.tsv:3:");
    expect(invalidLogFinding?.detail).toContain("Repair:");

    writeFileSync(
      join(base.wiki, "weekly-log/2026.tsv"),
      Buffer.from([0xff, 0xfe, 0x0a]),
    );
    const unreadableLogDraft = await runChapterPlanDraftInProcess(
      cli,
      base.wiki,
      passPath,
    );
    expect(unreadableLogDraft.status).toBe("findings");
    expect(
      unreadableLogDraft.findings.some(
        (finding) => finding.kind === "evidence-log-missing",
      ),
    ).toBe(false);
    const unreadableLogFinding = unreadableLogDraft.findings.find(
      (finding) => finding.kind === "weekly-log-unreadable",
    );
    expect(unreadableLogFinding?.detail).toContain("weekly-log/2026.tsv:1:");
    expect(unreadableLogFinding?.detail).toContain("Repair:");
  });

  test("sealed approved chapter in family excluded from ingestion.families validates log <id> citations", async () => {
    const setup = await setupSealedChapterWiki("1: log L99");
    const restrictedCli = fixtureWiki({
      environment: { XDG_STATE_HOME: setup.stateHome },
      ingestion: true,
      ingestionFamilies: ["project"],
      relationship: defaultCombinedRelationshipSettings,
    });
    expect(await checkFindingsFor(restrictedCli, setup.wiki)).toEqual([
      {
        path: "wiki/people/ada-mercer.md",
        check: "relationship",
        kind: "evidence-log-missing",
        detail:
          'Chapter "2026-07 Q3 Jul to Sep · A summer of small repairs" claim 1 cites "log L99", which does not match any weekly log row.',
      },
    ]);
  });

  test("unreadable weekly log emits only log-unreadable without false log-reference findings", async () => {
    const setup = await setupBriefAndChapterWiki("1: log L1", "1: log L1");
    writeLogFiles(setup.wiki, {
      "2026.tsv": `${validHeader}\nL1\t2026-07-12\t2026-W28\tperson_ada\tinteraction\tCleared the north garden bed together.\t-\tchat:msg-1\t-\t-\tnormal\t-\n`,
      "notes.txt": "stray note\n",
    });

    const unreadableFindings = await checkFindingsFor(setup.cli, setup.wiki);
    expect(unreadableFindings.map((finding) => finding.kind)).toEqual([
      "log-unreadable",
    ]);

    rmSync(join(setup.wiki, "weekly-log", "notes.txt"));
    expect(await checkFindingsFor(setup.cli, setup.wiki)).toEqual([]);

    rmSync(join(setup.wiki, "weekly-log"), { recursive: true, force: true });
    expect(
      (await checkFindingsFor(setup.cli, setup.wiki)).map(
        (finding) => finding.kind,
      ),
    ).toEqual(["read-model-log-missing", "evidence-log-missing"]);
  });
});

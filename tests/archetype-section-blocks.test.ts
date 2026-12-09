import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  plansHeader,
  plansHeading,
} from "../src/relationship/fact-tables/plans/rules.ts";
import {
  standingFactsHeader,
  standingFactsHeading,
} from "../src/relationship/fact-tables/rules.ts";
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  buildChapterBlock,
  buildDraftSection,
  readPlanStems,
  runChapterPlanDraftInProcess,
  writeDraftFile,
} from "./support/draft-audit.ts";
import {
  approvedChapterPlain,
  blockPutArgv,
  chapterFields,
  draftChapterPlain,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

const fixedClock = "2026-07-02T10:00:00Z";
const closingDay = "2026-07-02";

const sharedSection = {
  id: "shared-ledger",
  title: "Shared ledger",
  columns: ["Item", "Last checked"],
};

const alphaBetaTableJson = JSON.stringify({
  formatVersion: 1,
  archetypes: {
    alpha: {
      version: 1,
      about: "First test archetype.",
      privacyLevel: "normal",
      sections: [
        sharedSection,
        {
          id: "alpha-notes",
          title: "Alpha notes",
          columns: ["Topic", "Rhythm"],
        },
      ],
      kinds: [],
      questions: ["What shifted in alpha?"],
    },
    beta: {
      version: 1,
      about: "Second test archetype.",
      privacyLevel: "normal",
      sections: [
        sharedSection,
        {
          id: "beta-notes",
          title: "Beta notes",
          columns: ["Practice", "Status"],
        },
      ],
      kinds: [],
      questions: ["What shifted in beta?"],
    },
    gamma: {
      version: 1,
      about: "Uncomposed test archetype.",
      privacyLevel: "normal",
      sections: [
        {
          id: "gamma-notes",
          title: "Gamma notes",
          columns: ["Signal", "Note"],
        },
      ],
      kinds: [],
      questions: [],
    },
  },
});

const cleanBriefPlain =
  "### The story so far\n\n- **Next:** Walk at the park on Saturday morning.";
const standingPlain = `### ${standingFactsHeading}\n\n| ${standingFactsHeader.join(" | ")} |\n| --- | --- | --- | --- |\n| Dog | Pip | 2024 | 2026-04-01 |`;
const plansPlain = `### ${plansHeading}\n\n| ${plansHeader.join(" | ")} |\n| --- | --- | --- |\n| Walk the dog | 2026-04-01 | open |`;
const sharedBoxPlain =
  "### Shared ledger\n\n| Item | Last checked | Evidence |\n| --- | --- | --- |\n| Hedge trim | 2026-04-10 | log L1 |";
const alphaBoxPlain =
  "### Alpha notes\n\n| Topic | Rhythm | Evidence |\n| --- | --- | --- |\n| Sunday walk | weekly | log L1 |";
const betaBoxPlain =
  "### Beta notes\n\n| Practice | Status | Evidence |\n| --- | --- | --- |\n| Check-in | steady | chapter 2026-07 |";
const gammaBoxPlain =
  "### Gamma notes\n\n| Signal | Note | Evidence |\n| --- | --- | --- |\n| Quiet week | steady | log L1 |";

function makeCli(stateHome: string) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "quarterly",
      clock: () => new Date(fixedClock),
    },
  });
}

function setArchetypesHeader(wiki: string, names: readonly string[]): void {
  const notePath = join(wiki, "wiki/people/ada-mercer.md");
  const noteText = readFileSync(notePath, "utf8");
  const block = names.map((name) => `  - ${name}`).join("\n");
  writeFileSync(
    notePath,
    noteText.replace(
      'record_id: "person_ada"\n',
      `record_id: "person_ada"\narchetypes:\n${block}\n`,
    ),
    "utf8",
  );
}

function writeValidWeeklyLog(wiki: string): void {
  const folder = join(wiki, "weekly-log");
  mkdirSync(folder, { recursive: true });
  const rows = [
    "L1\t2026-04-10\t2026-W15\tperson_ada\tinteraction\tTrimmed the shared hedge together.\t2026-04-10\tmail:note-1\t-\t-\tnormal\t-",
    "L2\t2026-04-10\t2026-W15\tperson_other\tinteraction\tChecked in with another person.\t2026-04-10\tmail:note-2\t-\t-\tnormal\t-",
  ];
  writeFileSync(
    join(folder, "2026.tsv"),
    `${[weeklyLogHeader, ...rows].join("\n")}\n`,
    "utf8",
  );
}

type BlockSeed = {
  readonly key: string;
  readonly plain: string;
  readonly fields: string;
};

async function setupArchetypeWiki(input: {
  readonly archetypes?: readonly string[];
  readonly includeTable?: boolean;
  readonly blocks: readonly BlockSeed[];
}) {
  const { wiki, stateHome } = await writeRecordedBlocks([]);
  if (input.includeTable !== false) {
    writeFileSync(join(wiki, "archetypes.json"), alphaBetaTableJson, "utf8");
  }
  if (input.archetypes !== undefined && input.archetypes.length > 0) {
    setArchetypesHeader(wiki, input.archetypes);
  }
  writeValidWeeklyLog(wiki);
  const cli = makeCli(stateHome);
  for (const block of input.blocks) {
    const put = await cli.inProcess(
      blockPutArgv(wiki, {
        key: block.key,
        plain: block.plain,
        appearance: "command",
        fields: block.fields,
      }),
    );
    expect(put.kind).toBe("envelope");
  }
  return { wiki, stateHome, cli };
}

async function runFamilyCheckKinds(
  cli: ReturnType<typeof makeCli>,
  wiki: string,
) {
  const res = await cli.inProcess(["family", "check", "--wiki", wiki]);
  expect(res.kind).toBe("envelope");
  if (res.kind !== "envelope") throw new Error("Expected envelope");
  const findings = readFamilyCheckFindings(res.envelope.result.data);
  return {
    findings,
    relationshipFindings: findings.filter(
      (item) => item.check === "relationship",
    ),
  };
}

async function auditDraftBlocks(
  cli: ReturnType<typeof makeCli>,
  wiki: string,
  extraBlocks: readonly string[],
) {
  const stems = await readPlanStems(cli, wiki);
  const chapter = buildChapterBlock({
    heading: `${stems.chapterKey} Q4 Oct to Dec · Quiet quarter`,
    summaryLine: `${stems.summaryStem} · approved by Ada`,
    claims: ["- Observed: Checked in once during the quarter."],
    provenanceLine: `${stems.provenanceStem}; claim evidence 1: log L1; approved ${closingDay} by Ada`,
  });
  const draftPath = writeDraftFile(
    buildDraftSection([
      `${cleanBriefPlain}\nprovenance: claim evidence 1: log L1`,
      ...extraBlocks,
      chapter,
    ]),
  );
  return runChapterPlanDraftInProcess(cli, wiki, draftPath);
}

const briefSeed: BlockSeed = {
  key: "The story so far",
  plain: cleanBriefPlain,
  fields: "claim evidence 1: log L1",
};
const standingSeed: BlockSeed = {
  key: standingFactsHeading,
  plain: standingPlain,
  fields: "row 1: group=people-and-animals; known-by=said; evidence=log L1",
};
const plansSeed: BlockSeed = {
  key: plansHeading,
  plain: plansPlain,
  fields: "row 1: evidence=log L1",
};
const baseBlocks: readonly BlockSeed[] = [briefSeed, standingSeed, plansSeed];

function boxSeed(key: string, plain: string): BlockSeed {
  return { key, plain, fields: "claim evidence none" };
}

const baseDraftTables = [
  `${standingPlain}\nprovenance: row 1: group=people-and-animals; known-by=said; evidence=log L1`,
  `${plansPlain}\nprovenance: row 1: evidence=log L1`,
] as const;

describe("spec L ticket 4: composed archetype section blocks in family check and draft-audit", () => {
  test("valid [alpha, beta] blocks in composed order with shared block once at first position pass both checks", async () => {
    const { wiki, cli } = await setupArchetypeWiki({
      archetypes: ["alpha", "beta"],
      blocks: [
        ...baseBlocks,
        boxSeed("Shared ledger", sharedBoxPlain),
        boxSeed("Alpha notes", alphaBoxPlain),
        boxSeed("Beta notes", betaBoxPlain),
      ],
    });

    const check = await runFamilyCheckKinds(cli, wiki);
    expect(check.relationshipFindings).toEqual([]);

    const draft = await auditDraftBlocks(cli, wiki, [
      ...baseDraftTables,
      sharedBoxPlain,
      alphaBoxPlain,
      betaBoxPlain,
    ]);
    expect(draft.findings).toEqual([]);
    expect(draft.status).toBe("awaiting-approval");
  });

  test("positive control: swapping header to [beta, alpha] requires Beta notes before Alpha notes", async () => {
    const valid = await setupArchetypeWiki({
      archetypes: ["beta", "alpha"],
      blocks: [
        ...baseBlocks,
        boxSeed("Shared ledger", sharedBoxPlain),
        boxSeed("Beta notes", betaBoxPlain),
        boxSeed("Alpha notes", alphaBoxPlain),
      ],
    });
    const validCheck = await runFamilyCheckKinds(valid.cli, valid.wiki);
    expect(validCheck.relationshipFindings).toEqual([]);

    const swapped = await setupArchetypeWiki({
      archetypes: ["beta", "alpha"],
      blocks: [
        ...baseBlocks,
        boxSeed("Shared ledger", sharedBoxPlain),
        boxSeed("Alpha notes", alphaBoxPlain),
        boxSeed("Beta notes", betaBoxPlain),
      ],
    });
    const swappedCheck = await runFamilyCheckKinds(swapped.cli, swapped.wiki);
    expect(swappedCheck.relationshipFindings.map((f) => f.kind)).toEqual([
      "shape-block-order",
    ]);

    const draft = await auditDraftBlocks(valid.cli, valid.wiki, [
      ...baseDraftTables,
      sharedBoxPlain,
      alphaBoxPlain,
      betaBoxPlain,
    ]);
    expect(draft.status).toBe("findings");
    expect(draft.findings.map((f) => f.kind)).toEqual(["shape-block-order"]);
  });

  test("rejects block from an uncomposed archetype in both family check and draft-audit", async () => {
    const { wiki, cli } = await setupArchetypeWiki({
      archetypes: ["alpha", "beta"],
      blocks: [...baseBlocks, boxSeed("Gamma notes", gammaBoxPlain)],
    });
    const check = await runFamilyCheckKinds(cli, wiki);
    expect(check.relationshipFindings.map((f) => f.kind)).toContain(
      "shape-unknown-heading",
    );

    const clean = await setupArchetypeWiki({
      archetypes: ["alpha", "beta"],
      blocks: baseBlocks,
    });
    const draft = await auditDraftBlocks(clean.cli, clean.wiki, [
      ...baseDraftTables,
      gammaBoxPlain,
    ]);
    expect(draft.status).toBe("findings");
    expect(draft.findings.map((f) => f.kind)).toContain(
      "shape-unknown-heading",
    );
  });

  test("rejects block before Standing facts or Plans and block after draft or approved chapter", async () => {
    const beforePlans = await setupArchetypeWiki({
      archetypes: ["alpha"],
      blocks: [
        briefSeed,
        boxSeed("Shared ledger", sharedBoxPlain),
        standingSeed,
        plansSeed,
      ],
    });
    const beforeCheck = await runFamilyCheckKinds(
      beforePlans.cli,
      beforePlans.wiki,
    );
    expect(beforeCheck.relationshipFindings.map((f) => f.kind)).toEqual([
      "shape-block-order",
    ]);

    const twoBefore = await setupArchetypeWiki({
      archetypes: ["alpha"],
      blocks: [
        briefSeed,
        boxSeed("Shared ledger", sharedBoxPlain),
        boxSeed("Alpha notes", alphaBoxPlain),
        standingSeed,
        plansSeed,
      ],
    });
    expect(
      (
        await runFamilyCheckKinds(twoBefore.cli, twoBefore.wiki)
      ).relationshipFindings.map((f) => f.kind),
    ).toEqual(["shape-block-order", "shape-block-order"]);

    const afterDraft = await setupArchetypeWiki({
      archetypes: ["alpha"],
      blocks: [
        ...baseBlocks,
        {
          key: "2026-10 Q4 Oct to Dec",
          plain: draftChapterPlain,
          fields: chapterFields({
            window: "2026-10-01..2026-11-20",
            counted: "42 texts, 10 emails",
            approved: null,
            claimEvidence: "1: mail:msg-1",
          }),
        },
        boxSeed("Shared ledger", sharedBoxPlain),
      ],
    });
    const afterDraftKinds = (
      await runFamilyCheckKinds(afterDraft.cli, afterDraft.wiki)
    ).relationshipFindings
      .filter((f) => f.kind === "shape-block-order")
      .map((f) => f.kind);
    expect(afterDraftKinds).toEqual(["shape-block-order"]);

    const afterApproved = await setupArchetypeWiki({
      archetypes: ["alpha"],
      blocks: [
        ...baseBlocks,
        {
          key: "2026-07 Q3 Jul to Sep",
          plain: approvedChapterPlain,
          fields: chapterFields({
            claimEvidence: "1: mail:msg-1 | 2: mail:msg-2 | 3: mail:msg-3",
          }),
        },
        boxSeed("Shared ledger", sharedBoxPlain),
      ],
    });
    const afterApprovedKinds = (
      await runFamilyCheckKinds(afterApproved.cli, afterApproved.wiki)
    ).relationshipFindings
      .filter((f) => f.kind === "shape-block-order")
      .map((f) => f.kind);
    expect(afterApprovedKinds).toEqual(["shape-block-order"]);
  });

  test("rejects duplicate composed block and missing trailing Evidence column", async () => {
    const missingEvidenceHeader = [
      "### Shared ledger",
      "",
      "| Item | Last checked |",
      "| --- | --- |",
      "| Hedge trim | 2026-04-10 |",
    ].join("\n");

    const { wiki, cli } = await setupArchetypeWiki({
      archetypes: ["alpha"],
      blocks: [...baseBlocks, boxSeed("Shared ledger", missingEvidenceHeader)],
    });
    const headerCheck = await runFamilyCheckKinds(cli, wiki);
    expect(headerCheck.relationshipFindings.map((f) => f.kind)).toEqual([
      "fact-table-header",
      "fact-row-shape",
    ]);

    const clean = await setupArchetypeWiki({
      archetypes: ["alpha"],
      blocks: baseBlocks,
    });
    const dupDraft = await auditDraftBlocks(clean.cli, clean.wiki, [
      ...baseDraftTables,
      sharedBoxPlain,
      sharedBoxPlain,
    ]);
    expect(dupDraft.status).toBe("findings");
    expect(dupDraft.findings.map((f) => f.kind)).toEqual(["shape-block-order"]);
  });

  test("refuses contact values without echoing private values and validates evidence citations", async () => {
    const privateEmail = "secret-neighbour@example.test";
    const privatePhone = "+61 400 987 654";
    const badRowsBox = [
      "### Shared ledger",
      "",
      "| Item | Last checked | Evidence |",
      "| --- | --- | --- |",
      `| Call ${privatePhone} | 2026-04-10 | log L1 |`,
      `| Gate key | 2026-04-10 | ${privateEmail} |`,
      "| Missing evidence | 2026-04-10 | - |",
      "| Bad log | 2026-04-10 | log L99 |",
      "| Wrong record log | 2026-04-10 | log L2 |",
      "| Undeclared source | 2026-04-10 | fax:99 |",
      "| Bad row shape | 2026-04-10 |",
    ].join("\n");

    const { wiki, cli } = await setupArchetypeWiki({
      archetypes: ["alpha"],
      blocks: [...baseBlocks, boxSeed("Shared ledger", badRowsBox)],
    });
    const check = await runFamilyCheckKinds(cli, wiki);
    const kinds = check.relationshipFindings.map((f) => f.kind);
    const combinedDetails = check.relationshipFindings
      .map((f) => f.detail)
      .join("\n");

    expect(kinds).toEqual([
      "fact-contact-value",
      "fact-contact-value",
      "fact-evidence-empty",
      "evidence-log-missing",
      "evidence-log-other-record",
      "evidence-undeclared-source",
      "fact-row-shape",
    ]);
    expect(combinedDetails).not.toContain(privateEmail);
    expect(combinedDetails).not.toContain(privatePhone);
  });

  test("wiki without archetypes.json keeps existing unknown-heading behavior", async () => {
    const { wiki, cli } = await setupArchetypeWiki({
      includeTable: false,
      blocks: [...baseBlocks, boxSeed("Shared ledger", sharedBoxPlain)],
    });
    const check = await runFamilyCheckKinds(cli, wiki);
    expect(check.relationshipFindings.map((f) => f.kind)).toContain(
      "shape-unknown-heading",
    );
  });
});

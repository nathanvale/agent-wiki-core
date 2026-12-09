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
import {
  buildChapterBlock,
  buildDraftSection,
  createDraftAuditCli,
  draftAuditClock,
  draftAuditClosingDay,
  readDraftAudit,
  readPlanStems,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { runConsumerCli } from "./support/family-wiki.ts";
import {
  blockPutArgv,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import { root, spawnCliPlain, testTimeoutForCommands } from "./support/wiki.ts";

const realProcessTimeout = testTimeoutForCommands(6);

const archetypeTableJson = JSON.stringify({
  formatVersion: 1,
  archetypes: {
    alpha: {
      version: 1,
      about: "First test archetype.",
      privacyLevel: "normal",
      chapterLength: "monthly",
      sections: [
        {
          id: "shared-ledger",
          title: "Shared ledger",
          columns: ["Item", "Last checked"],
        },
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
      chapterLength: "monthly",
      sections: [
        {
          id: "shared-ledger",
          title: "Shared ledger",
          columns: ["Item", "Last checked"],
        },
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
      chapterLength: "monthly",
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

const cleanBriefPlain = [
  "### The story so far",
  "",
  "- **Next:** Walk at the park on Saturday morning.",
].join("\n");

const standingPlain = [
  `### ${standingFactsHeading}`,
  "",
  `| ${standingFactsHeader.join(" | ")} |`,
  "| --- | --- | --- | --- |",
  "| Dog | Pip | 2024 | 2025-11-15 |",
].join("\n");

const plansPlain = [
  `### ${plansHeading}`,
  "",
  `| ${plansHeader.join(" | ")} |`,
  "| --- | --- | --- |",
  "| Walk the dog | 2025-11-15 | open |",
].join("\n");

const sharedBoxPlain = [
  "### Shared ledger",
  "",
  "| Item | Last checked | Evidence |",
  "| --- | --- | --- |",
  "| Hedge trim | 2025-11-15 | log L1 |",
].join("\n");

const alphaBoxPlain = [
  "### Alpha notes",
  "",
  "| Topic | Rhythm | Evidence |",
  "| --- | --- | --- |",
  "| Sunday walk | weekly | log L1 |",
].join("\n");

const betaBoxPlain = [
  "### Beta notes",
  "",
  "| Practice | Status | Evidence |",
  "| --- | --- | --- |",
  "| Check-in | steady | log L1 |",
].join("\n");

function cliEnvFor(stateHome: string): Readonly<Record<string, string>> {
  return {
    FIXTURE_WIKI_INGESTION: "on",
    FIXTURE_WIKI_RELATIONSHIP: "on",
    FIXTURE_WIKI_CLOCK: draftAuditClock,
    XDG_STATE_HOME: stateHome,
  };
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

function writeLog(wiki: string): void {
  const folder = join(wiki, "weekly-log");
  mkdirSync(folder, { recursive: true });
  const row =
    "L1\t2025-11-15\t2025-W46\tperson_ada\tinteraction\tTrimmed the shared hedge together.\t2025-11-15\tmail:note-1\t-\t-\tnormal\t-";
  writeFileSync(
    join(folder, "2025.tsv"),
    `${[weeklyLogHeader, row].join("\n")}\n`,
    "utf8",
  );
}

async function setupCliWiki(
  archetypes: readonly string[],
  blocks: readonly {
    readonly key: string;
    readonly plain: string;
    readonly fields: string;
  }[],
) {
  const { wiki, stateHome } = await writeRecordedBlocks([]);
  writeFileSync(join(wiki, "archetypes.json"), archetypeTableJson, "utf8");
  setArchetypesHeader(wiki, archetypes);
  writeLog(wiki);
  const cli = createDraftAuditCli(stateHome);
  for (const block of blocks) {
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

const baseCliBlocks = [
  {
    key: "The story so far",
    plain: cleanBriefPlain,
    fields: "claim evidence 1: log L1",
  },
  {
    key: standingFactsHeading,
    plain: standingPlain,
    fields: "row 1: group=people-and-animals; known-by=said; evidence=log L1",
  },
  {
    key: plansHeading,
    plain: plansPlain,
    fields: "row 1: evidence=log L1",
  },
] as const;

describe("spec L ticket 4: real CLI child-process proofs for composed archetype section boxes", () => {
  test(
    "valid [alpha, beta] note passes real CLI family check and chapter plan --draft",
    async () => {
      const { wiki, stateHome, cli } = await setupCliWiki(
        ["alpha", "beta"],
        [
          ...baseCliBlocks,
          {
            key: "Shared ledger",
            plain: sharedBoxPlain,
            fields: "claim evidence none",
          },
          {
            key: "Alpha notes",
            plain: alphaBoxPlain,
            fields: "claim evidence none",
          },
          {
            key: "Beta notes",
            plain: betaBoxPlain,
            fields: "claim evidence none",
          },
        ],
      );
      const env = cliEnvFor(stateHome);
      const checkRun = runConsumerCli(
        ["family", "check", "--wiki", wiki],
        realProcessTimeout,
        env,
      );
      expect(checkRun.exitCode).toBe(0);
      expect(readFamilyCheckFindings(checkRun.envelope.result.data)).toEqual(
        [],
      );

      const stems = await readPlanStems(cli, wiki);
      const draftPath = writeDraftFile(
        buildDraftSection([
          `${cleanBriefPlain}\nprovenance: claim evidence 1: log L1`,
          `${standingPlain}\nprovenance: row 1: group=people-and-animals; known-by=said; evidence=log L1`,
          `${plansPlain}\nprovenance: row 1: evidence=log L1`,
          sharedBoxPlain,
          alphaBoxPlain,
          betaBoxPlain,
          buildChapterBlock({
            heading: `${stems.chapterKey} November · Steady month`,
            summaryLine: `${stems.summaryStem} · approved by Ada`,
            claims: ["- Observed: Checked in during November."],
            provenanceLine: `${stems.provenanceStem}; claim evidence 1: log L1; approved ${draftAuditClosingDay} by Ada`,
          }),
        ]),
      );
      const draftRun = runConsumerCli(
        [
          "chapter",
          "plan",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--draft",
          draftPath,
        ],
        realProcessTimeout,
        env,
      );
      expect(draftRun.exitCode).toBe(0);
      const audit = readDraftAudit(draftRun.envelope.result.data);
      expect(audit.findings).toEqual([]);
      expect(audit.status).toBe("awaiting-approval");
    },
    realProcessTimeout,
  );

  test(
    "real CLI catches order violation, uncomposed box, missing Evidence column, and contact value without echoing",
    async () => {
      const privateEmail = "cli-secret@example.test";
      const badBoxPlain = [
        "### Alpha notes",
        "",
        "| Topic | Rhythm |",
        "| --- | --- |",
        `| Email ${privateEmail} | weekly |`,
      ].join("\n");
      const gammaPlain = [
        "### Gamma notes",
        "",
        "| Signal | Note | Evidence |",
        "| --- | --- | --- |",
        "| Note | steady | log L1 |",
      ].join("\n");

      const { wiki, stateHome, cli } = await setupCliWiki(
        ["beta", "alpha"],
        [
          ...baseCliBlocks,
          {
            key: "Alpha notes",
            plain: badBoxPlain,
            fields: "claim evidence none",
          },
          {
            key: "Beta notes",
            plain: betaBoxPlain,
            fields: "claim evidence none",
          },
          {
            key: "Gamma notes",
            plain: gammaPlain,
            fields: "claim evidence none",
          },
        ],
      );
      const env = cliEnvFor(stateHome);
      const checkRun = runConsumerCli(
        ["family", "check", "--wiki", wiki],
        realProcessTimeout,
        env,
      );
      expect(checkRun.exitCode).toBe(0);
      const findings = readFamilyCheckFindings(checkRun.envelope.result.data);
      const kinds = findings.map((item) => item.kind);
      expect(kinds).toContain("shape-block-order");
      expect(kinds).toContain("shape-unknown-heading");
      expect(kinds).toContain("fact-table-header");
      expect(kinds).toContain("fact-contact-value");
      expect(JSON.stringify(checkRun.envelope)).not.toContain(privateEmail);

      const stems = await readPlanStems(cli, wiki);
      const draftPath = writeDraftFile(
        buildDraftSection([
          `${cleanBriefPlain}\nprovenance: claim evidence 1: log L1`,
          `${standingPlain}\nprovenance: row 1: group=people-and-animals; known-by=said; evidence=log L1`,
          `${plansPlain}\nprovenance: row 1: evidence=log L1`,
          badBoxPlain,
          betaBoxPlain,
          gammaPlain,
          buildChapterBlock({
            heading: `${stems.chapterKey} November · Steady month`,
            summaryLine: `${stems.summaryStem} · approved by Ada`,
            claims: ["- Observed: Checked in during November."],
            provenanceLine: `${stems.provenanceStem}; claim evidence 1: log L1; approved ${draftAuditClosingDay} by Ada`,
          }),
        ]),
      );
      const draftRun = runConsumerCli(
        [
          "chapter",
          "plan",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--draft",
          draftPath,
        ],
        realProcessTimeout,
        env,
      );
      expect(draftRun.exitCode).toBe(0);
      const audit = readDraftAudit(draftRun.envelope.result.data);
      const draftKinds = audit.findings.map((item) => item.kind);
      expect(audit.status).toBe("findings");
      expect(draftKinds).toContain("shape-block-order");
      expect(draftKinds).toContain("shape-unknown-heading");
      expect(draftKinds).toContain("fact-table-header");
      expect(draftKinds).toContain("fact-contact-value");
      expect(JSON.stringify(draftRun.envelope)).not.toContain(privateEmail);
    },
    realProcessTimeout,
  );

  test(
    "real CLI chapter apply refuses bad composed box draft with exit 3 and zero contact sentinel leakage",
    async () => {
      const privatePhone = "+61 400 555 019";
      const badBoxPlain = [
        "### Alpha notes",
        "",
        "| Topic | Rhythm | Evidence |",
        "| --- | --- | --- |",
        `| Call ${privatePhone} | weekly | log L1 |`,
      ].join("\n");
      const gammaPlain = [
        "### Gamma notes",
        "",
        "| Signal | Note | Evidence |",
        "| --- | --- | --- |",
        "| Note | steady | log L1 |",
      ].join("\n");
      const { wiki, stateHome, cli } = await setupCliWiki(
        ["beta", "alpha"],
        baseCliBlocks,
      );
      const env = cliEnvFor(stateHome);
      const stems = await readPlanStems(cli, wiki);
      const draftPath = writeDraftFile(
        buildDraftSection([
          `${cleanBriefPlain}\nprovenance: claim evidence 1: log L1`,
          `${standingPlain}\nprovenance: row 1: group=people-and-animals; known-by=said; evidence=log L1`,
          `${plansPlain}\nprovenance: row 1: evidence=log L1`,
          badBoxPlain,
          betaBoxPlain,
          gammaPlain,
          buildChapterBlock({
            heading: `${stems.chapterKey} November · Steady month`,
            summaryLine: `${stems.summaryStem} · approved by Ada`,
            claims: ["- Observed: Checked in during November."],
            provenanceLine: `${stems.provenanceStem}; claim evidence 1: log L1; approved ${draftAuditClosingDay} by Ada`,
          }),
        ]),
      );

      const applyRun = spawnCliPlain(
        join(root, "tests/fixtures/consumer-cli.ts"),
        [
          "chapter",
          "apply",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--draft",
          draftPath,
          "--json",
        ],
        { timeoutMilliseconds: realProcessTimeout, extraEnv: env },
      );
      expect(applyRun.exitCode).toBe(3);
      expect(applyRun.stdout).toContain("DOMAIN_WIKI_WRITE_REFUSED");
      expect(applyRun.stdout).toContain('"outcome":"refused"');
      expect(applyRun.stdout).not.toContain(privatePhone);
      expect(applyRun.stderr).not.toContain(privatePhone);
    },
    realProcessTimeout,
  );
});

import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArchetypeTable } from "../src/relationship/archetypes/table/rules.ts";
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
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  chapterApplyPersonNote,
  createChapterApplyWiki,
  runChapterApplyInProcess,
} from "./support/chapter-apply.ts";
import {
  pushBatchInProcess,
  readRecordsArray,
} from "./support/chapter-plan.ts";
import {
  buildChapterBlock,
  buildDraftSection,
  readPlanStems,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import {
  blockPutArgv,
  recordedRelationshipWiki,
} from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";

const fixedClock = "2026-07-02T10:00:00Z";
const closingDay = "2026-07-02";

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

const tableSpecs = {
  standing: { heading: standingFactsHeading, header: standingFactsHeader },
  plans: { heading: plansHeading, header: plansHeader },
  superseded: {
    heading: supersededFactsHeading,
    header: supersededFactsHeader,
  },
};
type TableKind = keyof typeof tableSpecs;

function tablePlain(kind: TableKind, rows: readonly string[]): string {
  const { heading, header } = tableSpecs[kind];
  const sep = `| ${header.map(() => "---").join(" | ")} |`;
  return [`### ${heading}`, "", `| ${header.join(" | ")} |`, sep, ...rows].join(
    "\n",
  );
}

function writeLogRows(
  wiki: string,
  rows: readonly string[],
  file = "2026.tsv",
): void {
  const folder = join(wiki, "weekly-log");
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, file),
    `${[weeklyLogHeader, ...rows].join("\n")}\n`,
    "utf8",
  );
}

function tableBlock(
  kind: TableKind,
  rows: readonly string[],
  provenance: string,
): string {
  return `${tablePlain(kind, rows)}\nprovenance: ${provenance}`;
}

function writeSectionDraft(
  blocks: readonly string[],
  summary: string | null = null,
): string {
  return writeDraftFile(buildDraftSection(blocks, { summary }));
}

async function putTableBlock(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  kind: TableKind,
  rows: readonly string[],
  fields: string,
): Promise<void> {
  const res = await cli.inProcess(
    blockPutArgv(wiki, {
      key: tableSpecs[kind].heading,
      plain: tablePlain(kind, rows),
      appearance: "command",
      fields,
    }),
  );
  expect(res.kind).toBe("envelope");
  if (res.kind === "envelope")
    expect(res.exitCode, res.envelope.message).toBe(0);
}

async function auditKinds(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  draftPath: string,
): Promise<readonly unknown[]> {
  return (await runPlanDraft(cli, wiki, draftPath)).findings.map(
    (f) => f["kind"],
  );
}

async function expectApplyRefusedWithKind(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  draftPath: string,
  kind: string,
): Promise<void> {
  const outcome = await runChapterApplyInProcess(cli, wiki, draftPath);
  expect(outcome.exitCode, outcome.envelope.message).toBe(3);
  const findings = readRecordsArray(
    readObject(outcome.envelope.result.data, "apply data", (r) => r)[
      "findings"
    ],
    "apply.findings",
  );
  expect(findings.map((f) => f["kind"])).toContain(kind);
}

async function runPlanDraft(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  draftPath: string,
) {
  const outcome = await cli.inProcess([
    "chapter",
    "plan",
    "--wiki",
    wiki,
    "--record",
    "person_ada",
    "--draft",
    draftPath,
  ]);
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") throw new Error("Expected envelope");
  expect(outcome.exitCode, outcome.envelope.message).toBe(0);
  const data = readObject(
    outcome.envelope.result.data,
    "chapter plan data",
    (r) => r,
  );
  const draft = readObject(data["draft"], "chapter plan data.draft", (r) => r);
  return {
    status: String(draft["status"]),
    findings: readRecordsArray(draft["findings"], "draft.findings"),
  };
}

async function pushChatM1(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
): Promise<void> {
  await pushBatchInProcess(cli, wiki, {
    version: 1,
    source: "chat",
    window: { from: "2026-04-01T00:00:00Z", through: "2026-07-02T10:00:00Z" },
    records: ["person_ada"],
    items: [
      {
        id: "chat-m1",
        kind: "interaction",
        record: "person_ada",
        channel: "direct",
        locator: "chat:m1",
        occurred: "2026-06-01T10:00:00Z",
      },
    ],
  });
}

describe("spec K ticket 2 AC 3: superseding, Plans removal, and table locator-not-held", () => {
  test("removing Standing facts row without Superseded facts gives fact-dropped; moving with Until passes; editing or removing Superseded facts gives superseded-fact-changed", async () => {
    const wiki = recordedRelationshipWiki();
    const cli = makeCli(newStateHome());
    await pushChatM1(cli, wiki);
    const meta = "row 1: group=situation; known-by=said; evidence=chat:m1";
    const principalRow = "| Role | Principal designer | 2026-06 | 2026-07-02 |";
    const principalBlock = tableBlock("standing", [principalRow], meta);

    await putTableBlock(
      cli,
      wiki,
      "standing",
      ["| Role | Designer | 2023 | 2026-06-01 |"],
      meta,
    );

    const droppedDraft = writeSectionDraft([principalBlock]);
    expect(await auditKinds(cli, wiki, droppedDraft)).toContain("fact-dropped");

    const movedDraft = writeSectionDraft([
      principalBlock,
      tableBlock("superseded", ["| Role | Designer | 2023 | 2026-06 |"], meta),
    ]);
    const movedAudit = await runPlanDraft(cli, wiki, movedDraft);
    expect(movedAudit.findings).toEqual([]);
    expect(movedAudit.status).toBe("awaiting-approval");

    const applied = await runChapterApplyInProcess(cli, wiki, movedDraft);
    expect(applied.exitCode, applied.envelope.message).toBe(0);

    const editedSupersededDraft = writeSectionDraft([
      tablePlain("standing", [principalRow]),
      tableBlock(
        "superseded",
        ["| Role | Senior designer | 2023 | 2026-06 |"],
        meta,
      ),
    ]);
    expect(await auditKinds(cli, wiki, editedSupersededDraft)).toContain(
      "superseded-fact-changed",
    );

    const removedSupersededDraft = writeSectionDraft([
      tablePlain("standing", [principalRow]),
    ]);
    expect(await auditKinds(cli, wiki, removedSupersededDraft)).toContain(
      "superseded-fact-changed",
    );
  });

  test("editing only Superseded facts block-entry metadata while keeping visible cells identical emits superseded-fact-changed", async () => {
    const wiki = recordedRelationshipWiki();
    writeLogRows(wiki, [
      "L1\t2026-04-10\t2026-W15\tperson_ada\tinteraction\tCoffee catch-up\t-\tchat:m1\t-\t-\tnormal\t-",
      "L2\t2026-05-02\t2026-W18\tperson_ada\thealth\tDizzy spell checked at clinic\t-\tchat:m2\t-\t-\tnormal\t-",
    ]);
    const cli = makeCli(newStateHome());
    const row = "| Dizzy spell | Checked at clinic | 2025-05 | 2025-06 |";
    await putTableBlock(
      cli,
      wiki,
      "superseded",
      [row],
      "row 1: group=health; known-by=said; evidence=log L2",
    );

    const editedMetaDraft = writeSectionDraft([
      tableBlock(
        "superseded",
        [row],
        "row 1: group=health; known-by=document; evidence=log L2",
      ),
    ]);
    expect(await auditKinds(cli, wiki, editedMetaDraft)).toEqual([
      "superseded-fact-changed",
    ]);
  });

  test("superseding a Standing fact with an unheld note locator passes while a brand-new unheld Superseded locator fails", async () => {
    const wiki = recordedRelationshipWiki();
    const cli = makeCli(newStateHome());
    const oldMeta =
      "row 1: group=situation; known-by=said; evidence=chat:archived-old-1";
    const row = "| Role | Designer | 2023 | 2026-06 |";
    await putTableBlock(
      cli,
      wiki,
      "standing",
      ["| Role | Designer | 2023 | 2026-01-01 |"],
      oldMeta,
    );

    const supersededExistingDraft = writeSectionDraft([
      tableBlock("superseded", [row], oldMeta),
    ]);
    const movedAudit = await runPlanDraft(cli, wiki, supersededExistingDraft);
    expect(
      movedAudit.findings.filter((f) => f["kind"] === "locator-not-held"),
    ).toEqual([]);

    const brandNewUnheldDraft = writeSectionDraft([
      tableBlock(
        "superseded",
        [row],
        "row 1: group=situation; known-by=said; evidence=chat:not-held-999",
      ),
    ]);
    expect(await auditKinds(cli, wiki, brandNewUnheldDraft)).toContain(
      "locator-not-held",
    );
  });

  test("removing an open Plans row gives fact-dropped while removing done or dropped Plans rows passes", async () => {
    const wiki = recordedRelationshipWiki();
    const cli = makeCli(newStateHome());
    await pushChatM1(cli, wiki);

    await putTableBlock(
      cli,
      wiki,
      "plans",
      [
        "| Move closer to the coast | 2026-06-01 | open |",
        "| Finish ceramics class | 2026-05-01 | done |",
        "| Run half marathon | 2026-04-01 | dropped |",
      ],
      "row 1: evidence=chat:m1 | row 2: evidence=chat:m1 | row 3: evidence=chat:m1",
    );

    const removeDoneAndDropped = writeSectionDraft([
      tableBlock(
        "plans",
        ["| Move closer to the coast | 2026-06-01 | open |"],
        "row 1: evidence=chat:m1",
      ),
    ]);
    expect(
      (await runPlanDraft(cli, wiki, removeDoneAndDropped)).findings,
    ).toEqual([]);

    const removeOpen = writeSectionDraft([
      tableBlock(
        "plans",
        ["| Finish ceramics class | 2026-05-01 | done |"],
        "row 1: evidence=chat:m1",
      ),
    ]);
    expect(await auditKinds(cli, wiki, removeOpen)).toContain("fact-dropped");
  });

  test("adding an unheld source locator to a table row block entry gives locator-not-held in both plan --draft and chapter apply", async () => {
    const wiki = createChapterApplyWiki({
      noteText: chapterApplyPersonNote({ relationship: "" }),
    });
    const cli = makeCli(newStateHome());

    const draft = writeSectionDraft([
      tableBlock(
        "plans",
        ["| Move closer to the coast | 2026-06-01 | open |"],
        "row 1: evidence=chat:not-held-999",
      ),
    ]);

    expect(await auditKinds(cli, wiki, draft)).toContain("locator-not-held");
    await expectApplyRefusedWithKind(cli, wiki, draft, "locator-not-held");
  });
});

describe("spec K ticket 2 AC 4: uncited fact rows and privacy guard with plan/apply parity", () => {
  test("fact-row-uncited blocks new chapter in both plan --draft and chapter apply, and clears on table citation or correction row", async () => {
    const wiki = createChapterApplyWiki({
      noteText: chapterApplyPersonNote({ relationship: "" }),
    });
    writeLogRows(
      wiki,
      [
        "L1\t2025-11-10\t2025-W46\tperson_ada\tplan\tMove closer to the coast\t-\tchat:m1\t-\t-\tnormal\t-",
      ],
      "2025.tsv",
    );
    const stateHome = newStateHome();
    const cli = makeCli(stateHome);

    const planRun = await cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
    ]);
    expect(planRun.kind).toBe("envelope");
    if (planRun.kind !== "envelope") throw new Error("Expected envelope");
    const planData = readObject(planRun.envelope.result.data, "plan", (r) => r);
    const windowLabel = String(planData["windowLabel"]);
    const stems = await readPlanStems(cli, wiki);
    const newChapter = buildChapterBlock({
      heading: `${windowLabel} · Quiet spring`,
      summaryLine: `${stems.summaryStem} · approved by Owner`,
      claims: [],
      provenanceLine: `${stems.provenanceStem}; claim evidence none; approved ${closingDay} by Owner`,
    });

    const summary = "Ada stays close through quiet calls.";
    const uncitedDraft = writeSectionDraft([newChapter], summary);
    expect(await auditKinds(cli, wiki, uncitedDraft)).toContain(
      "fact-row-uncited",
    );
    await expectApplyRefusedWithKind(
      cli,
      wiki,
      uncitedDraft,
      "fact-row-uncited",
    );

    const citedDraft = writeSectionDraft(
      [
        tableBlock(
          "plans",
          ["| Move closer to the coast | 2026-05-10 | open |"],
          "row 1: evidence=log L1",
        ),
        newChapter,
      ],
      summary,
    );
    const citedAudit = await runPlanDraft(cli, wiki, citedDraft);
    expect(citedAudit.findings).toEqual([]);
    expect(citedAudit.status).toBe("awaiting-approval");

    writeLogRows(
      wiki,
      [
        "L1\t2025-11-10\t2025-W46\tperson_ada\tplan\tMove closer to the coast\t-\tchat:m1\t-\t-\tnormal\t-",
        "L2\t2025-11-12\t2025-W46\tperson_ada\tcorrection\tWithdrew coast move plan\t-\tchat:m2\tL1\t-\tnormal\t-",
      ],
      "2025.tsv",
    );
    const refreshedStems = await readPlanStems(cli, wiki);
    const correctedDraft = writeSectionDraft(
      [
        buildChapterBlock({
          heading: `${windowLabel} · Quiet spring`,
          summaryLine: `${refreshedStems.summaryStem} · approved by Owner`,
          claims: [],
          provenanceLine: `${refreshedStems.provenanceStem}; claim evidence none; approved ${closingDay} by Owner`,
        }),
      ],
      summary,
    );
    expect((await runPlanDraft(cli, wiki, correctedDraft)).findings).toEqual(
      [],
    );
  });

  test("citing a high-privacy log row in a normal note gives fact-privacy-exceeds-note in both plan --draft and chapter apply", async () => {
    const archetypesJson =
      '{"formatVersion":1,"archetypes":{"friend":{"version":1,"about":"Friendship.","privacyLevel":"normal","sections":[],"kinds":[],"questions":[]}}}';
    expect(parseArchetypeTable({ rawText: archetypesJson }).kind).toBe("valid");
    const wiki = createChapterApplyWiki({
      noteText: chapterApplyPersonNote({ relationship: "" }),
    });
    writeFileSync(join(wiki, "archetypes.json"), `${archetypesJson}\n`, "utf8");
    writeLogRows(wiki, [
      "L1\t2026-05-10\t2026-W19\tperson_ada\thealth\tPrivate clinic visit\t-\tchat:m1\t-\t-\thigh\t-",
    ]);
    const cli = makeCli(newStateHome());

    const draft = writeSectionDraft([
      tableBlock(
        "standing",
        ["| Clinic | Follow-up scheduled | 2026-05 | 2026-05-10 |"],
        "row 1: group=health; known-by=said; evidence=log L1",
      ),
    ]);
    expect(await auditKinds(cli, wiki, draft)).toContain(
      "fact-privacy-exceeds-note",
    );
    await expectApplyRefusedWithKind(
      cli,
      wiki,
      draft,
      "fact-privacy-exceeds-note",
    );
  });
});

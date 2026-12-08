import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { archetypeExtrasTableFrom } from "../src/note-contract/archetypes/rules.ts";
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

function writeLogRows(
  wiki: string,
  rows: readonly string[],
  fileName = "2026.tsv",
): void {
  const folder = join(wiki, "weekly-log");
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, fileName),
    `${[weeklyLogHeader, ...rows].join("\n")}\n`,
    "utf8",
  );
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
    const stateHome = newStateHome();
    const cli = makeCli(stateHome);
    await pushChatM1(cli, wiki);

    await cli.inProcess(
      blockPutArgv(wiki, {
        key: standingFactsHeading,
        plain: tablePlain(standingFactsHeading, standingFactsHeader, [
          "| Role | Designer | 2023 | 2026-06-01 |",
        ]),
        appearance: "command",
        fields: "row 1: group=situation; known-by=said; evidence=chat:m1",
      }),
    );

    const droppedDraft = writeDraftFile(
      buildDraftSection(
        [
          [
            tablePlain(standingFactsHeading, standingFactsHeader, [
              "| Role | Principal designer | 2026-06 | 2026-07-02 |",
            ]),
            "provenance: row 1: group=situation; known-by=said; evidence=chat:m1",
          ].join("\n"),
        ],
        { summary: null },
      ),
    );
    const droppedAudit = await runPlanDraft(cli, wiki, droppedDraft);
    expect(droppedAudit.findings.map((f) => f["kind"])).toContain(
      "fact-dropped",
    );

    const movedDraft = writeDraftFile(
      buildDraftSection(
        [
          [
            tablePlain(standingFactsHeading, standingFactsHeader, [
              "| Role | Principal designer | 2026-06 | 2026-07-02 |",
            ]),
            "provenance: row 1: group=situation; known-by=said; evidence=chat:m1",
          ].join("\n"),
          [
            tablePlain(supersededFactsHeading, supersededFactsHeader, [
              "| Role | Designer | 2023 | 2026-06 |",
            ]),
            "provenance: row 1: group=situation; known-by=said; evidence=chat:m1",
          ].join("\n"),
        ],
        { summary: null },
      ),
    );
    const movedAudit = await runPlanDraft(cli, wiki, movedDraft);
    expect(movedAudit.findings).toEqual([]);
    expect(movedAudit.status).toBe("awaiting-approval");

    const applied = await runChapterApplyInProcess(cli, wiki, movedDraft);
    expect(applied.exitCode, applied.envelope.message).toBe(0);

    const editedSupersededDraft = writeDraftFile(
      buildDraftSection(
        [
          tablePlain(standingFactsHeading, standingFactsHeader, [
            "| Role | Principal designer | 2026-06 | 2026-07-02 |",
          ]),
          [
            tablePlain(supersededFactsHeading, supersededFactsHeader, [
              "| Role | Senior designer | 2023 | 2026-06 |",
            ]),
            "provenance: row 1: group=situation; known-by=said; evidence=chat:m1",
          ].join("\n"),
        ],
        { summary: null },
      ),
    );
    const editedAudit = await runPlanDraft(cli, wiki, editedSupersededDraft);
    expect(editedAudit.findings.map((f) => f["kind"])).toContain(
      "superseded-fact-changed",
    );

    const removedSupersededDraft = writeDraftFile(
      buildDraftSection(
        [
          tablePlain(standingFactsHeading, standingFactsHeader, [
            "| Role | Principal designer | 2026-06 | 2026-07-02 |",
          ]),
        ],
        { summary: null },
      ),
    );
    const removedAudit = await runPlanDraft(cli, wiki, removedSupersededDraft);
    expect(removedAudit.findings.map((f) => f["kind"])).toContain(
      "superseded-fact-changed",
    );
  });

  test("removing an open Plans row gives fact-dropped while removing done or dropped Plans rows passes", async () => {
    const wiki = recordedRelationshipWiki();
    const stateHome = newStateHome();
    const cli = makeCli(stateHome);
    await pushChatM1(cli, wiki);

    await cli.inProcess(
      blockPutArgv(wiki, {
        key: plansHeading,
        plain: tablePlain(plansHeading, plansHeader, [
          "| Move closer to the coast | 2026-06-01 | open |",
          "| Finish ceramics class | 2026-05-01 | done |",
          "| Run half marathon | 2026-04-01 | dropped |",
        ]),
        appearance: "command",
        fields:
          "row 1: evidence=chat:m1 | row 2: evidence=chat:m1 | row 3: evidence=chat:m1",
      }),
    );

    const removeDoneAndDropped = writeDraftFile(
      buildDraftSection(
        [
          [
            tablePlain(plansHeading, plansHeader, [
              "| Move closer to the coast | 2026-06-01 | open |",
            ]),
            "provenance: row 1: evidence=chat:m1",
          ].join("\n"),
        ],
        { summary: null },
      ),
    );
    const passAudit = await runPlanDraft(cli, wiki, removeDoneAndDropped);
    expect(passAudit.findings).toEqual([]);

    const removeOpen = writeDraftFile(
      buildDraftSection(
        [
          [
            tablePlain(plansHeading, plansHeader, [
              "| Finish ceramics class | 2026-05-01 | done |",
            ]),
            "provenance: row 1: evidence=chat:m1",
          ].join("\n"),
        ],
        { summary: null },
      ),
    );
    const droppedAudit = await runPlanDraft(cli, wiki, removeOpen);
    expect(droppedAudit.findings.map((f) => f["kind"])).toContain(
      "fact-dropped",
    );
  });

  test("adding an unheld source locator to a table row block entry gives locator-not-held in both plan --draft and chapter apply", async () => {
    const wiki = createChapterApplyWiki({
      noteText: chapterApplyPersonNote({ relationship: "" }),
    });
    const stateHome = newStateHome();
    const cli = makeCli(stateHome);

    const draft = writeDraftFile(
      buildDraftSection(
        [
          [
            tablePlain(plansHeading, plansHeader, [
              "| Move closer to the coast | 2026-06-01 | open |",
            ]),
            "provenance: row 1: evidence=chat:not-held-999",
          ].join("\n"),
        ],
        { summary: null },
      ),
    );

    const planAudit = await runPlanDraft(cli, wiki, draft);
    expect(planAudit.findings.map((f) => f["kind"])).toContain(
      "locator-not-held",
    );

    const applyOutcome = await runChapterApplyInProcess(cli, wiki, draft);
    expect(applyOutcome.exitCode).toBe(3);
    const applyFindings = readRecordsArray(
      readObject(applyOutcome.envelope.result.data, "apply data", (r) => r)[
        "findings"
      ],
      "apply.findings",
    );
    expect(applyFindings.map((f) => f["kind"])).toContain("locator-not-held");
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

    const uncitedDraft = writeDraftFile(
      buildDraftSection([newChapter], {
        summary: "Ada stays close through quiet calls.",
      }),
    );
    const planAudit = await runPlanDraft(cli, wiki, uncitedDraft);
    expect(planAudit.findings.map((f) => f["kind"])).toContain(
      "fact-row-uncited",
    );

    const applyRefused = await runChapterApplyInProcess(
      cli,
      wiki,
      uncitedDraft,
    );
    expect(applyRefused.exitCode).toBe(3);
    const applyFindings = readRecordsArray(
      readObject(applyRefused.envelope.result.data, "apply data", (r) => r)[
        "findings"
      ],
      "apply.findings",
    );
    expect(applyFindings.map((f) => f["kind"])).toContain("fact-row-uncited");

    const citedDraft = writeDraftFile(
      buildDraftSection(
        [
          [
            tablePlain(plansHeading, plansHeader, [
              "| Move closer to the coast | 2026-05-10 | open |",
            ]),
            "provenance: row 1: evidence=log L1",
          ].join("\n"),
          newChapter,
        ],
        { summary: "Ada stays close through quiet calls." },
      ),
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
    const correctedDraft = writeDraftFile(
      buildDraftSection(
        [
          buildChapterBlock({
            heading: `${windowLabel} · Quiet spring`,
            summaryLine: `${refreshedStems.summaryStem} · approved by Owner`,
            claims: [],
            provenanceLine: `${refreshedStems.provenanceStem}; claim evidence none; approved ${closingDay} by Owner`,
          }),
        ],
        { summary: "Ada stays close through quiet calls." },
      ),
    );
    const correctedAudit = await runPlanDraft(cli, wiki, correctedDraft);
    expect(correctedAudit.findings).toEqual([]);
  });

  test("citing a high-privacy log row in a normal note gives fact-privacy-exceeds-note in both plan --draft and chapter apply", async () => {
    const archetypesJson = archetypeExtrasTableFrom([
      {
        archetype: "friend",
        privacyLevel: "normal",
        fields: [],
      },
    ]);
    const wiki = createChapterApplyWiki({
      noteText: chapterApplyPersonNote({ relationship: "" }),
    });
    writeFileSync(
      join(wiki, "archetypes.json"),
      `${JSON.stringify(archetypesJson, null, 2)}\n`,
      "utf8",
    );
    writeLogRows(wiki, [
      "L1\t2026-05-10\t2026-W19\tperson_ada\thealth\tPrivate clinic visit\t-\tchat:m1\t-\t-\thigh\t-",
    ]);
    const stateHome = newStateHome();
    const cli = makeCli(stateHome);

    const draft = writeDraftFile(
      buildDraftSection(
        [
          [
            tablePlain(standingFactsHeading, standingFactsHeader, [
              "| Clinic | Follow-up scheduled | 2026-05 | 2026-05-10 |",
            ]),
            "provenance: row 1: group=health; known-by=said; evidence=log L1",
          ].join("\n"),
        ],
        { summary: null },
      ),
    );
    const planAudit = await runPlanDraft(cli, wiki, draft);
    expect(planAudit.findings.map((f) => f["kind"])).toContain(
      "fact-privacy-exceeds-note",
    );

    const applyRefused = await runChapterApplyInProcess(cli, wiki, draft);
    expect(applyRefused.exitCode).toBe(3);
    const applyFindings = readRecordsArray(
      readObject(applyRefused.envelope.result.data, "apply data", (r) => r)[
        "findings"
      ],
      "apply.findings",
    );
    expect(applyFindings.map((f) => f["kind"])).toContain(
      "fact-privacy-exceeds-note",
    );
  });
});

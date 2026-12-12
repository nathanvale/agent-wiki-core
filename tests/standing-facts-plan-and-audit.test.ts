import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArchetypeTable } from "../src/relationship/archetypes/table/rules.ts";
import {
  standingFactsHeader,
  standingFactsHeading,
} from "../src/relationship/fact-tables/rules.ts";
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import { readItemStore } from "../src/shared/item-store/read.ts";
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
import { newStateHome, storeSelectionIn } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import {
  blockPutArgv,
  recordedRelationshipWiki,
} from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";

const fixedClock = "2026-07-02T10:00:00Z";
const closingDay = "2026-07-02";

function standingFactsPlain(rows: readonly string[]): string {
  return [
    `### ${standingFactsHeading}`,
    "",
    `| ${standingFactsHeader.join(" | ")} |`,
    "| --- | --- | --- | --- |",
    ...rows,
  ].join("\n");
}

function makeCli(stateHome: string, clockIso = fixedClock) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "quarterly",
      clock: () => new Date(clockIso),
    },
  });
}

async function runPlan(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  draftPath?: string,
) {
  const argv = [
    "chapter",
    "plan",
    "--wiki",
    wiki,
    "--record",
    "person_ada",
    ...(draftPath === undefined ? [] : ["--draft", draftPath]),
  ];
  const run = await cli.inProcess(argv);
  expect(run.kind).toBe("envelope");
  if (run.kind !== "envelope") throw new Error("Expected envelope");
  expect(run.exitCode, run.envelope.message).toBe(0);
  return readObject(run.envelope.result.data, "chapterPlan.data", (r) => r);
}

async function draftFindingsOf(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  draftPath: string,
) {
  const plan = await runPlan(cli, wiki, draftPath);
  return readRecordsArray(
    readObject(plan["draft"], "plan.draft", (r) => r)["findings"],
    "plan.draft.findings",
  );
}

async function putStandingFacts(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  rows: readonly string[],
  fields: string,
): Promise<void> {
  const put = await cli.inProcess(
    blockPutArgv(wiki, {
      key: standingFactsHeading,
      plain: standingFactsPlain(rows),
      appearance: "command",
      fields,
    }),
  );
  expect(put.kind).toBe("envelope");
  if (put.kind !== "envelope") throw new Error("Expected envelope");
  expect(put.exitCode, put.envelope.message).toBe(0);
}

function writeWeeklyLog2026(wiki: string, rows: readonly string[]): void {
  const folder = join(wiki, "weekly-log");
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, "2026.tsv"),
    `${[weeklyLogHeader, ...rows].join("\n")}\n`,
    "utf8",
  );
}

describe("spec K ticket 1 AC 3: stale age-limit boundaries, draft audit, and chapter apply parity", () => {
  test("age-limit boundaries: situation 183/184, health 365/366, dates 1000", async () => {
    const wiki = recordedRelationshipWiki({ relationship: "" });
    const stateHome = newStateHome();
    const cli = makeCli(stateHome, fixedClock);

    await putStandingFacts(
      cli,
      wiki,
      [
        "| Role | Studio lead | 2024-01 | 2025-12-31 |",
        "| Lease | Negotiating renewal | 2024-01 | 2025-12-30 |",
        "| Allergy | Peanut allergy | 2024-01 | 2025-07-02 |",
        "| Physio | Weekly shoulder rehab | 2024-01 | 2025-07-01 |",
        "| Met | Woodworking evening | 2023-01 | 2023-10-06 |",
      ],
      [
        "row 1: group=situation; known-by=said; evidence=chat:m1",
        "row 2: group=situation; known-by=said; evidence=chat:m2",
        "row 3: group=health; known-by=said; evidence=chat:m3",
        "row 4: group=health; known-by=document; evidence=mail:m4",
        "row 5: group=dates; known-by=observed; evidence=chat:m5",
      ].join(" | "),
    );

    const data = await runPlan(cli, wiki);
    const staleFacts = readRecordsArray(data["staleFacts"], "staleFacts");
    expect(staleFacts).toEqual([
      {
        rowNumber: 2,
        fact: "Lease",
        factGroup: "situation",
        asOf: "2025-12-30",
        mark: "confirmed",
        ageDays: 184,
        limitDays: 183,
      },
      {
        rowNumber: 4,
        fact: "Physio",
        factGroup: "health",
        asOf: "2025-07-01",
        mark: "confirmed",
        ageDays: 366,
        limitDays: 365,
      },
    ]);
    expect(
      readRecordsArray(data["uncitedFactRows"], "uncitedFactRows"),
    ).toEqual([]);
  });

  test("stale-fact-unflagged fires in both chapter plan --draft and chapter apply, and clears on check or confirmed As of with new evidence", async () => {
    const wiki = createChapterApplyWiki({
      noteText: chapterApplyPersonNote({
        recordId: "person_ada",
        summary: "Ada is a friend from the allotment garden.",
        relationship: "",
      }),
    });
    const stateHome = newStateHome();
    const cli = makeCli(stateHome, fixedClock);
    await pushBatchInProcess(cli, wiki, {
      version: 1,
      source: "chat",
      window: { from: "2026-04-01T00:00:00Z", through: "2026-07-02T10:00:00Z" },
      records: ["person_ada"],
      items: [
        {
          id: "chat-m2",
          kind: "interaction",
          record: "person_ada",
          channel: "direct",
          locator: "chat:m2",
          occurred: "2026-06-20T10:00:00Z",
        },
      ],
    });

    const staleMeta = "row 1: group=situation; known-by=said; evidence=chat:m1";
    await putStandingFacts(
      cli,
      wiki,
      ["| Lease | Negotiating renewal | 2024-01 | 2025-12-30 |"],
      staleMeta,
    );

    const initialPlan = await runPlan(cli, wiki);
    const windowLabel = String(initialPlan["windowLabel"]);
    const stems = await readPlanStems(cli, wiki);
    const newChapter = buildChapterBlock({
      heading: `${windowLabel} · A steady spring quarter`,
      summaryLine: `${stems.summaryStem} · approved by Owner`,
      claims: [],
      provenanceLine: `${stems.provenanceStem}; claim evidence none; approved ${closingDay} by Owner`,
    });
    const unchangedDraft = writeDraftFile(
      buildDraftSection(
        [
          standingFactsPlain([
            "| Lease | Negotiating renewal | 2024-01 | 2025-12-30 |",
          ]),
          newChapter,
        ],
        { summary: "Ada is a steady friend from the allotment garden." },
      ),
    );

    const planFindings = await draftFindingsOf(cli, wiki, unchangedDraft);
    expect(
      planFindings.some(
        (finding) =>
          finding["check"] === "draft-audit" &&
          finding["kind"] === "stale-fact-unflagged",
      ),
    ).toBe(true);

    const applyUnchanged = await runChapterApplyInProcess(
      cli,
      wiki,
      unchangedDraft,
    );
    expect(applyUnchanged.exitCode, applyUnchanged.envelope.message).toBe(3);
    const applyUnchangedData = readObject(
      applyUnchanged.envelope.result.data,
      "apply.data",
      (r) => r,
    );
    const applyFindings = readRecordsArray(
      applyUnchangedData["findings"],
      "apply.findings",
    );
    expect(
      applyFindings.some(
        (finding) =>
          finding["check"] === "draft-audit" &&
          finding["kind"] === "stale-fact-unflagged",
      ),
    ).toBe(true);

    const advancedWithoutNewEvidence = writeDraftFile(
      buildDraftSection(
        [
          [
            standingFactsPlain([
              "| Lease | Negotiating renewal | 2024-01 | 2026-07-02 |",
            ]),
            `provenance: ${staleMeta}`,
          ].join("\n"),
          newChapter,
        ],
        { summary: "Ada is a steady friend from the allotment garden." },
      ),
    );
    const noEvFindings = await draftFindingsOf(
      cli,
      wiki,
      advancedWithoutNewEvidence,
    );
    expect(noEvFindings.some((f) => f["kind"] === "stale-fact-unflagged")).toBe(
      true,
    );

    const markedCheckDraft = writeDraftFile(
      buildDraftSection(
        [
          standingFactsPlain([
            "| Lease | Negotiating renewal | 2024-01 | 2025-12-30 check |",
          ]),
          newChapter,
        ],
        { summary: "Ada is a steady friend from the allotment garden." },
      ),
    );
    const checkFindings = await draftFindingsOf(cli, wiki, markedCheckDraft);
    expect(
      checkFindings.some((f) => f["kind"] === "stale-fact-unflagged"),
    ).toBe(false);

    const updatedMeta =
      "row 1: group=situation; known-by=said; evidence=chat:m1, chat:m2";
    const confirmedDraft = writeDraftFile(
      buildDraftSection(
        [
          [
            standingFactsPlain([
              "| Lease | Negotiating renewal | 2024-01 | 2026-07-02 |",
            ]),
            `provenance: ${updatedMeta}`,
          ].join("\n"),
          newChapter,
        ],
        { summary: "Ada is a steady friend from the allotment garden." },
      ),
    );

    const planConfirmed = await runPlan(cli, wiki, confirmedDraft);
    const confirmedDraftObj = readObject(
      planConfirmed["draft"],
      "plan.draft",
      (r) => r,
    );
    expect(confirmedDraftObj["findings"]).toEqual([]);
    expect(confirmedDraftObj["status"]).toBe("awaiting-approval");

    const applyConfirmed = await runChapterApplyInProcess(
      cli,
      wiki,
      confirmedDraft,
    );
    expect(applyConfirmed.exitCode, applyConfirmed.envelope.message).toBe(0);
    const storeState = readItemStore(storeSelectionIn(stateHome));
    expect(storeState.kind).toBe("ok");
    if (storeState.kind !== "ok") throw new Error("Expected ok store");
    const storedEntry = storeState.value.blockEntries.find(
      (entry) => entry.blockKey === standingFactsHeading,
    );
    expect(storedEntry?.fields).toBe(updatedMeta);
  });

  test("refuses draft deleting row 1 or adding a new Standing facts block without provenance: in both chapter plan --draft and chapter apply", async () => {
    const wiki = createChapterApplyWiki({
      noteText: chapterApplyPersonNote({
        recordId: "person_ada",
        summary: "Ada is a friend from the allotment garden.",
        relationship: "",
      }),
    });
    const stateHome = newStateHome();
    const cli = makeCli(stateHome, fixedClock);
    const initialPlan = await runPlan(cli, wiki);
    const windowLabel = String(initialPlan["windowLabel"]);
    const stems = await readPlanStems(cli, wiki);
    const newChapter = buildChapterBlock({
      heading: `${windowLabel} · A steady spring quarter`,
      summaryLine: `${stems.summaryStem} · approved by Owner`,
      claims: [],
      provenanceLine: `${stems.provenanceStem}; claim evidence none; approved ${closingDay} by Owner`,
    });

    const newTableNoProv = writeDraftFile(
      buildDraftSection(
        [
          standingFactsPlain(["| Dog | Piper | 2025-09-14 | 2026-06-20 |"]),
          newChapter,
        ],
        { summary: "Ada is a steady friend from the allotment garden." },
      ),
    );
    const planNewFindings = await draftFindingsOf(cli, wiki, newTableNoProv);
    expect(
      planNewFindings.some((f) => f["kind"] === "provenance-missing"),
    ).toBe(true);
    const applyNew = await runChapterApplyInProcess(cli, wiki, newTableNoProv);
    expect(applyNew.exitCode, applyNew.envelope.message).toBe(3);

    await putStandingFacts(
      cli,
      wiki,
      [
        "| Partner | Jonah | 2025-09-14 | 2026-06-20 |",
        "| Dog | Piper | 2025-09-14 | 2026-06-20 |",
      ],
      "row 1: group=people-and-animals; known-by=said; evidence=chat:m1 | row 2: group=people-and-animals; known-by=said; evidence=chat:m2",
    );

    const deletedRowOne = writeDraftFile(
      buildDraftSection(
        [
          standingFactsPlain(["| Dog | Piper | 2025-09-14 | 2026-06-20 |"]),
          newChapter,
        ],
        { summary: "Ada is a steady friend from the allotment garden." },
      ),
    );
    const planDelFindings = await draftFindingsOf(cli, wiki, deletedRowOne);
    expect(
      planDelFindings.some(
        (f) =>
          f["kind"] === "provenance-missing" ||
          f["kind"] === "shape-provenance-malformed",
      ),
    ).toBe(true);
    const applyDel = await runChapterApplyInProcess(cli, wiki, deletedRowOne);
    expect(applyDel.exitCode, applyDel.envelope.message).toBe(3);
  });
});

describe("spec K ticket 1 AC 4: uncitedFactRows and privacy-level guard", () => {
  test("lists uncited fact-bearing in-window rows, omits trip/booking/commitment and cited rows, works without table, and filters high-privacy rows on normal notes", async () => {
    const wiki = recordedRelationshipWiki({ relationship: "" });
    const stateHome = newStateHome();
    const cli = makeCli(stateHome, "2026-07-04T10:00:00Z");

    const emptyData = await runPlan(cli, wiki);
    expect(readRecordsArray(emptyData["staleFacts"], "staleFacts")).toEqual([]);
    expect(
      readRecordsArray(emptyData["uncitedFactRows"], "uncitedFactRows"),
    ).toEqual([]);

    writeWeeklyLog2026(wiki, [
      "L1\t2026-02-10\t2026-W07\tperson_ada\tfact-new\tAdopted a dog named Piper\t-\tchat:m1\t-\t-\tnormal\t-",
      "L2\t2026-02-12\t2026-W07\tperson_ada\tfact-change\tMoved studio to Elm Lane\t-\tchat:m2\tL1\t-\tnormal\t-",
      "L3\t2026-02-14\t2026-W07\tperson_ada\thealth\tMentioned peanut allergy\t-\tchat:m3\t-\t-\tnormal\t-",
      "L4\t2026-02-16\t2026-W08\tperson_ada\tplan\tThinking about a kiln workshop\t2026-09\tchat:m4\t-\t-\tnormal\t-",
      "L5\t2026-02-18\t2026-W08\tperson_ada\ttrip\tWeekend trip to the coast\t2026-05-01..2026-05-03\tchat:m5\t-\t-\tnormal\t-",
      "L6\t2026-02-19\t2026-W08\tperson_ada\tbooking\tBooked dinner at Cedar Point\t2026-05-10\tchat:m6\t-\t-\tnormal\t-",
      "L7\t2026-02-20\t2026-W08\tperson_ada\tcommitment\tPromised to return blue jacket\t2026-05-15\tchat:m7\t-\t-\tnormal\t-",
      "L8\t2026-02-21\t2026-W08\tperson_ada\thealth\tPrivate specialist appointment\t-\tchat:m8\t-\t-\thigh\t-",
      "L9\t2026-07-03\t2026-W27\tperson_ada\tfact-new\tStarted evening pottery class\t-\tchat:m9\t-\t-\tnormal\t-",
    ]);

    const noTableData = await runPlan(cli, wiki);
    const noTableUncited = readRecordsArray(
      noTableData["uncitedFactRows"],
      "uncitedFactRows",
    );
    expect(noTableUncited.map((row) => row["id"])).toEqual([
      "L1",
      "L2",
      "L3",
      "L4",
    ]);

    await putStandingFacts(
      cli,
      wiki,
      ["| Dog | Border collie Piper | 2026-04-10 | 2026-04-10 |"],
      "row 1: group=people-and-animals; known-by=said; evidence=log L1",
    );

    const citedData = await runPlan(cli, wiki);
    const citedUncited = readRecordsArray(
      citedData["uncitedFactRows"],
      "uncitedFactRows",
    );
    expect(citedUncited.map((row) => row["id"])).toEqual(["L2", "L3", "L4"]);

    writeFileSync(
      join(wiki, "archetypes.json"),
      '{"formatVersion":1,"relationshipDefaults":{"friend":["care"]},"archetypes":{"care":{"version":1,"about":"Care.","privacyLevel":"high","sections":[],"kinds":[],"questions":[]}}}',
      "utf8",
    );
    const notePath = join(wiki, "wiki/people/ada-mercer.md");
    const highNote = chapterApplyPersonNote({
      recordId: "person_ada",
      summary: "Ada is a friend from the allotment garden.",
      relationship: "",
    });
    writeFileSync(notePath, highNote, "utf8");

    const highData = await runPlan(cli, wiki);
    const highUncited = readRecordsArray(
      highData["uncitedFactRows"],
      "uncitedFactRows",
    );
    expect(highUncited.map((row) => row["id"])).toEqual([
      "L1",
      "L2",
      "L3",
      "L4",
      "L8",
    ]);

    const badPrivacy = parseArchetypeTable({
      rawText:
        '{"formatVersion":1,"relationshipDefaults":{},"archetypes":{"care":{"version":1,"about":"Care.","privacyLevel":"High","sections":[],"kinds":[],"questions":[]}}}',
    });
    expect(badPrivacy.kind).toBe("invalid");
  });
});

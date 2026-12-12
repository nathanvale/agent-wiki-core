import { describe, expect, test } from "bun:test";
import {
  standingFactsHeader,
  standingFactsHeading,
} from "../src/relationship/fact-tables/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  chapterApplyPersonNote,
  createChapterApplyWiki,
  runChapterApplyInProcess,
} from "./support/chapter-apply.ts";
import { readRecordsArray } from "./support/chapter-plan.ts";
import {
  buildChapterBlock,
  buildDraftSection,
  readPlanStems,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { blockPutArgv } from "./support/relationship-recorded.ts";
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

async function setupChapterContext(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
) {
  const initialPlan = await runPlan(cli, wiki);
  const windowLabel = String(initialPlan["windowLabel"]);
  const stems = await readPlanStems(cli, wiki);
  return buildChapterBlock({
    heading: `${windowLabel} · A steady spring quarter`,
    summaryLine: `${stems.summaryStem} · approved by Owner`,
    claims: [],
    provenanceLine: `${stems.provenanceStem}; claim evidence none; approved ${closingDay} by Owner`,
  });
}

describe("standing facts draft provenance validation and row change detection", () => {
  test("refuses malformed, health-observed, and unaligned Standing facts provenance in both chapter plan --draft and chapter apply", async () => {
    const wiki = createChapterApplyWiki({
      noteText: chapterApplyPersonNote({
        recordId: "person_ada",
        summary: "Ada is a friend from the allotment garden.",
        relationship: "",
      }),
    });
    const stateHome = newStateHome();
    const cli = makeCli(stateHome);
    const newChapter = await setupChapterContext(cli, wiki);

    const cases = [
      {
        label: "garbage provenance",
        rows: ["| Dog | Piper | 2025-09-14 | 2026-06-20 |"],
        provenance: "garbage",
      },
      {
        label: "health observed provenance",
        rows: ["| Allergy | Peanut allergy | 2024-01 | 2026-06-20 |"],
        provenance: "row 1: group=health; known-by=observed; evidence=chat:m1",
      },
      {
        label: "missing row 2 metadata",
        rows: [
          "| Partner | Jonah | 2025-09-14 | 2026-06-20 |",
          "| Dog | Piper | 2025-09-14 | 2026-06-20 |",
        ],
        provenance:
          "row 1: group=people-and-animals; known-by=said; evidence=chat:m1",
      },
    ];

    for (const testCase of cases) {
      const draftPath = writeDraftFile(
        buildDraftSection(
          [
            [
              standingFactsPlain(testCase.rows),
              `provenance: ${testCase.provenance}`,
            ].join("\n"),
            newChapter,
          ],
          { summary: "Ada is a steady friend from the allotment garden." },
        ),
      );

      const planResult = await runPlan(cli, wiki, draftPath);
      const planDraft = readObject(planResult["draft"], "plan.draft", (r) => r);
      expect(planDraft["status"], testCase.label).toBe("findings");
      const planFindings = readRecordsArray(
        planDraft["findings"],
        "plan.draft.findings",
      );
      expect(
        planFindings.some(
          (finding) =>
            finding["check"] === "draft-audit" &&
            finding["kind"] === "provenance-malformed",
        ),
        testCase.label,
      ).toBe(true);

      const applyResult = await runChapterApplyInProcess(cli, wiki, draftPath);
      expect(
        applyResult.exitCode,
        `${testCase.label}: ${applyResult.envelope.message}`,
      ).toBe(3);
      const applyData = readObject(
        applyResult.envelope.result.data,
        "apply.data",
        (r) => r,
      );
      const applyFindings = readRecordsArray(
        applyData["findings"],
        "apply.findings",
      );
      expect(
        applyFindings.some(
          (finding) =>
            finding["check"] === "draft-audit" &&
            finding["kind"] === "provenance-malformed",
        ),
        testCase.label,
      ).toBe(true);
    }
  });

  test("refuses Value, Since, or As of date change without provenance: while allowing marking a stale row check without provenance:", async () => {
    const wiki = createChapterApplyWiki({
      noteText: chapterApplyPersonNote({
        recordId: "person_ada",
        summary: "Ada is a friend from the allotment garden.",
        relationship: "",
      }),
    });
    const stateHome = newStateHome();
    const cli = makeCli(stateHome);

    const put = await cli.inProcess(
      blockPutArgv(wiki, {
        key: standingFactsHeading,
        plain: standingFactsPlain([
          "| Lease | Negotiating renewal | 2024-01 | 2025-12-30 |",
        ]),
        appearance: "command",
        fields: "row 1: group=situation; known-by=said; evidence=chat:m1",
      }),
    );
    expect(put.kind).toBe("envelope");
    if (put.kind !== "envelope") throw new Error("Expected envelope");
    expect(put.exitCode, put.envelope.message).toBe(0);

    const newChapter = await setupChapterContext(cli, wiki);

    const changedRowCases = [
      {
        label: "value changed",
        row: "| Lease | Signed two-year renewal | 2024-01 | 2025-12-30 check |",
      },
      {
        label: "since changed",
        row: "| Lease | Negotiating renewal | 2024-02 | 2025-12-30 check |",
      },
      {
        label: "as of date changed",
        row: "| Lease | Negotiating renewal | 2024-01 | 2026-06-15 check |",
      },
    ];

    for (const testCase of changedRowCases) {
      const changedDraft = writeDraftFile(
        buildDraftSection([standingFactsPlain([testCase.row]), newChapter], {
          summary: "Ada is a steady friend from the allotment garden.",
        }),
      );

      const planChanged = await runPlan(cli, wiki, changedDraft);
      const planChangedDraft = readObject(
        planChanged["draft"],
        "plan.draft",
        (r) => r,
      );
      const planChangedFindings = readRecordsArray(
        planChangedDraft["findings"],
        "plan.draft.findings",
      );
      expect(
        planChangedFindings.some(
          (finding) =>
            finding["check"] === "draft-audit" &&
            finding["kind"] === "provenance-missing",
        ),
        testCase.label,
      ).toBe(true);

      const applyChanged = await runChapterApplyInProcess(
        cli,
        wiki,
        changedDraft,
      );
      expect(
        applyChanged.exitCode,
        `${testCase.label}: ${applyChanged.envelope.message}`,
      ).toBe(3);
    }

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
    const planCheck = await runPlan(cli, wiki, markedCheckDraft);
    const planCheckDraft = readObject(
      planCheck["draft"],
      "plan.draft",
      (r) => r,
    );
    expect(planCheckDraft["findings"]).toEqual([]);
    expect(planCheckDraft["status"]).toBe("awaiting-approval");

    const applyCheck = await runChapterApplyInProcess(
      cli,
      wiki,
      markedCheckDraft,
    );
    expect(applyCheck.exitCode, applyCheck.envelope.message).toBe(0);
  });
});

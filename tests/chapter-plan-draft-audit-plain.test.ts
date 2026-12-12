import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { pushBatchInProcess, recordedChapter } from "./support/chapter-plan.ts";
import {
  buildChapterBlock,
  buildDraftSection,
  createDraftAuditCli,
  draftAuditClock,
  draftAuditClosingDay,
  readPlanStems,
  writeDraftFile,
} from "./support/draft-audit.ts";
import {
  approvedChapterPlainWith,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import { root, spawnCliPlain, testTimeoutForCommands } from "./support/wiki.ts";

const realProcessTimeout = testTimeoutForCommands(6);
const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");

function realProcessEnv(
  stateHome: string,
  clock = draftAuditClock,
): Readonly<Record<string, string>> {
  return {
    XDG_STATE_HOME: stateHome,
    FIXTURE_WIKI_INGESTION: "on",
    FIXTURE_WIKI_RELATIONSHIP: "on",
    FIXTURE_WIKI_CLOCK: clock,
    FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
  };
}

async function setupPlainOutputWiki() {
  const marchHeading = "2026-03 March · Spring beds cleared";
  const marchSummary =
    "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada";
  const marchPlain = approvedChapterPlainWith(marchHeading, marchSummary);
  const standingPlain = [
    "### Standing facts",
    "",
    "| Fact | Value | Since | As of |",
    "| --- | --- | --- | --- |",
    "| Meeting spot | Saturday coffee at the allotment gate | 2026-04-10 | 2026-04-12 |",
  ].join("\n");

  const base = await writeRecordedBlocks([
    {
      key: "Standing facts",
      plain: standingPlain,
      appearance: "command",
      fields: "row 1: group=preferences; known-by=said; evidence=chat:1",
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
  const dueCli = createDraftAuditCli(base.stateHome, draftAuditClock);
  await pushBatchInProcess(dueCli, base.wiki, {
    version: 1,
    source: "chat",
    window: {
      from: "2026-04-01T00:00:00+01:00",
      through: "2026-05-01T00:00:00+01:00",
    },
    records: ["person_ada"],
    items: [
      {
        id: "chat-1",
        kind: "interaction",
        record: "person_ada",
        channel: "direct",
        locator: "chat:1",
        occurred: "2026-04-10T10:00:00+01:00",
      },
      {
        id: "chat-2",
        kind: "interaction",
        record: "person_ada",
        channel: "direct",
        locator: "chat:2",
        occurred: "2026-04-12T10:00:00+01:00",
      },
    ],
  });
  const stems = await readPlanStems(dueCli, base.wiki);
  return {
    wiki: base.wiki,
    stateHome: base.stateHome,
    stems,
    marchPlain,
    standingPlain,
  };
}

type PlainOutputWiki = Awaited<ReturnType<typeof setupPlainOutputWiki>>;

function runRealChapterPlan(input: {
  readonly fixture: PlainOutputWiki;
  readonly draftPath: string | null;
  readonly clock?: string;
}) {
  return spawnCliPlain(
    consumerCliPath,
    [
      "chapter",
      "plan",
      "--wiki",
      input.fixture.wiki,
      "--record",
      "person_ada",
      ...(input.draftPath === null ? [] : ["--draft", input.draftPath]),
    ],
    {
      timeoutMilliseconds: realProcessTimeout,
      extraEnv: realProcessEnv(input.fixture.stateHome, input.clock),
    },
  );
}

const updatedStanding = [
  "### Standing facts",
  "",
  "| Fact | Value | Since | As of |",
  "| --- | --- | --- | --- |",
  "| Meeting spot | Saturday coffee at the allotment gate | 2026-04-10 | 2026-04-12 |",
  "| Tool share | Return the pruning shears and seed packets | 2026-04-12 | 2026-04-12 |",
  "provenance: row 1: group=preferences; known-by=said; evidence=chat:1 | row 2: group=preferences; known-by=said; evidence=chat:2",
].join("\n");

function aprilChapter(fixture: PlainOutputWiki, claim: string): string {
  return buildChapterBlock({
    heading: "2026-04 April · Seedlings planted",
    summaryLine: `${fixture.stems.summaryStem} · approved by Ada`,
    claims: [claim],
    provenanceLine: `${fixture.stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
  });
}

const notDueClock = "2026-04-30T12:00:00Z";

function aprilPlanLines(input: { readonly due: boolean }): readonly string[] {
  const gapThrough = input.due ? "2026-04-30" : "2026-04-29";
  const evidenceBasis = input.due
    ? "v2:sha256:cbf0f4b599454929b7692c977198feaa82f4c4ba7f262cc8be9ebe003f15c8a9"
    : "v2:sha256:528a5d7f9bac8ee8325f6cc792af8ee33e08bfbe449da58e31152b09bdd88ea5";
  return [
    input.due
      ? "Chapter plan for person_ada: 2026-04 (2026-04-01 to 2026-04-30, due)."
      : "Chapter plan for person_ada: 2026-04 (2026-04-01 to 2026-04-30, not due; due on 2026-05-01).",
    "Window: 2026-04-01 to 2026-04-30 (Europe/Lisbon) [2026-04, monthly]",
    input.due
      ? "Cutoff: 2026-05-15T13:00:00+01:00"
      : "Cutoff: 2026-04-30T13:00:00+01:00",
    input.due ? "Status: due" : "Status: not due (due on 2026-05-01)",
    "Window label: 2026-04 April",
    "Archetypes: none",
    "Archetypes from: none",
    "Draft level: normal",
    input.due
      ? "Summary stem: 1 Apr to 30 Apr 2026 · 2 texts · 1 gap"
      : "Summary stem: 1 Apr to 30 Apr 2026 so far · 2 texts · 1 gap",
    `Provenance stem: window 2026-04-01 to 2026-04-30 Europe/Lisbon; counted 2 texts; written episodes 2; other episodes 0; reflections 0; coverage gaps mail 2026-04-01 to ${gapThrough}; read-through 2; evidence basis ${evidenceBasis}`,
    "Coverage gaps:",
    `- mail: 2026-04-01 to ${gapThrough}`,
    "Dangling locators:",
    "- 2026-03: 1 dangling locator",
    "Questions:",
    "- Was there time together that was not logged?",
    "- What was one warm moment from this chapter window?",
    "- Is anything unresolved between you?",
    "Cues:",
    "- Next",
    "- Open loop",
  ];
}

function stdoutOf(lines: readonly string[]): string {
  return `${lines.join("\n")}\n`;
}

const toolShareAdded =
  "| Tool share | Return the pruning shears and seed packets | 2026-04-12 | 2026-04-12 |";

describe("spec I check 8: plain output", () => {
  test(
    "a draft with findings prints its findings, changed lines, both summaries and the remaining count as a real process",
    async () => {
      const fixture = await setupPlainOutputWiki();
      const draftPath = writeDraftFile(
        buildDraftSection(
          [
            updatedStanding,
            aprilChapter(
              fixture,
              "- Observed: We met twice at the allotment and it felt flaky.",
            ),
            fixture.marchPlain,
          ],
          {
            summary:
              "Ada coordinates community garden plots and shared seedlings.",
          },
        ),
      );

      const run = runRealChapterPlan({ fixture, draftPath });
      expect(run.exitCode, run.stderr).toBe(0);
      expect(run.stderr).toBe("");
      expect(run.stdout).toBe(
        stdoutOf([
          ...aprilPlanLines({ due: true }),
          "Draft findings:",
          "- line 19 [relationship/label-word]: A label word describes the person rather than what happens between you.",
          "Changed lines:",
          `- added (line 12): ${toolShareAdded}`,
          "Summary (current): Ada coordinates community garden plots.",
          "Summary (proposed): Ada coordinates community garden plots and shared seedlings.",
          "Draft has 1 finding remaining.",
        ]),
      );
    },
    realProcessTimeout,
  );

  test(
    "a clean draft prints its changed lines, an unchanged summary and the approval sentence as a real process",
    async () => {
      const fixture = await setupPlainOutputWiki();
      const draftPath = writeDraftFile(
        buildDraftSection(
          [
            updatedStanding,
            aprilChapter(fixture, "- Observed: We met twice at the allotment."),
            fixture.marchPlain,
          ],
          { summary: "Ada coordinates community garden plots." },
        ),
      );

      const run = runRealChapterPlan({ fixture, draftPath });
      expect(run.exitCode, run.stderr).toBe(0);
      expect(run.stderr).toBe("");
      expect(run.stdout).toBe(
        stdoutOf([
          ...aprilPlanLines({ due: true }),
          "Changed lines:",
          `- added (line 12): ${toolShareAdded}`,
          "Summary: summary unchanged",
          "Draft awaits the owner's approval.",
        ]),
      );
    },
    realProcessTimeout,
  );

  test(
    "a not-due draft prints the due date, that only other blocks change, and no closes line as a real process",
    async () => {
      const fixture = await setupPlainOutputWiki();
      const draftPath = writeDraftFile(
        buildDraftSection([updatedStanding, fixture.marchPlain], {
          summary: null,
        }),
      );

      const run = runRealChapterPlan({
        fixture,
        draftPath,
        clock: notDueClock,
      });
      expect(run.exitCode, run.stderr).toBe(0);
      expect(run.stderr).toBe("");
      expect(run.stdout).toBe(
        stdoutOf([
          ...aprilPlanLines({ due: false }),
          "Chapter is not due; first due day is 2026-05-01. Only other blocks may change.",
          "Changed lines:",
          `- added (line 8): ${toolShareAdded}`,
          "Summary: summary unchanged",
          "Draft awaits the owner's approval.",
        ]),
      );
    },
    realProcessTimeout,
  );

  test(
    "negative control: chapter plan without --draft prints only plan lines with Status: not due (due on <dueOn>) and no closes or draft lines",
    async () => {
      const fixture = await setupPlainOutputWiki();

      const run = runRealChapterPlan({
        fixture,
        draftPath: null,
        clock: notDueClock,
      });
      expect(run.exitCode, run.stderr).toBe(0);
      expect(run.stderr).toBe("");
      expect(run.stdout).toBe(stdoutOf(aprilPlanLines({ due: false })));
    },
    realProcessTimeout,
  );
});

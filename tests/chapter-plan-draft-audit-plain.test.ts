import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { chapterPlanPlainLines } from "../src/relationship/chapter-plan/plain/rules.ts";
import { pushBatchInProcess, recordedChapter } from "./support/chapter-plan.ts";
import {
  buildChapterBlock,
  buildDraftSection,
  createDraftAuditCli,
  draftAuditClock,
  draftAuditClosingDay,
  readPlanStems,
  runChapterPlanDraftEnvelopeInProcess,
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
    dueCli,
    stems,
    marchPlain,
    standingPlain,
  };
}

describe("spec I check 8: plain output", () => {
  test(
    "draft with findings, clean draft and not-due draft render findings, changed lines, summary comparison and closing sentence in process and as a real process",
    async () => {
      const fixture = await setupPlainOutputWiki();
      const updatedStanding = [
        "### Standing facts",
        "",
        "| Fact | Value | Since | As of |",
        "| --- | --- | --- | --- |",
        "| Meeting spot | Saturday coffee at the allotment gate | 2026-04-10 | 2026-04-12 |",
        "| Tool share | Return the pruning shears and seed packets | 2026-04-12 | 2026-04-12 |",
        "provenance: row 1: group=preferences; known-by=said; evidence=chat:1 | row 2: group=preferences; known-by=said; evidence=chat:2",
      ].join("\n");

      const findingsChapter = buildChapterBlock({
        heading: "2026-04 April · Seedlings planted",
        summaryLine: `${fixture.stems.summaryStem} · approved by Ada`,
        claims: [
          "- Observed: We met twice at the allotment and it felt flaky.",
        ],
        provenanceLine: `${fixture.stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
      });
      const findingsDraftPath = writeDraftFile(
        buildDraftSection(
          [updatedStanding, findingsChapter, fixture.marchPlain],
          {
            summary:
              "Ada coordinates community garden plots and shared seedlings.",
          },
        ),
      );
      const findingsEnvelope = await runChapterPlanDraftEnvelopeInProcess(
        fixture.dueCli,
        fixture.wiki,
        findingsDraftPath,
      );
      const findingsLines = chapterPlanPlainLines(findingsEnvelope);
      expect(findingsLines).toContain("Draft findings:");
      expect(
        findingsLines.some(
          (line) =>
            line.includes("relationship") && line.includes("label-word"),
        ),
      ).toBe(true);
      expect(findingsLines).toContain("Changed lines:");
      expect(
        findingsLines.some((line) =>
          line.includes(
            "| Tool share | Return the pruning shears and seed packets | 2026-04-12 | 2026-04-12 |",
          ),
        ),
      ).toBe(true);
      expect(findingsLines).toContain(
        "Summary (current): Ada coordinates community garden plots.",
      );
      expect(findingsLines).toContain(
        "Summary (proposed): Ada coordinates community garden plots and shared seedlings.",
      );
      expect(findingsLines.at(-1)).toBe("Draft has 1 finding remaining.");

      const findingsReal = spawnCliPlain(
        consumerCliPath,
        [
          "chapter",
          "plan",
          "--wiki",
          fixture.wiki,
          "--record",
          "person_ada",
          "--draft",
          findingsDraftPath,
        ],
        {
          timeoutMilliseconds: realProcessTimeout,
          extraEnv: realProcessEnv(fixture.stateHome),
        },
      );
      expect(findingsReal.exitCode, findingsReal.stderr).toBe(0);
      expect(findingsReal.stderr).toBe("");
      expect(findingsReal.stdout).toBe(
        `${[findingsEnvelope.message, ...findingsLines].join("\n")}\n`,
      );

      const cleanChapter = buildChapterBlock({
        heading: "2026-04 April · Seedlings planted",
        summaryLine: `${fixture.stems.summaryStem} · approved by Ada`,
        claims: ["- Observed: We met twice at the allotment."],
        provenanceLine: `${fixture.stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
      });
      const cleanDraftPath = writeDraftFile(
        buildDraftSection([updatedStanding, cleanChapter, fixture.marchPlain], {
          summary: "Ada coordinates community garden plots.",
        }),
      );
      const cleanEnvelope = await runChapterPlanDraftEnvelopeInProcess(
        fixture.dueCli,
        fixture.wiki,
        cleanDraftPath,
      );
      const cleanLines = chapterPlanPlainLines(cleanEnvelope);
      expect(cleanLines.some((line) => line === "Draft findings:")).toBe(false);
      expect(cleanLines).toContain("Changed lines:");
      expect(cleanLines).toContain("Summary: summary unchanged");
      expect(cleanLines.at(-1)).toBe("Draft awaits the owner's approval.");

      const cleanReal = spawnCliPlain(
        consumerCliPath,
        [
          "chapter",
          "plan",
          "--wiki",
          fixture.wiki,
          "--record",
          "person_ada",
          "--draft",
          cleanDraftPath,
        ],
        {
          timeoutMilliseconds: realProcessTimeout,
          extraEnv: realProcessEnv(fixture.stateHome),
        },
      );
      expect(cleanReal.exitCode, cleanReal.stderr).toBe(0);
      expect(cleanReal.stderr).toBe("");
      expect(cleanReal.stdout).toBe(
        `${[cleanEnvelope.message, ...cleanLines].join("\n")}\n`,
      );

      const notDueClock = "2026-04-30T12:00:00Z";
      const notDueCli = createDraftAuditCli(fixture.stateHome, notDueClock);
      const notDueDraftPath = writeDraftFile(
        buildDraftSection([updatedStanding, fixture.marchPlain], {
          summary: null,
        }),
      );
      const notDueEnvelope = await runChapterPlanDraftEnvelopeInProcess(
        notDueCli,
        fixture.wiki,
        notDueDraftPath,
      );
      const notDueLines = chapterPlanPlainLines(notDueEnvelope);
      expect(notDueEnvelope.message).toContain("not due; due on 2026-05-01");
      expect(notDueEnvelope.message).not.toContain("closes");
      expect(notDueLines).toContain("Status: not due (due on 2026-05-01)");
      expect(
        notDueLines.some(
          (line) =>
            line.includes("not due") &&
            line.includes("2026-05-01") &&
            line.toLowerCase().includes("only other blocks"),
        ),
      ).toBe(true);
      expect(notDueLines).toContain("Summary: summary unchanged");
      expect(notDueLines.at(-1)).toBe("Draft awaits the owner's approval.");
      expect(notDueLines.join("\n")).not.toContain("closes");

      const notDueReal = spawnCliPlain(
        consumerCliPath,
        [
          "chapter",
          "plan",
          "--wiki",
          fixture.wiki,
          "--record",
          "person_ada",
          "--draft",
          notDueDraftPath,
        ],
        {
          timeoutMilliseconds: realProcessTimeout,
          extraEnv: realProcessEnv(fixture.stateHome, notDueClock),
        },
      );
      expect(notDueReal.exitCode, notDueReal.stderr).toBe(0);
      expect(notDueReal.stderr).toBe("");
      expect(notDueReal.stdout).toBe(
        `${[notDueEnvelope.message, ...notDueLines].join("\n")}\n`,
      );
    },
    realProcessTimeout,
  );

  test(
    "negative control: chapter plan without --draft prints only plan lines with Status: not due (due on <dueOn>) and no closes or draft lines",
    async () => {
      const fixture = await setupPlainOutputWiki();
      const notDueClock = "2026-04-30T12:00:00Z";
      const notDueCli = createDraftAuditCli(fixture.stateHome, notDueClock);

      const planOutcome = await notDueCli.inProcess([
        "chapter",
        "plan",
        "--wiki",
        fixture.wiki,
        "--record",
        "person_ada",
      ]);
      expect(planOutcome.kind).toBe("envelope");
      if (planOutcome.kind !== "envelope") {
        throw new Error("Expected envelope from chapter plan.");
      }
      expect(planOutcome.exitCode, planOutcome.envelope.message).toBe(0);
      expect(planOutcome.envelope.message).toContain(
        "not due; due on 2026-05-01",
      );
      expect(planOutcome.envelope.message).not.toContain("closes");

      const planLines = chapterPlanPlainLines(planOutcome.envelope);
      expect(planLines).toContain("Status: not due (due on 2026-05-01)");
      expect(planLines.join("\n")).not.toContain("closes");
      expect(planLines.join("\n")).not.toContain("Draft findings:");
      expect(planLines.join("\n")).not.toContain("Changed lines:");
      expect(planLines.join("\n")).not.toContain("Summary:");
      expect(planLines.join("\n")).not.toContain("Draft awaits");
      expect(planLines.join("\n")).not.toContain("only other blocks");

      const planReal = spawnCliPlain(
        consumerCliPath,
        ["chapter", "plan", "--wiki", fixture.wiki, "--record", "person_ada"],
        {
          timeoutMilliseconds: realProcessTimeout,
          extraEnv: realProcessEnv(fixture.stateHome, notDueClock),
        },
      );
      expect(planReal.exitCode, planReal.stderr).toBe(0);
      expect(planReal.stderr).toBe("");
      expect(planReal.stdout).toBe(
        `${[planOutcome.envelope.message, ...planLines].join("\n")}\n`,
      );
      expect(planReal.stdout).not.toContain("closes");
    },
    realProcessTimeout,
  );
});

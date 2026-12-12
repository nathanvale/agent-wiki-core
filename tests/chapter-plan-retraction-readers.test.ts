import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  pushBatchInProcess,
  readRecordsArray,
  runChapterPlanInProcess,
} from "./support/chapter-plan.ts";
import {
  buildChapterBlock,
  buildDraftSection,
  readPlanStems,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { mustPartyKey } from "./support/ingestion-plan.ts";
import { runFixtureProcess } from "./support/ingestion-wiki.ts";
import { readObject, readString } from "./support/json.ts";
import {
  approvedChapterPlainWith,
  chapterFields,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const fixedSecret = new Uint8Array(
  Array.from({ length: 32 }, (_, index) => index + 19),
);
const linkedParty = mustPartyKey("phone", "+61 491 570 202", fixedSecret);

function relationshipCli(stateHome: string, clockIso = "2026-05-05T10:00:00Z") {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date(clockIso),
    },
  });
}

async function runFamilyCheck(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
) {
  const check = await cli.inProcess(["family", "check", "--wiki", wiki]);
  expect(check.kind).toBe("envelope");
  if (check.kind !== "envelope") {
    throw new Error("Expected envelope from family check.");
  }
  expect(check.exitCode, check.envelope.message).toBe(0);
  return readFamilyCheckFindings(check.envelope.result.data);
}

function twoApprovedChapters() {
  return [
    {
      key: "2026-03 March",
      plain: approvedChapterPlainWith(
        "2026-03 March · Spring catch-up",
        "1 Mar to 31 Mar 2026 · 1 text · no gaps · approved by Ada",
      ),
      appearance: "approved" as const,
      fields: chapterFields({
        window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
        counted: "1 text",
        writtenEpisodes: "1",
        otherEpisodes: "0",
        reflections: "0",
        claimEvidence: "1: chat:mar-party-1, chat:mar-kept-1",
        readThrough: "4",
        approved: "2026-04-02 by Ada",
      }),
    },
    {
      key: "2026-02 February",
      plain: approvedChapterPlainWith(
        "2026-02 February · Winter check-in",
        "1 Feb to 28 Feb 2026 · 1 text · no gaps · approved by Ada",
      ),
      appearance: "approved" as const,
      fields: chapterFields({
        window: "2026-02-01 to 2026-02-28 Europe/Lisbon",
        counted: "1 text",
        writtenEpisodes: "1",
        otherEpisodes: "0",
        reflections: "0",
        claimEvidence:
          "1: chat:feb-retracted-1, chat:feb-retracted-2 | 2: chat:feb-retracted-1",
        readThrough: "2",
        approved: "2026-03-02 by Ada",
      }),
    },
  ];
}

describe("spec G check 4: readers and dangling locators", () => {
  test(
    "chapter plan omits retracted current-window items and lists earlier approved chapters in danglingLocators with ascending chapterKey and plain output",
    async () => {
      const { wiki, stateHome } = await writeRecordedBlocks(
        twoApprovedChapters(),
      );
      writeFileSync(
        join(wiki, "people-list.json"),
        JSON.stringify({
          version: 1,
          rows: [{ party: linkedParty, record: "person_ada" }],
        }),
      );
      const cli = relationshipCli(stateHome);

      await pushBatchInProcess(cli, wiki, {
        version: 1,
        source: "chat",
        window: {
          from: "2026-02-01T00:00:00Z",
          through: "2026-05-01T00:00:00Z",
        },
        records: ["person_ada"],
        parties: [linkedParty],
        items: [
          {
            id: "feb-1",
            kind: "interaction",
            record: "person_ada",
            locator: "chat:feb-retracted-1",
            occurred: "2026-02-10T10:00:00Z",
            channel: "direct",
          },
          {
            id: "feb-2",
            kind: "interaction",
            record: "person_ada",
            locator: "chat:feb-retracted-2",
            occurred: "2026-02-12T10:00:00Z",
            channel: "direct",
          },
          {
            id: "mar-party",
            kind: "interaction",
            party: linkedParty,
            locator: "chat:mar-party-1",
            occurred: "2026-03-10T10:00:00Z",
            channel: "direct",
          },
          {
            id: "mar-kept",
            kind: "interaction",
            record: "person_ada",
            locator: "chat:mar-kept-1",
            occurred: "2026-03-15T10:00:00Z",
            channel: "direct",
          },
          {
            id: "apr-kept",
            kind: "interaction",
            record: "person_ada",
            locator: "chat:apr-kept-1",
            occurred: "2026-04-10T10:00:00Z",
            channel: "direct",
          },
          {
            id: "apr-retracted",
            kind: "interaction",
            record: "person_ada",
            locator: "chat:apr-retracted-1",
            occurred: "2026-04-11T10:00:00Z",
            channel: "direct",
          },
        ],
      });

      const baselinePlan = readObject(
        await runChapterPlanInProcess(cli, wiki),
        "baselinePlan",
        (record) => record,
      );
      expect(baselinePlan["danglingLocators"]).toEqual([]);
      expect(
        readRecordsArray(baselinePlan["items"], "baseline.items").map(
          (item) => item["locator"],
        ),
      ).toEqual(["chat:apr-kept-1", "chat:apr-retracted-1"]);

      await pushBatchInProcess(cli, wiki, {
        version: 1,
        source: "chat",
        window: {
          from: "2026-04-01T00:00:00Z",
          through: "2026-05-01T00:00:00Z",
        },
        records: ["person_ada"],
        items: [],
        retractions: [
          { id: "feb-1", record: "person_ada" },
          { id: "feb-2", record: "person_ada" },
          { id: "apr-retracted", record: "person_ada" },
        ],
      });
      writeFileSync(
        join(wiki, "people-list.json"),
        JSON.stringify({ version: 1, rows: [] }),
      );

      const planAfter = readObject(
        await runChapterPlanInProcess(cli, wiki),
        "planAfter",
        (record) => record,
      );
      expect(
        readRecordsArray(planAfter["items"], "after.items").map(
          (item) => item["locator"],
        ),
      ).toEqual(["chat:apr-kept-1"]);
      expect(planAfter["counted"]).toEqual([{ name: "text", count: 1 }]);
      expect(planAfter["danglingLocators"]).toEqual([
        { chapterKey: "2026-02", count: 2 },
        { chapterKey: "2026-03", count: 1 },
      ]);

      const plainRun = runFixtureProcess(
        stateHome,
        ["chapter", "plan", "--wiki", wiki, "--record", "person_ada"],
        {
          extraEnv: {
            FIXTURE_WIKI_RELATIONSHIP: "on",
            FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
            FIXTURE_WIKI_CLOCK: "2026-05-05T10:00:00Z",
          },
        },
      );
      expect(plainRun.exitCode, plainRun.stderr).toBe(0);
      expect(plainRun.stderr).toBe("");
      expect(plainRun.stdout).toContain("Dangling locators:");
      expect(plainRun.stdout).toContain("2026-02: 2 dangling locators");
      expect(plainRun.stdout).toContain("2026-03: 1 dangling locator");
    },
    testTimeoutForCommands(4),
  );

  test(
    "fresh item ID sharing a retracted locator wins as eligible in chapter plan and draft audit",
    async () => {
      const { wiki, stateHome } = await writeRecordedBlocks([
        {
          key: "2026-03 March",
          plain: approvedChapterPlainWith(
            "2026-03 March · Shared locator",
            "1 Mar to 31 Mar 2026 · 1 text · no gaps · approved by Ada",
          ),
          appearance: "approved",
          fields: chapterFields({
            window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
            counted: "1 text",
            writtenEpisodes: "1",
            otherEpisodes: "0",
            reflections: "0",
            claimEvidence: "1: chat:shared-locator-1",
            readThrough: "1",
            approved: "2026-04-02 by Ada",
          }),
        },
      ]);
      const cli = relationshipCli(stateHome);

      await pushBatchInProcess(cli, wiki, {
        version: 1,
        source: "chat",
        window: {
          from: "2026-03-01T00:00:00Z",
          through: "2026-05-01T00:00:00Z",
        },
        records: ["person_ada"],
        items: [
          {
            id: "old-id",
            kind: "interaction",
            record: "person_ada",
            locator: "chat:shared-locator-1",
            occurred: "2026-04-10T10:00:00Z",
            channel: "direct",
          },
        ],
      });
      await pushBatchInProcess(cli, wiki, {
        version: 1,
        source: "chat",
        window: {
          from: "2026-04-01T00:00:00Z",
          through: "2026-05-01T00:00:00Z",
        },
        records: ["person_ada"],
        items: [
          {
            id: "fresh-id",
            kind: "interaction",
            record: "person_ada",
            locator: "chat:shared-locator-1",
            occurred: "2026-04-12T10:00:00Z",
            channel: "direct",
          },
        ],
        retractions: [{ id: "old-id", record: "person_ada" }],
      });

      const plan = readObject(
        await runChapterPlanInProcess(cli, wiki),
        "plan",
        (record) => record,
      );
      expect(plan["danglingLocators"]).toEqual([]);
      expect(
        readRecordsArray(plan["items"], "items").map((item) => item["locator"]),
      ).toEqual(["chat:shared-locator-1"]);
    },
    testTimeoutForCommands(3),
  );

  test(
    "plan --draft and chapter apply give locator-not-held for retracted locators while earlier chapter bytes and family check stay unchanged",
    async () => {
      const { wiki, stateHome } = await writeRecordedBlocks([
        {
          key: "2026-03 March",
          plain: approvedChapterPlainWith(
            "2026-03 March · Earlier approved",
            "1 Mar to 31 Mar 2026 · 1 text · no gaps · approved by Ada",
          ),
          appearance: "approved",
          fields: chapterFields({
            window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
            counted: "1 text",
            writtenEpisodes: "1",
            otherEpisodes: "0",
            reflections: "0",
            claimEvidence: "1: chat:retracted-claim-1",
            readThrough: "1",
            approved: "2026-04-02 by Ada",
          }),
        },
      ]);
      const notePath = join(wiki, "wiki/people/ada-mercer.md");
      const noteBytesBefore = readFileSync(notePath);
      const cli = relationshipCli(stateHome);

      await pushBatchInProcess(cli, wiki, {
        version: 1,
        source: "chat",
        window: {
          from: "2026-03-01T00:00:00Z",
          through: "2026-05-01T00:00:00Z",
        },
        records: ["person_ada"],
        items: [
          {
            id: "item-retracted",
            kind: "interaction",
            record: "person_ada",
            locator: "chat:retracted-claim-1",
            occurred: "2026-04-08T10:00:00Z",
            channel: "direct",
          },
          {
            id: "item-kept",
            kind: "interaction",
            record: "person_ada",
            locator: "chat:kept-claim-1",
            occurred: "2026-04-12T10:00:00Z",
            channel: "direct",
          },
        ],
      });
      await pushBatchInProcess(cli, wiki, {
        version: 1,
        source: "chat",
        window: {
          from: "2026-04-01T00:00:00Z",
          through: "2026-05-01T00:00:00Z",
        },
        records: ["person_ada"],
        items: [],
        retractions: [{ id: "item-retracted", record: "person_ada" }],
      });

      const stems = await readPlanStems(cli, wiki);
      const draftPath = writeDraftFile(
        buildDraftSection(
          [
            buildChapterBlock({
              heading: "2026-04 April · Spring check-in",
              summaryLine: `${stems.summaryStem} · approved by Ada`,
              claims: ["- Observed: We checked in about the garden plan."],
              provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:retracted-claim-1; approved 2026-05-05 by Ada`,
            }),
            approvedChapterPlainWith(
              "2026-03 March · Earlier approved",
              "1 Mar to 31 Mar 2026 · 1 text · no gaps · approved by Ada",
            ),
          ],
          { summary: "Ada is a friend from the allotment garden." },
        ),
      );

      const draftPlan = await cli.inProcess([
        "chapter",
        "plan",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
        "--draft",
        draftPath,
      ]);
      expect(draftPlan.kind).toBe("envelope");
      if (draftPlan.kind !== "envelope") return;
      expect(draftPlan.exitCode, draftPlan.envelope.message).toBe(0);
      const planData = readObject(
        draftPlan.envelope.result.data,
        "draftPlan.data",
        (record) => record,
      );
      const draft = readObject(
        planData["draft"],
        "draftPlan.draft",
        (record) => record,
      );
      expect(draft["status"]).toBe("findings");
      const draftKinds = readRecordsArray(
        draft["findings"],
        "draft.findings",
      ).map((finding) => readString(finding["kind"], "finding.kind"));
      expect(draftKinds).toContain("locator-not-held");

      const applyOutcome = await cli.inProcess([
        "chapter",
        "apply",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
        "--draft",
        draftPath,
      ]);
      expect(applyOutcome.kind).toBe("envelope");
      if (applyOutcome.kind !== "envelope") return;
      expect(applyOutcome.exitCode, applyOutcome.envelope.message).toBe(3);
      expect(applyOutcome.envelope.result.causeCode).toBe(
        "DOMAIN_WIKI_WRITE_REFUSED",
      );
      const applyData = readObject(
        applyOutcome.envelope.result.data,
        "apply.data",
        (record) => record,
      );
      const applyKinds = readRecordsArray(
        applyData["findings"],
        "apply.findings",
      ).map((finding) => readString(finding["kind"], "finding.kind"));
      expect(applyKinds).toContain("locator-not-held");

      expect(readFileSync(notePath)).toEqual(noteBytesBefore);
      const familyFindings = await runFamilyCheck(cli, wiki);
      expect(familyFindings).toEqual([]);
    },
    testTimeoutForCommands(4),
  );
});

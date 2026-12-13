import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pushBatchInProcess, recordedChapter } from "./support/chapter-plan.ts";
import {
  buildChapterBlock,
  buildDraftSection,
  createDraftAuditCli,
  draftAuditClock,
  draftAuditClosingDay,
  readDraftAudit,
  readPlanStems,
  runChapterPlanDraftInProcess,
  setupTwoChapterDraftAuditWiki,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { familyWikiFixture, runConsumerCli } from "./support/family-wiki.ts";
import { firstStoreId, newStateHome } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import {
  approvedChapterPlainWith,
  chapterFields,
  draftChapterPlainWith,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import {
  relationshipPersonNote,
  relationshipPersonTable,
} from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const realProcessTimeout = testTimeoutForCommands(5);

describe("spec I check 1: valid first chapter, append replacing draft chapter, discovery and real process", () => {
  test("discovers --draft on chapter plan", () => {
    const discovery = runConsumerCli(
      ["--discover-command", "fixture-wiki.chapter.plan"],
      realProcessTimeout,
      {
        FIXTURE_WIKI_INGESTION: "on",
        FIXTURE_WIKI_RELATIONSHIP: "on",
      },
    );
    expect(discovery.exitCode, discovery.envelope.message).toBe(0);
    const data = readObject(
      discovery.envelope.result.data,
      "discover-command data",
      (record) => record,
    );
    const input = readObject(data["input"], "discover input", (r) => r);
    const options = input["options"];
    if (!Array.isArray(options)) {
      throw new Error("Expected options array in discover-command.");
    }
    const optionNames = options.map(
      (entry: unknown) => readObject(entry, "option", (r) => r)["name"],
    );
    expect(optionNames).toEqual(["--wiki", "--record", "--draft", "--revise"]);
  });

  test("valid first chapter and valid append replacing a same-key draft chapter pass in process and as a real process", async () => {
    const firstWiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {
        "wiki/people/ada.md": relationshipPersonNote({
          recordId: "person_ada",
        }),
      },
      extraFiles: {
        "item-store-id.json": `${JSON.stringify({ version: 1, storeId: firstStoreId })}\n`,
      },
    });
    const firstStateHome = newStateHome();
    const firstCli = createDraftAuditCli(firstStateHome);
    const firstStems = await readPlanStems(firstCli, firstWiki);
    expect(firstStems.chapterKey).toBe("2025-11");

    const firstDraftPath = writeDraftFile(
      buildDraftSection([
        buildChapterBlock({
          heading: "2025-11 November · Quiet autumn catch-up",
          summaryLine: `${firstStems.summaryStem} · approved by Ada`,
          claims: [],
          provenanceLine: `${firstStems.provenanceStem}; claim evidence none; approved ${draftAuditClosingDay} by Ada`,
        }),
      ]),
    );

    const firstInProcess = await runChapterPlanDraftInProcess(
      firstCli,
      firstWiki,
      firstDraftPath,
    );
    expect(firstInProcess).toEqual({
      status: "awaiting-approval",
      findings: [],
    });

    const firstReal = runConsumerCli(
      [
        "chapter",
        "plan",
        "--wiki",
        firstWiki,
        "--record",
        "person_ada",
        "--draft",
        firstDraftPath,
      ],
      realProcessTimeout,
      {
        XDG_STATE_HOME: firstStateHome,
        FIXTURE_WIKI_INGESTION: "on",
        FIXTURE_WIKI_RELATIONSHIP: "on",
        FIXTURE_WIKI_CLOCK: draftAuditClock,
        FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
      },
    );
    expect(firstReal.exitCode, firstReal.envelope.message).toBe(0);
    expect(readDraftAudit(firstReal.envelope.result.data)).toEqual({
      status: "awaiting-approval",
      findings: [],
    });

    const marchPlain = approvedChapterPlainWith(
      "2026-03 March · Spring beds cleared",
      "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada",
    );
    const aprilDraftPlain = [
      "### 2026-04 April · draft, closes 1 May",
      "",
      "1 Apr to 20 Apr 2026 so far · 12 texts · no gaps · not yet approved",
      "Suggested moment: Seedlings planted",
      "",
      "- Observed: A flaky draft note that must be replaced by the new chapter.",
    ].join("\n");
    const appendBase = await writeRecordedBlocks([
      {
        key: "2026-04 April",
        plain: aprilDraftPlain,
        appearance: "draft",
        fields: chapterFields({
          window: "2026-04-01 to 2026-04-20 Europe/Lisbon",
          counted: "12 texts",
          writtenEpisodes: "2",
          otherEpisodes: "0",
          reflections: "0",
          approved: null,
        }),
      },
      recordedChapter({
        key: "2026-03 March",
        heading: "2026-03 March · Spring beds cleared",
        summaryLine:
          "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada",
        window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
        approved: "2026-04-02 by Ada",
        appearance: "approved",
      }),
    ]);
    const appendCli = createDraftAuditCli(appendBase.stateHome);
    await pushBatchInProcess(appendCli, appendBase.wiki, {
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
      ],
    });
    const appendStems = await readPlanStems(appendCli, appendBase.wiki);
    expect(appendStems.chapterKey).toBe("2026-04");

    const appendDraftPath = writeDraftFile(
      buildDraftSection([
        buildChapterBlock({
          heading: "2026-04 April · Seedlings planted",
          summaryLine: `${appendStems.summaryStem} · approved by Ada`,
          claims: [
            "- Observed: We traded tomato seedlings on Saturday morning.",
          ],
          provenanceLine: `${appendStems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
        }),
        marchPlain,
      ]),
    );

    const appendInProcess = await runChapterPlanDraftInProcess(
      appendCli,
      appendBase.wiki,
      appendDraftPath,
    );
    expect(appendInProcess).toEqual({
      status: "awaiting-approval",
      findings: [],
    });

    const appendReal = runConsumerCli(
      [
        "chapter",
        "plan",
        "--wiki",
        appendBase.wiki,
        "--record",
        "person_ada",
        "--draft",
        appendDraftPath,
      ],
      realProcessTimeout,
      {
        XDG_STATE_HOME: appendBase.stateHome,
        FIXTURE_WIKI_INGESTION: "on",
        FIXTURE_WIKI_RELATIONSHIP: "on",
        FIXTURE_WIKI_CLOCK: draftAuditClock,
        FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
      },
    );
    expect(appendReal.exitCode, appendReal.envelope.message).toBe(0);
    expect(readDraftAudit(appendReal.envelope.result.data)).toEqual({
      status: "awaiting-approval",
      findings: [],
    });
  });
});

describe("spec I check 2: relationship rules on new chapter vs earlier approved chapter", () => {
  test("label word and tone word backed only by written sources fire in plan --draft and family check for a new chapter, not for an earlier approved chapter", async () => {
    const earlierPlain = [
      "### 2026-03 March · Spring beds cleared",
      "",
      "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada",
      "",
      "- Observed: Earlier approved chapter used flaky and read as curt.",
    ].join("\n");
    const base = await writeRecordedBlocks([
      {
        key: "2026-03 March",
        plain: earlierPlain,
        appearance: "approved",
        fields: chapterFields({
          window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
          counted: "12 texts",
          writtenEpisodes: "2",
          otherEpisodes: "0",
          reflections: "0",
          claimEvidence: "1: chat:1",
          approved: "2026-04-02 by Ada",
        }),
      },
    ]);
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
          id: "chat-1",
          kind: "interaction",
          record: "person_ada",
          channel: "direct",
          locator: "chat:1",
          occurred: "2026-04-10T10:00:00+01:00",
        },
      ],
    });
    const stems = await readPlanStems(cli, base.wiki);

    const familyCheckBefore = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      base.wiki,
    ]);
    expect(familyCheckBefore.kind).toBe("envelope");
    if (familyCheckBefore.kind !== "envelope") {
      throw new Error("Expected envelope from family check.");
    }
    const earlierFamilyFindings = readFamilyCheckFindings(
      familyCheckBefore.envelope.result.data,
    ).filter((finding) => finding.check === "relationship");
    expect(earlierFamilyFindings).toEqual([]);

    const cleanDraftPath = writeDraftFile(
      buildDraftSection([
        buildChapterBlock({
          heading: "2026-04 April · Seedlings planted",
          summaryLine: `${stems.summaryStem} · approved by flaky approver`,
          claims: ["- Observed: We met at the allotment gate on Saturday."],
          provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by flaky approver`,
        }),
        earlierPlain,
      ]),
    );
    expect(
      await runChapterPlanDraftInProcess(cli, base.wiki, cleanDraftPath),
    ).toEqual({
      status: "awaiting-approval",
      findings: [],
    });

    const faultyDraftPath = writeDraftFile(
      buildDraftSection([
        buildChapterBlock({
          heading: "2026-04 April · Seedlings planted",
          summaryLine: `${stems.summaryStem} · approved by Ada`,
          claims: [
            "- Observed: They were flaky during the seed swap.",
            "- Inferred: The Tuesday message sounded curt.",
          ],
          provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:1 | 2: chat:1; approved ${draftAuditClosingDay} by Ada`,
        }),
        earlierPlain,
      ]),
    );
    const audit = await runChapterPlanDraftInProcess(
      cli,
      base.wiki,
      faultyDraftPath,
    );
    expect(audit.status).toBe("findings");
    expect(
      audit.findings.map((finding) => ({
        check: finding.check,
        kind: finding.kind,
        line: finding.line,
      })),
    ).toEqual([
      { check: "relationship", kind: "label-word", line: 11 },
      { check: "relationship", kind: "tone-unmarked", line: 12 },
    ]);

    const draftBlockPlain = draftChapterPlainWith(
      "2026-04 April · draft, closes 1 May",
      `${stems.summaryStem.replace("2026", "2026 so far")} · not yet approved`,
    ).replace(
      "- Observed: We checked in twice about the winter roster.",
      [
        "- Observed: They were flaky during the seed swap.",
        "- Inferred: The Tuesday message sounded curt.",
      ].join("\n"),
    );
    const familyCompareBase = await writeRecordedBlocks([
      {
        key: "2026-04 April",
        plain: draftBlockPlain,
        appearance: "draft",
        fields: `${stems.provenanceStem}; claim evidence 1: chat:1 | 2: chat:1`,
      },
      {
        key: "2026-03 March",
        plain: earlierPlain,
        appearance: "approved",
        fields: chapterFields({
          window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
          counted: "12 texts",
          writtenEpisodes: "2",
          otherEpisodes: "0",
          reflections: "0",
          claimEvidence: "1: chat:1",
          approved: "2026-04-02 by Ada",
        }),
      },
    ]);
    const familyCompareCli = createDraftAuditCli(familyCompareBase.stateHome);

    const familyCheckAfter = await familyCompareCli.inProcess([
      "family",
      "check",
      "--wiki",
      familyCompareBase.wiki,
    ]);
    expect(familyCheckAfter.kind).toBe("envelope");
    if (familyCheckAfter.kind !== "envelope") {
      throw new Error("Expected envelope from family check.");
    }
    const familyRelationshipKinds = readFamilyCheckFindings(
      familyCheckAfter.envelope.result.data,
    )
      .filter((finding) => finding.check === "relationship")
      .map((finding) => finding.kind);
    expect(familyRelationshipKinds).toEqual(["label-word", "tone-unmarked"]);
  });

  test("prose directly under ## Relationship reports shape-prose-line at its draft line, matching family check", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    const proseLine = "Stray prose under the heading.";
    const draftPath = writeDraftFile(
      buildDraftSection([
        proseLine,
        fixture.validNewBlock,
        fixture.marchPlain,
        fixture.febPlain,
      ]),
    );

    const audit = await runChapterPlanDraftInProcess(
      fixture.cli,
      fixture.wiki,
      draftPath,
    );
    expect(audit).toEqual({
      status: "findings",
      findings: [
        {
          check: "relationship",
          kind: "shape-prose-line",
          line: 7,
          detail:
            "Every line in a relationship block must be a single-line bullet.",
        },
      ],
    });

    const notePath = join(fixture.wiki, "wiki/people/ada-mercer.md");
    const noteText = readFileSync(notePath, "utf8");
    const updatedNote = noteText.replace(
      "## Relationship\n\n",
      `## Relationship\n\n${proseLine}\n\n`,
    );
    expect(updatedNote).not.toBe(noteText);
    writeFileSync(notePath, updatedNote, "utf8");

    const familyCheck = await fixture.cli.inProcess([
      "family",
      "check",
      "--wiki",
      fixture.wiki,
    ]);
    expect(familyCheck.kind).toBe("envelope");
    if (familyCheck.kind !== "envelope") {
      throw new Error("Expected envelope from family check.");
    }
    const familyRelationshipFindings = readFamilyCheckFindings(
      familyCheck.envelope.result.data,
    )
      .filter((finding) => finding.check === "relationship")
      .map((finding) => ({
        check: finding.check,
        kind: finding.kind,
        detail: finding.detail,
      }));
    expect(familyRelationshipFindings).toEqual([
      {
        check: "relationship",
        kind: "shape-prose-line",
        detail:
          "Every line in a relationship block must be a single-line bullet.",
      },
    ]);
  });
});

import { describe, expect, test } from "bun:test";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  buildDraftWithFrontMatter,
  createChapterApplyWiki,
  draftAuditClock,
  draftAuditClosingDay,
  pushAprilChatBatch,
  runChapterApplyInProcess,
} from "./support/chapter-apply.ts";
import { pushBatchInProcess } from "./support/chapter-plan.ts";
import {
  buildChapterBlock,
  readPlanStems,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

describe("spec O check 9: word-list stability", () => {
  test("a hand-typed chapter with a label word fails family check, a chapter written by chapter apply before the word joins labelWords gives zero label findings after, and a new chapter with that word afterward is refused", async () => {
    const newLabelWord = "brusque";
    const expandedLabelWords = [
      ...defaultCombinedRelationshipSettings.labelWords,
      newLabelWord,
    ];

    const handTypedWiki = createChapterApplyWiki({
      noteText: [
        "---",
        "family: person",
        'summary: "Ada is a friend from the allotment garden."',
        "created: 2026-01-10",
        "tags:",
        "  - wiki",
        "  - people",
        "record_id: person_ada",
        "contact_sources:",
        '  - "apple:ada-mercer"',
        "status: active",
        "relationship_types:",
        "  - friend",
        "---",
        "",
        "# Ada Mercer",
        "",
        "## Relationship",
        "",
        "### 2025-11 November · Seedlings planted",
        "",
        "1 Nov to 30 Nov 2025 · 2 texts · no gaps · approved by Ada",
        "",
        `- Observed: The exchange at the gate felt ${newLabelWord} on Saturday.`,
        "",
        "## My notes",
        "",
        "Shared tool shed key on the porch hook.",
        "",
      ].join("\n"),
    });
    const expandedHandCheckCli = fixtureWiki({
      environment: { XDG_STATE_HOME: newStateHome() },
      ingestion: true,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        labelWords: expandedLabelWords,
        chapterLength: "monthly",
        clock: () => new Date(draftAuditClock),
      },
    });
    const handCheck = await expandedHandCheckCli.inProcess([
      "family",
      "check",
      "--wiki",
      handTypedWiki,
    ]);
    expect(handCheck.kind).toBe("envelope");
    if (handCheck.kind !== "envelope") return;
    const handLabelFindings = readFamilyCheckFindings(
      handCheck.envelope.result.data,
    ).filter((finding) => finding.kind === "label-word");
    expect(handLabelFindings).toHaveLength(1);

    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki();
    const beforeWordCli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        chapterLength: "monthly",
        clock: () => new Date(draftAuditClock),
      },
    });
    await pushAprilChatBatch(beforeWordCli, wiki);
    const firstStems = await readPlanStems(beforeWordCli, wiki);
    const firstMonthName =
      firstStems.chapterKey === "2025-11" ? "November" : "April";
    const firstChapter = buildChapterBlock({
      heading: `${firstStems.chapterKey} ${firstMonthName} · Seedlings planted`,
      summaryLine: `${firstStems.summaryStem} · approved by Ada`,
      claims: [
        `- Observed: The exchange at the gate felt ${newLabelWord} on Saturday.`,
      ],
      provenanceLine: `${firstStems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
    });
    const summary =
      "Ada is a friend from the allotment who traded tomato seedlings in spring.";
    const firstDraftPath = writeDraftFile(
      buildDraftWithFrontMatter(summary, [firstChapter]),
    );
    const firstApplied = await runChapterApplyInProcess(
      beforeWordCli,
      wiki,
      firstDraftPath,
    );
    expect(firstApplied.exitCode, firstApplied.envelope.message).toBe(0);

    const afterWordCli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        labelWords: expandedLabelWords,
        chapterLength: "monthly",
        clock: () => new Date("2026-01-15T12:00:00Z"),
      },
    });
    const sealedCheck = await afterWordCli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(sealedCheck.kind).toBe("envelope");
    if (sealedCheck.kind !== "envelope") return;
    expect(
      readFamilyCheckFindings(sealedCheck.envelope.result.data).filter(
        (finding) => finding.kind === "label-word",
      ),
    ).toEqual([]);

    await pushBatchInProcess(afterWordCli, wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2025-12-01T00:00:00Z",
        through: "2026-01-01T00:00:00Z",
      },
      records: ["person_ada"],
      items: [
        {
          id: "chat-dec-1",
          kind: "interaction",
          record: "person_ada",
          channel: "direct",
          locator: "chat:dec-1",
          occurred: "2025-12-10T10:00:00Z",
        },
      ],
    });
    const nextStems = await readPlanStems(afterWordCli, wiki);
    const nextChapterWithWord = buildChapterBlock({
      heading: `${nextStems.chapterKey} December · Greenhouse framing`,
      summaryLine: `${nextStems.summaryStem} · approved by Ada`,
      claims: [
        `- Observed: The reply about timber sounded ${newLabelWord} on Tuesday.`,
      ],
      provenanceLine: `${nextStems.provenanceStem}; claim evidence 1: chat:dec-1; approved 2026-01-15 by Ada`,
    });
    const nextDraftPath = writeDraftFile(
      buildDraftWithFrontMatter(summary, [nextChapterWithWord, firstChapter]),
    );
    const nextRefused = await runChapterApplyInProcess(
      afterWordCli,
      wiki,
      nextDraftPath,
    );
    expect(nextRefused.exitCode, nextRefused.envelope.message).toBe(3);
    expect(nextRefused.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_REFUSED",
    );
    const refusedData = readObject(
      nextRefused.envelope.result.data,
      "label refusal data",
      (record) => record,
    );
    const findings = refusedData["findings"];
    expect(Array.isArray(findings)).toBe(true);
    if (!Array.isArray(findings)) return;
    expect(
      findings.some(
        (item) =>
          readObject(item, "finding", (record) => record)["kind"] ===
          "label-word",
      ),
    ).toBe(true);
  });
});

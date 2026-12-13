import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import {
  type BlockEntry,
  type ObservedBlock,
  type SectionRead,
  nativeBlockHandle,
  surfaceRevision,
} from "../src/note-surface/rules.ts";
import { resolveChapterPlanRevision } from "../src/relationship/chapter-plan/revision/rules.ts";
import { earlierChapterFindings } from "../src/relationship/draft-audit/earlier-chapters/rules.ts";
import { parseDraftSection } from "../src/relationship/draft-audit/parse/rules.ts";
import { draftAuditSection } from "../src/relationship/draft-audit/section/rules.ts";
import {
  type OpenReopenRequest,
  parseIsoInstant,
  parseOperationId,
  parseReopenReasonBrand,
} from "../src/shared/item-store/reopen-requests/rules.ts";
import {
  parseBlockSeal,
  parseChapterKey,
} from "../src/shared/item-store/rules.ts";
import { parseLocalDay } from "../src/shared/local-day/rules.ts";
import { parseHeaderOutcome } from "../src/shared/markdown-sections.ts";
import { sealForSealedText, sealOfBlock } from "../src/shared/section-seals.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  buildDraftWithFrontMatter,
  runChapterApplyInProcess,
  setupCleanFirstChapterWiki,
} from "./support/chapter-apply.ts";
import {
  runChapterReopenInProcess,
  setupApprovedChapterForReopen,
  writeReasonFile,
} from "./support/chapter-reopen.ts";
import { sectionForChapter } from "./support/chapter-revision.ts";
import {
  buildChapterBlock,
  readPlanStems,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { storePathIn } from "./support/ingestion-wiki.ts";
import { readObject, readString } from "./support/json.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { writeOpenRowsLogFile } from "./support/weekly-log-open-rows.ts";

const revisionClock = "2026-06-10T12:00:00Z";
const revisionDay = "2026-06-10";
const revisionReason = "Late reflection clarified the winter visit.";
const throughLine =
  "Ada is a friend from the allotment who shared seeds across winter.";
const baseStem =
  "counted 1 text; written episodes 1; other episodes 0; reflections 0; coverage gaps none; read-through 1";

function mustBrand<T>(value: T | null, label: string): T {
  if (value === null) throw new Error(`Expected valid ${label}`);
  return value;
}

function combineSections(sections: readonly SectionRead[]): SectionRead {
  const first = sections[0];
  if (first === undefined) {
    throw new Error("Expected at least one section");
  }
  return {
    ...first,
    note: {
      ...first.note,
      blocks: sections.flatMap((section) => [...section.note.blocks]),
    },
    entries: new Map(
      sections.flatMap((section) => [...section.entries.entries()]),
    ),
  };
}

describe("chapter revision plan and audit hardening", () => {
  test("refuses chapter plan --revise when open reopen request target_seal differs from in-force entry seal", async () => {
    const fixture = await setupApprovedChapterForReopen();
    const reasonPath = writeReasonFile(fixture.wiki, revisionReason);
    const opened = await runChapterReopenInProcess(fixture.applyFixture.cli, [
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      fixture.chapterKey,
      "--because-file",
      reasonPath,
    ]);
    expect(opened.exitCode, opened.envelope.message).toBe(0);

    const staleSeal = `v1:sha256:${"f".repeat(64)}`;
    const db = new Database(storePathIn(fixture.stateHome), {
      create: false,
      readwrite: true,
    });
    try {
      db.query(
        "UPDATE reopen_requests SET target_seal = ? WHERE record_id = 'person_ada' AND chapter_key = ?",
      ).run(staleSeal, fixture.chapterKey);
    } finally {
      db.close();
    }

    const res = await fixture.applyFixture.cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--revise",
      fixture.chapterKey,
    ]);
    expect(res.kind).toBe("envelope");
    if (res.kind !== "envelope") return;
    expect(res.exitCode, res.envelope.message).toBe(3);
    expect(res.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(res.envelope.message).toContain("Repair:");
    expect(res.envelope.message).toContain("--dismiss");
  });

  test("earlierChapterFindings does not exempt reopened chapter via foldedChapterKeys and gives --revise repair", () => {
    const novSection = sectionForChapter({
      heading: "2025-11 November · Seedlings planted",
      summaryLine: "1 Nov to 30 Nov 2025 · 1 text · no gaps · approved by Ada",
      provenanceFields: `window 2025-11-01 to 2025-11-30 Europe/Lisbon; ${baseStem}; evidence basis v2:sha256:${"b".repeat(64)}; claim evidence 1: chat:1; approved 2026-05-15 by Ada`,
      version: 1,
    });
    const decSection = sectionForChapter({
      heading: "2025-12 December · Winter check",
      summaryLine: "1 Dec to 31 Dec 2025 · 1 text · no gaps · approved by Ada",
      provenanceFields: `window 2025-12-01 to 2025-12-31 Europe/Lisbon; ${baseStem}; evidence basis v2:sha256:${"c".repeat(64)}; claim evidence 1: chat:1; approved 2026-05-15 by Ada`,
      version: 1,
    });
    const section = combineSections([decSection, novSection]);
    const decPlain = decSection.note.blocks[0]?.plain ?? "";
    const parsedDraft = parseDraftSection(
      `## Relationship\n\n${decPlain}\n`,
      "Relationship",
      parseHeaderOutcome,
    );
    expect(parsedDraft.kind).toBe("ok");
    if (parsedDraft.kind !== "ok") return;
    const spliced = draftAuditSection({
      section,
      sectionHeading: "Relationship",
      sectionHeadingLine: parsedDraft.sectionHeadingLine,
      draftBlocks: parsedDraft.blocks,
      unmarkedBlocks: parsedDraft.unmarkedBlocks,
      due: true,
      briefHeading: "The story so far",
      sealForText: sealForSealedText,
    });

    const reviseFindings = earlierChapterFindings({
      spliced,
      sectionHeadingLine: parsedDraft.sectionHeadingLine,
      foldedChapterKeys: new Set(["2025-11"]),
      revisedChapterKey: "2025-11",
    });
    expect(reviseFindings.map((finding) => finding.kind)).toEqual([
      "earlier-chapter-missing",
    ]);
    expect(reviseFindings[0]?.detail).toContain("chapter plan --revise");
    expect(reviseFindings[0]?.detail).not.toContain("unchanged");

    const ordinaryFindings = earlierChapterFindings({
      spliced,
      sectionHeadingLine: parsedDraft.sectionHeadingLine,
      foldedChapterKeys: new Set(),
      revisedChapterKey: "2025-12",
    });
    expect(ordinaryFindings.map((finding) => finding.kind)).toEqual([
      "earlier-chapter-missing",
    ]);
    expect(ordinaryFindings[0]?.detail).toContain("unchanged");
  });

  test("chapter plan --draft --revise evaluates pattern-confirmed sightings against the current open window", async () => {
    const first = await setupCleanFirstChapterWiki();
    const appliedFirst = await runChapterApplyInProcess(
      first.cli,
      first.wiki,
      first.draftPath,
    );
    expect(appliedFirst.exitCode, appliedFirst.envelope.message).toBe(0);

    const decStems = await readPlanStems(first.cli, first.wiki);
    const v1PlainBlock = [
      `### ${first.stems.chapterKey} November · Seedlings planted`,
      `${first.stems.summaryStem} · approved by Ada`,
      "",
      "- Observed: We traded tomato seedlings on Saturday morning.",
    ].join("\n");
    const decDraftBlock = buildChapterBlock({
      heading: `${decStems.chapterKey} December · Winter check`,
      summaryLine: `${decStems.summaryStem} · approved by Ada`,
      claims: ["- Observed: Checked the greenhouse latch before frost."],
      provenanceLine: `${decStems.provenanceStem}; claim evidence 1: chat:1; approved ${first.closingDay} by Ada`,
    });
    const secondDraftPath = writeDraftFile(
      buildDraftWithFrontMatter(throughLine, [decDraftBlock, v1PlainBlock]),
    );
    const appliedSecond = await runChapterApplyInProcess(
      first.cli,
      first.wiki,
      secondDraftPath,
    );
    expect(appliedSecond.exitCode, appliedSecond.envelope.message).toBe(0);

    writeOpenRowsLogFile(first.wiki, "2025.tsv", [
      "L1\t2025-12-10\t2025-W50\tperson_ada\tcare\tChecked in before frost.\t-\tchat:1\t-\t-\tnormal\t-",
    ]);
    writeOpenRowsLogFile(first.wiki, "2026.tsv", [
      "L2\t2026-01-10\t2026-W02\tperson_ada\tcare\tDropped off soup in January.\t-\tchat:1\t-\t-\tnormal\t-",
      "L3\t2026-06-10\t2026-W24\tperson_ada\tpattern-confirmed\tOwner confirmed care pattern.\t-\tchat:1\tL1, L2\t-\tnormal\t-",
    ]);

    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: first.stateHome },
      ingestion: true,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        chapterLength: "monthly",
        clock: () => new Date(revisionClock),
      },
    });
    const reasonPath = writeReasonFile(first.wiki, revisionReason);
    const opened = await runChapterReopenInProcess(cli, [
      "--wiki",
      first.wiki,
      "--record",
      "person_ada",
      "--reference",
      decStems.chapterKey,
      "--because-file",
      reasonPath,
    ]);
    expect(opened.exitCode, opened.envelope.message).toBe(0);

    const revisePlan = await cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      first.wiki,
      "--record",
      "person_ada",
      "--revise",
      decStems.chapterKey,
    ]);
    expect(revisePlan.kind).toBe("envelope");
    if (revisePlan.kind !== "envelope") return;
    expect(revisePlan.exitCode, revisePlan.envelope.message).toBe(0);
    const planData = readObject(
      revisePlan.envelope.result.data,
      "revisePlan",
      (value) => value,
    );
    const revisedDecBlock = [
      `### ${decStems.chapterKey} December · Winter care pattern`,
      `${readString(planData["summaryStem"], "summaryStem")} · approved by Ada${readString(planData["summaryRevisionTail"], "summaryRevisionTail")}`,
      `Revised because: ${revisionReason}`,
      "",
      "- Pattern: Ada checks in with practical help during cold snaps. Owner confirmed 2026-06-10.",
      `provenance: ${readString(planData["provenanceStem"], "provenanceStem")}; claim evidence 1: chapter 2025-11, chapter 2025-12, log L3; approved ${readString(planData["originalApprovedDate"], "originalApprovedDate")} by Ada; ${readString(planData["provenanceRevisionTail"], "provenanceRevisionTail")}`,
    ].join("\n");
    const reviseDraftPath = writeDraftFile(
      buildDraftWithFrontMatter(throughLine, [revisedDecBlock, v1PlainBlock]),
    );
    const audited = await cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      first.wiki,
      "--record",
      "person_ada",
      "--revise",
      decStems.chapterKey,
      "--draft",
      reviseDraftPath,
    ]);
    expect(audited.kind).toBe("envelope");
    if (audited.kind !== "envelope") return;
    expect(audited.exitCode, audited.envelope.message).toBe(0);
    const auditedData = readObject(
      audited.envelope.result.data,
      "auditedData",
      (value) => value,
    );
    const draft = readObject(auditedData["draft"], "draft", (value) => value);
    expect(draft["status"]).toBe("awaiting-approval");
    expect(draft["findings"]).toEqual([]);
  });

  test("resolveChapterPlanRevision fails closed when stored plainText has no approved chapter title", () => {
    const validPlain = [
      "### 2025-11 November · Seedlings planted",
      "1 Nov to 30 Nov 2025 · 1 text · no gaps · approved by Ada",
      "",
      "- Observed: Traded seedlings.",
    ].join("\n");
    const seal = mustBrand(
      parseBlockSeal(sealForSealedText(validPlain)),
      "seal",
    );
    const block: ObservedBlock = {
      key: "2025-11 November",
      plain: validPlain,
      sealedText: validPlain,
      appearance: { kind: "plain" },
      handle: nativeBlockHandle(),
      adapterKey: null,
    };
    const fields = `window 2025-11-01 to 2025-11-30 Europe/Lisbon; ${baseStem}; evidence basis v2:sha256:${"b".repeat(64)}; claim evidence 1: chat:1; approved 2026-05-15 by Ada`;
    const entry: BlockEntry = {
      seal,
      fields,
      writtenAt: "2026-05-15T12:00:00Z",
      route: "chapter apply",
      version: 1,
    };
    const section: SectionRead = {
      note: {
        recordId: "person_ada",
        section: "Relationship",
        location: { label: "people/ada.md", href: null },
        revision: surfaceRevision(),
        context: {
          title: "Ada Mercer",
          headerFields: { family: "person", record_id: "person_ada" },
          headings: [{ name: "Relationship", hasContent: true }],
        },
        blocks: [block],
        findings: [],
      },
      entries: new Map([["2025-11 November", entry]]),
      leftNote: [],
      pending: null,
    };
    const stamp = mustBrand(
      parseIsoInstant("2026-06-10T11:00:00.000Z"),
      "stamp",
    );
    const openRequest: OpenReopenRequest = {
      state: "open",
      recordId: "person_ada",
      chapterKey: mustBrand(parseChapterKey("2025-11"), "chapterKey"),
      reason: mustBrand(parseReopenReasonBrand(revisionReason), "reason"),
      proposedLines: [],
      targetSeal: seal,
      openedAt: stamp,
      updatedAt: stamp,
      operationId: mustBrand(parseOperationId("op-missing-heading"), "opId"),
    };
    const outcome = resolveChapterPlanRevision({
      mode: {
        kind: "revise",
        chapterKey: mustBrand(parseChapterKey("2025-11"), "chapterKey"),
      },
      recordId: "person_ada",
      section,
      matched: {
        matched: [
          {
            block,
            entry: {
              blockKey: "2025-11 November",
              seal,
              version: 1,
              fields,
              plainText: "Not a heading line\n- Observed: Traded seedlings.",
            },
          },
        ],
        missing: [],
      },
      reopenRequests: [openRequest],
      today: mustBrand(parseLocalDay(revisionDay), "today"),
      sealOf: sealOfBlock,
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.message).toContain(
      "Chapter 2025-11 block entry has no approved chapter title in its stored text. Repair:",
    );
  });
});

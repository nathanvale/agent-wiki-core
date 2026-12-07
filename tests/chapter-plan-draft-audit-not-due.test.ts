import { describe, expect, test } from "bun:test";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import type {
  BlockEntry,
  ObservedBlock,
  SectionRead,
} from "../src/note-surface/rules.ts";
import { nativeBlockHandle } from "../src/note-surface/rules.ts";
import { parseDraftSection } from "../src/relationship/draft-audit/parse/rules.ts";
import { draftAuditSection } from "../src/relationship/draft-audit/section/rules.ts";
import { runChapterApplyInProcess } from "./support/chapter-apply.ts";
import { pushBatchInProcess, recordedChapter } from "./support/chapter-plan.ts";
import {
  buildChapterBlock,
  buildDraftSection,
  createDraftAuditCli,
  readDraftAuditDetails,
  readPlanStems,
  runChapterPlanDraftDetailsInProcess,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { firstStoreId, newStateHome } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import {
  relationshipPersonNote,
  relationshipPersonTable,
} from "./support/relationship.ts";
import {
  approvedChapterPlainWith,
  chapterFields,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";

const lastDayClock = "2026-04-30T12:00:00Z";
const dueDayClock = "2026-05-01T12:00:00Z";
const dueDay = "2026-05-01";

async function setupNotDueWiki() {
  const marchHeading = "2026-03 March · Spring beds cleared";
  const marchSummary =
    "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada";
  const marchPlain = approvedChapterPlainWith(marchHeading, marchSummary);
  const aprilDraftPlain = [
    "### 2026-04 April · draft, closes 1 May",
    "",
    "1 Apr to 20 Apr 2026 so far · 2 texts · no gaps · not yet approved",
    "Suggested moment: Seedlings planted",
    "",
    "- Observed: We checked in about the seed trays.",
  ].join("\n");
  const briefPlain = [
    "### The story so far",
    "",
    "- **Next:** Saturday coffee at the allotment gate.",
    "- **Open loop:** Return the pruning shears.",
  ].join("\n");

  const base = await writeRecordedBlocks([
    {
      key: "The story so far",
      plain: briefPlain,
      appearance: "command",
      fields: "claim evidence 1: chat:1 | 2: chat:2",
    },
    {
      key: "2026-04 April",
      plain: aprilDraftPlain,
      appearance: "draft",
      fields: chapterFields({
        window: "2026-04-01 to 2026-04-20 Europe/Lisbon",
        counted: "2 texts",
        writtenEpisodes: "2",
        otherEpisodes: "0",
        reflections: "0",
        approved: null,
      }),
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

  const notDueCli = createDraftAuditCli(base.stateHome, lastDayClock);
  await pushBatchInProcess(notDueCli, base.wiki, {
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

  return {
    wiki: base.wiki,
    stateHome: base.stateHome,
    notDueCli,
    marchPlain,
    aprilDraftPlain,
    briefPlain,
  };
}

async function readDraftChapterPlainThroughSurface(
  wiki: string,
  blockKey: string,
): Promise<string | null> {
  const surface = obsidianNoteSurface({
    wikiRoot: wiki,
    families: ["person"],
  });
  const outcome = await surface.read("person_ada", "Relationship");
  expect(outcome.kind).toBe("read");
  if (outcome.kind !== "read") {
    throw new Error("Expected note surface read to succeed.");
  }
  const found = outcome.note.blocks.find((block) => block.key === blockKey);
  return found?.plain ?? null;
}

describe("spec I check 7: not due", () => {
  test("on the window last day a new chapter gives only new-chapter-too-soon naming dueOn even with a label word; on dueOn it gives no new-chapter-too-soon", async () => {
    const fixture = await setupNotDueWiki();
    const dueCli = createDraftAuditCli(fixture.stateHome, dueDayClock);
    const dueStems = await readPlanStems(dueCli, fixture.wiki);

    const newChapterWithLabel = buildChapterBlock({
      heading: "2026-04 April · Seedlings planted",
      summaryLine: `${dueStems.summaryStem} · approved by Ada`,
      claims: ["- Observed: We met twice at the allotment and it felt flaky."],
      provenanceLine: `${dueStems.provenanceStem}; claim evidence 1: chat:1; approved ${dueDay} by Ada`,
    });
    const draftPath = writeDraftFile(
      buildDraftSection([
        fixture.briefPlain,
        newChapterWithLabel,
        fixture.marchPlain,
      ]),
    );

    const lastDayAudit = await runChapterPlanDraftDetailsInProcess(
      fixture.notDueCli,
      fixture.wiki,
      draftPath,
    );
    expect(lastDayAudit.status).toBe("findings");
    expect(
      lastDayAudit.findings.map(({ check, kind, line }) => ({
        check,
        kind,
        line,
      })),
    ).toEqual([
      {
        check: "draft-audit",
        kind: "new-chapter-too-soon",
        line: 12,
      },
    ]);
    expect(lastDayAudit.findings[0]?.detail).toContain(dueDay);
    expect(lastDayAudit.findings[0]?.detail).toContain("Repair:");

    const applyRefusal = await runChapterApplyInProcess(
      fixture.notDueCli,
      fixture.wiki,
      draftPath,
    );
    expect(applyRefusal.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_REFUSED",
    );
    const refusalData = readObject(
      applyRefusal.envelope.result.data,
      "apply refusal data",
      (r) => r,
    );
    expect(refusalData["findings"]).toEqual(lastDayAudit.findings);

    const dueDayAudit = await runChapterPlanDraftDetailsInProcess(
      dueCli,
      fixture.wiki,
      draftPath,
    );
    expect(
      dueDayAudit.findings.some(
        (finding) => finding.kind === "new-chapter-too-soon",
      ),
    ).toBe(false);
    expect(
      dueDayAudit.findings.map(({ check, kind }) => ({ check, kind })),
    ).toEqual([{ check: "relationship", kind: "label-word" }]);
  });

  test("not-due brief-only edit passes with exact changedLines and chapter apply keeps the note draft chapter intact through the note surface", async () => {
    const fixture = await setupNotDueWiki();
    const draftChapterBefore = await readDraftChapterPlainThroughSurface(
      fixture.wiki,
      "2026-04 April",
    );
    expect(draftChapterBefore).not.toBeNull();
    expect(draftChapterBefore).toContain("2026-04 April · draft, closes 1 May");

    const updatedBrief = [
      "### The story so far",
      "",
      "- **Next:** Saturday coffee at the allotment gate.",
      "- **Open loop:** Return the pruning shears and seed packets.",
      "provenance: claim evidence 1: chat:1 | 2: chat:2",
    ].join("\n");
    const draftPath = writeDraftFile(
      buildDraftSection([updatedBrief, fixture.marchPlain], { summary: null }),
    );

    const audit = await runChapterPlanDraftDetailsInProcess(
      fixture.notDueCli,
      fixture.wiki,
      draftPath,
    );
    expect(audit).toEqual({
      status: "awaiting-approval",
      findings: [],
      changedLines: [
        {
          kind: "removed",
          text: "- **Open loop:** Return the pruning shears.",
        },
        {
          kind: "added",
          line: 6,
          text: "- **Open loop:** Return the pruning shears and seed packets.",
        },
      ],
      proposedSummary: {
        status: "unchanged",
        current: "Ada coordinates community garden plots.",
      },
    });

    const applied = await runChapterApplyInProcess(
      fixture.notDueCli,
      fixture.wiki,
      draftPath,
    );
    expect(applied.exitCode, applied.envelope.message).toBe(0);
    expect(applied.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");

    const draftChapterAfter = await readDraftChapterPlainThroughSurface(
      fixture.wiki,
      "2026-04 April",
    );
    expect(draftChapterAfter).toBe(draftChapterBefore);

    const reAudit = await fixture.notDueCli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--draft",
      draftPath,
    ]);
    expect(reAudit.kind).toBe("envelope");
    if (reAudit.kind !== "envelope") {
      throw new Error("Expected envelope from re-audit.");
    }
    expect(
      readDraftAuditDetails(reAudit.envelope.result.data).changedLines,
    ).toEqual([]);
  });

  test("unmarked brief reports empty changedLines when unchanged and exact removed plus added when one line changes", async () => {
    const marchHeading = "2026-03 March · Spring beds cleared";
    const marchSummary =
      "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada";
    const marchPlain = approvedChapterPlainWith(marchHeading, marchSummary);
    const unmarkedBrief = [
      "### The story so far",
      "",
      "- **Next:** Saturday coffee at the allotment gate.",
      "- **Open loop:** Return the pruning shears.",
    ].join("\n");

    const wiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {
        "wiki/people/ada-mercer.md": relationshipPersonNote({
          recordId: "person_ada",
          relationship: [unmarkedBrief, marchPlain].join("\n\n"),
        }),
      },
      extraFiles: {
        "item-store-id.json": `${JSON.stringify({ version: 1, storeId: firstStoreId })}\n`,
      },
    });
    const stateHome = newStateHome();
    const notDueCli = createDraftAuditCli(stateHome, lastDayClock);
    await pushBatchInProcess(notDueCli, wiki, {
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

    const unchangedDraftPath = writeDraftFile(
      buildDraftSection([unmarkedBrief, marchPlain], { summary: null }),
    );
    const unchangedAudit = await runChapterPlanDraftDetailsInProcess(
      notDueCli,
      wiki,
      unchangedDraftPath,
    );
    expect(unchangedAudit.status).toBe("awaiting-approval");
    expect(unchangedAudit.findings).toEqual([]);
    expect(unchangedAudit.changedLines).toEqual([]);

    const editedBrief = [
      "### The story so far",
      "",
      "- **Next:** Saturday coffee at the allotment gate.",
      "- **Open loop:** Return the pruning shears and seed packets.",
    ].join("\n");
    const editedDraftPath = writeDraftFile(
      buildDraftSection([editedBrief, marchPlain], { summary: null }),
    );
    const editedAudit = await runChapterPlanDraftDetailsInProcess(
      notDueCli,
      wiki,
      editedDraftPath,
    );
    expect(editedAudit.status).toBe("awaiting-approval");
    expect(editedAudit.findings).toEqual([]);
    expect(editedAudit.changedLines).toEqual([
      {
        kind: "removed",
        text: "- **Open loop:** Return the pruning shears.",
      },
      {
        kind: "added",
        line: 6,
        text: "- **Open loop:** Return the pruning shears and seed packets.",
      },
    ]);
  });

  test("not-due splice keeps the note draft chapter when a too-soon chapter shares its block key", async () => {
    const fixture = await setupNotDueWiki();
    const surface = obsidianNoteSurface({
      wikiRoot: fixture.wiki,
      families: ["person"],
    });
    const noteOutcome = await surface.read("person_ada", "Relationship");
    expect(noteOutcome.kind).toBe("read");
    if (noteOutcome.kind !== "read") {
      throw new Error("Expected note surface read to succeed.");
    }
    const noteDraftPlain = noteOutcome.note.blocks.find(
      (block) => block.key === "2026-04 April",
    )?.plain;
    expect(noteDraftPlain).toContain("2026-04 April · draft, closes 1 May");
    expect(noteDraftPlain).toContain("Suggested moment: Seedlings planted");
    const existingDraftEntry: BlockEntry = {
      seal: "draft-seal",
      fields: chapterFields({
        window: "2026-04-01 to 2026-04-20 Europe/Lisbon",
        counted: "2 texts",
        writtenEpisodes: "2",
        otherEpisodes: "0",
        reflections: "0",
        approved: null,
      }),
      writtenAt: "2026-04-20T00:00:00Z",
      route: "nightly",
      version: 1,
    };
    const section: SectionRead = {
      note: noteOutcome.note,
      entries: new Map([["2026-04 April", existingDraftEntry]]),
      leftNote: [],
      pending: null,
    };

    const proposedHeadings = [
      "2026-04 April · Seedlings planted",
      "2026-04 April · Garden check-in",
    ];
    for (const proposedHeading of proposedHeadings) {
      const proposedChapter = buildChapterBlock({
        heading: proposedHeading,
        summaryLine:
          "1 Apr to 30 Apr 2026 · 2 texts · no gaps · approved by Ada",
        claims: ["- Observed: We checked in about the seed trays."],
        provenanceLine: chapterFields({
          window: "2026-04-01 to 2026-04-30 Europe/Lisbon",
          counted: "2 texts",
          writtenEpisodes: "2",
          otherEpisodes: "0",
          reflections: "0",
          approved: `${dueDay} by Ada`,
        }),
      });
      const parsed = parseDraftSection(
        buildDraftSection(
          [fixture.briefPlain, proposedChapter, fixture.marchPlain],
          { summary: null },
        ),
        "Relationship",
        () => ({ kind: "none" }),
      );
      expect(parsed.kind).toBe("ok");
      if (parsed.kind !== "ok") {
        throw new Error("Expected draft section to parse.");
      }

      const notDueSplice = draftAuditSection({
        section,
        sectionHeading: "Relationship",
        sectionHeadingLine: parsed.sectionHeadingLine,
        draftBlocks: parsed.blocks,
        unmarkedBlocks: parsed.unmarkedBlocks,
        due: false,
        sealForText: (text) => `seal:${text.length}`,
      });
      const keptDraft = notDueSplice.splicedSection.note.blocks.find(
        (block) => block.key === "2026-04 April",
      );
      expect(keptDraft?.plain).toBe(noteDraftPlain);
      expect(notDueSplice.splicedSection.entries.get("2026-04 April")).toEqual(
        existingDraftEntry,
      );

      const dueSplice = draftAuditSection({
        section,
        sectionHeading: "Relationship",
        sectionHeadingLine: parsed.sectionHeadingLine,
        draftBlocks: parsed.blocks,
        unmarkedBlocks: parsed.unmarkedBlocks,
        due: true,
        sealForText: (text) => `seal:${text.length}`,
      });
      const replacedDraft = dueSplice.splicedSection.note.blocks.find(
        (block) => block.key === "2026-04 April",
      );
      expect(replacedDraft?.plain).toContain(`### ${proposedHeading}`);
      expect(replacedDraft?.plain).not.toBe(noteDraftPlain);
    }
  });

  test("not-due splice preserves a marked note draft chapter whose malformed heading has null chapterKey", async () => {
    const fixture = await setupNotDueWiki();
    const surface = obsidianNoteSurface({
      wikiRoot: fixture.wiki,
      families: ["person"],
    });
    const noteOutcome = await surface.read("person_ada", "Relationship");
    expect(noteOutcome.kind).toBe("read");
    if (noteOutcome.kind !== "read") {
      throw new Error("Expected note surface read to succeed.");
    }
    const malformedDraftKey = "2026-13 December";
    const malformedDraftPlain = [
      "### 2026-13 December · draft, closes 1 Jan",
      "",
      "1 Dec to 15 Dec 2026 so far · 1 text · no gaps · not yet approved",
      "",
      "- Observed: Malformed month draft chapter preserved for rules.",
    ].join("\n");
    const malformedDraftBlock: ObservedBlock = {
      key: malformedDraftKey,
      plain: malformedDraftPlain,
      sealedText: malformedDraftPlain,
      appearance: { kind: "plain" },
      handle: nativeBlockHandle(),
      adapterKey: null,
      line: 10,
    };
    const malformedDraftEntry: BlockEntry = {
      seal: "malformed-draft-seal",
      fields: chapterFields({
        window: "2026-12-01 to 2026-12-15 Europe/Lisbon",
        counted: "1 text",
        writtenEpisodes: "1",
        otherEpisodes: "0",
        reflections: "0",
        approved: null,
      }),
      writtenAt: "2026-12-15T00:00:00Z",
      route: "nightly",
      version: 1,
    };
    const section: SectionRead = {
      note: {
        ...noteOutcome.note,
        blocks: [...noteOutcome.note.blocks, malformedDraftBlock],
      },
      entries: new Map([[malformedDraftKey, malformedDraftEntry]]),
      leftNote: [],
      pending: null,
    };

    const parsed = parseDraftSection(
      buildDraftSection([fixture.briefPlain, fixture.marchPlain], {
        summary: null,
      }),
      "Relationship",
      () => ({ kind: "none" }),
    );
    expect(parsed.kind).toBe("ok");
    if (parsed.kind !== "ok") {
      throw new Error("Expected brief-only draft section to parse.");
    }

    const notDueSplice = draftAuditSection({
      section,
      sectionHeading: "Relationship",
      sectionHeadingLine: parsed.sectionHeadingLine,
      draftBlocks: parsed.blocks,
      unmarkedBlocks: parsed.unmarkedBlocks,
      due: false,
      sealForText: (text) => `seal:${text.length}`,
    });

    const keptMalformedDraft = notDueSplice.splicedSection.note.blocks.find(
      (block) => block.key === malformedDraftKey,
    );
    expect(keptMalformedDraft?.plain).toBe(malformedDraftPlain);
    expect(notDueSplice.splicedSection.entries.get(malformedDraftKey)).toEqual(
      malformedDraftEntry,
    );
  });
});

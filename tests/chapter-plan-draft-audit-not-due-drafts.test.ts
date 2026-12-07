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
import { recordedChapter } from "./support/chapter-plan.ts";
import { buildDraftSection } from "./support/draft-audit.ts";
import {
  approvedChapterPlainWith,
  chapterFields,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";

describe("spec I check 7: not due", () => {
  test("not-due splice preserves a marked note draft chapter whose malformed heading has null chapterKey", async () => {
    const marchHeading = "2026-03 March · Spring beds cleared";
    const marchSummary =
      "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada";
    const marchPlain = approvedChapterPlainWith(marchHeading, marchSummary);
    const briefPlain = [
      "### The story so far",
      "",
      "- **Next:** Saturday coffee at the allotment gate.",
    ].join("\n");
    const base = await writeRecordedBlocks([
      {
        key: "The story so far",
        plain: briefPlain,
        appearance: "command",
        fields: "claim evidence 1: chat:1",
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

    const surface = obsidianNoteSurface({
      wikiRoot: base.wiki,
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
      buildDraftSection([briefPlain, marchPlain], { summary: null }),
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

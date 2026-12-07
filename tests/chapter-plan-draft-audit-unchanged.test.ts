import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { recordedChapter } from "./support/chapter-plan.ts";
import {
  buildChapterBlock,
  buildDraftSection,
  createDraftAuditCli,
  draftAuditClosingDay,
  readPlanStems,
  runChapterPlanDraftInProcess,
  setupTwoChapterDraftAuditWiki,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import {
  firstStoreId,
  newStateHome,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import {
  approvedChapterPlainWith,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import {
  relationshipPersonNote,
  relationshipPersonTable,
} from "./support/relationship.ts";

function sha256OfFile(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

describe("spec I check 8: audit writes nothing to the store or note", () => {
  test("no audit creates a store file, changes a clean store's bytes, or writes the note", async () => {
    const emptyWiki = familyWikiFixture({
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
    const emptyStateHome = newStateHome();
    const emptyStorePath = storePathIn(emptyStateHome, firstStoreId);
    const emptyNotePath = join(emptyWiki, "wiki/people/ada.md");
    const emptyNoteHashBefore = sha256OfFile(emptyNotePath);

    const emptyCli = createDraftAuditCli(emptyStateHome);
    const emptyStems = await readPlanStems(emptyCli, emptyWiki);
    const emptyDraftPath = writeDraftFile(
      buildDraftSection([
        buildChapterBlock({
          heading: "2025-11 November · Quiet autumn catch-up",
          summaryLine: `${emptyStems.summaryStem} · approved by Ada`,
          claims: [],
          provenanceLine: `${emptyStems.provenanceStem}; claim evidence none; approved ${draftAuditClosingDay} by Ada`,
        }),
      ]),
    );
    expect(
      await runChapterPlanDraftInProcess(emptyCli, emptyWiki, emptyDraftPath),
    ).toEqual({
      status: "awaiting-approval",
      findings: [],
    });
    expect(existsSync(emptyStorePath)).toBe(false);
    expect(sha256OfFile(emptyNotePath)).toBe(emptyNoteHashBefore);

    const recordedBase = await writeRecordedBlocks([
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
    const recordedStorePath = storePathIn(recordedBase.stateHome, firstStoreId);
    const recordedNotePath = join(
      recordedBase.wiki,
      "wiki/people/ada-mercer.md",
    );
    const storeHashBefore = sha256OfFile(recordedStorePath);
    const noteHashBefore = sha256OfFile(recordedNotePath);

    const recordedCli = createDraftAuditCli(recordedBase.stateHome);
    const recordedStems = await readPlanStems(recordedCli, recordedBase.wiki);
    const marchPlain = approvedChapterPlainWith(
      "2026-03 March · Spring beds cleared",
      "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada",
    );
    const recordedDraftPath = writeDraftFile(
      buildDraftSection([
        buildChapterBlock({
          heading: "2026-04 April · Seedlings planted",
          summaryLine: `${recordedStems.summaryStem} · approved by Ada`,
          claims: [],
          provenanceLine: `${recordedStems.provenanceStem}; claim evidence none; approved ${draftAuditClosingDay} by Ada`,
        }),
        marchPlain,
      ]),
    );
    expect(
      await runChapterPlanDraftInProcess(
        recordedCli,
        recordedBase.wiki,
        recordedDraftPath,
      ),
    ).toEqual({
      status: "awaiting-approval",
      findings: [],
    });
    expect(sha256OfFile(recordedStorePath)).toBe(storeHashBefore);
    expect(sha256OfFile(recordedNotePath)).toBe(noteHashBefore);
  });
});

describe("spec I check 8: no write with locators", () => {
  test("auditing a draft with held and not-held locators creates no store file, leaves clean store bytes unchanged, and writes no note", async () => {
    const emptyWiki = familyWikiFixture({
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
    const emptyStateHome = newStateHome();
    const emptyStorePath = storePathIn(emptyStateHome, firstStoreId);
    const emptyNotePath = join(emptyWiki, "wiki/people/ada.md");
    const emptyNoteHashBefore = sha256OfFile(emptyNotePath);

    const emptyCli = createDraftAuditCli(emptyStateHome);
    const emptyStems = await readPlanStems(emptyCli, emptyWiki);
    const emptyDraftPath = writeDraftFile(
      buildDraftSection([
        buildChapterBlock({
          heading: "2025-11 November · Quiet autumn catch-up",
          summaryLine: `${emptyStems.summaryStem} · approved by Ada`,
          claims: ["- Observed: We met near the park."],
          provenanceLine: `${emptyStems.provenanceStem}; claim evidence 1: chat:missing; approved ${draftAuditClosingDay} by Ada`,
        }),
      ]),
    );
    const emptyAudit = await runChapterPlanDraftInProcess(
      emptyCli,
      emptyWiki,
      emptyDraftPath,
    );
    expect(emptyAudit.status).toBe("findings");
    expect(
      emptyAudit.findings.map(({ check, kind, line }) => ({
        check,
        kind,
        line,
      })),
    ).toEqual([{ check: "draft-audit", kind: "locator-not-held", line: 11 }]);
    expect(existsSync(emptyStorePath)).toBe(false);
    expect(sha256OfFile(emptyNotePath)).toBe(emptyNoteHashBefore);

    const fixture = await setupTwoChapterDraftAuditWiki();
    const cleanStorePath = storePathIn(fixture.stateHome, firstStoreId);
    const cleanNotePath = join(fixture.wiki, "wiki/people/ada-mercer.md");
    const storeHashBefore = sha256OfFile(cleanStorePath);
    const noteHashBefore = sha256OfFile(cleanNotePath);

    const mixedDraftPath = writeDraftFile(
      buildDraftSection([
        buildChapterBlock({
          heading: "2026-04 April · Seedlings planted",
          summaryLine: `${fixture.stems.summaryStem} · approved by Ada`,
          claims: [
            "- Observed: We met at the allotment gate.",
            "- Observed: We planned a May visit.",
          ],
          provenanceLine: `${fixture.stems.provenanceStem}; claim evidence 1: chat:1 | 2: chat:missing; approved ${draftAuditClosingDay} by Ada`,
        }),
        fixture.marchPlain,
        fixture.febPlain,
      ]),
    );
    const mixedAudit = await runChapterPlanDraftInProcess(
      fixture.cli,
      fixture.wiki,
      mixedDraftPath,
    );
    expect(mixedAudit.status).toBe("findings");
    expect(
      mixedAudit.findings.map(({ check, kind, line }) => ({
        check,
        kind,
        line,
      })),
    ).toEqual([{ check: "draft-audit", kind: "locator-not-held", line: 12 }]);
    expect(sha256OfFile(cleanStorePath)).toBe(storeHashBefore);
    expect(sha256OfFile(cleanNotePath)).toBe(noteHashBefore);
  });
});

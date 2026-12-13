import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildDraftWithFrontMatter,
  standingFactsBlock,
} from "./support/chapter-apply.ts";
import {
  buildRevisedChapterBlock,
  extractMarkedBlockText,
  independentSealOfBlockKey,
  openReopenForChapter,
  parseFrontMatterField,
  readRawBlockEntriesForKey,
  readRevisionPlanStems,
  revisionDay,
  revisionReason,
  revisionThroughLine,
  runChapterApplyReviseInProcess,
  setupTwoChapterWiki,
} from "./support/chapter-apply-revision.ts";
import {
  readPendingPublicationsCount,
  readRawReopenRows,
} from "./support/chapter-reopen.ts";
import { writeDraftFile } from "./support/draft-audit.ts";
import { testTimeoutForCommands } from "./support/fixture-process.ts";
import { parseJsonRecord, readList, readObject } from "./support/json.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import { root } from "./support/wiki.ts";

describe("spec W AC 1 & AC 4: chapter apply --revise contract, latest and earlier chapter revisions", () => {
  test("recorded-surface.json declares --revise on chapter apply with requires constraint on --draft, and --revise without --draft is refused", async () => {
    const surface = parseJsonRecord(
      readFileSync(join(root, "recorded-surface.json"), "utf8"),
      "recorded-surface.json",
    );
    const fixtureDiscovery = readObject(
      surface["fixtureDiscovery"],
      "fixtureDiscovery",
      (value) => value,
    );
    const result = readObject(
      fixtureDiscovery["result"],
      "fixtureDiscovery.result",
      (value) => value,
    );
    const data = readObject(
      result["data"],
      "fixtureDiscovery.result.data",
      (value) => value,
    );
    const commands = readList(data["commands"], "commands");
    const chapterApply = commands
      .map((entry) => readObject(entry, "command", (value) => value))
      .find((entry) => {
        const meta = readObject(entry["command"], "command.command", (v) => v);
        return meta["commandIdentity"] === "fixture-wiki.chapter.apply";
      });
    expect(chapterApply).toBeDefined();
    const input = readObject(
      chapterApply?.["input"],
      "input",
      (value) => value,
    );
    const options = readList(input["options"], "options").map((entry) =>
      readObject(entry, "option", (value) => value),
    );
    expect(options.map((opt) => opt["name"])).toContain("--revise");
    const constraints = readList(input["constraints"], "constraints");
    expect(constraints).toContainEqual({
      kind: "requires",
      ifPresent: "--revise",
      thenPresent: "--draft",
    });

    const fixture = await setupTwoChapterWiki();
    const missingDraft = await fixture.cli.inProcess([
      "chapter",
      "apply",
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--revise",
      fixture.novKey,
    ]);
    expect(missingDraft.kind).toBe("envelope");
    if (missingDraft.kind === "envelope") {
      expect(missingDraft.exitCode, missingDraft.envelope.message).toBe(2);
    }
  });

  test(
    "revising the latest approved chapter writes version 2 keeping version 1 whole, keeps block ID and date part across a new moment title, rewrites summary and updated, and chapter show prints v2",
    async () => {
      const fixture = await setupTwoChapterWiki({ includeStandingFacts: true });
      const novBefore = extractMarkedBlockText(
        fixture.noteTextBefore,
        `${fixture.novKey} November`,
      );
      const v1RowsBefore = readRawBlockEntriesForKey(
        fixture.storePath,
        `${fixture.decKey} December`,
      );
      expect(v1RowsBefore).toHaveLength(1);
      const v1Row = v1RowsBefore[0];

      await openReopenForChapter({
        cli: fixture.cli,
        wiki: fixture.wiki,
        chapterKey: fixture.decKey,
      });
      const plan = await readRevisionPlanStems(
        fixture.cli,
        fixture.wiki,
        fixture.decKey,
      );
      const revisedDecBlock = buildRevisedChapterBlock({
        heading: `${fixture.decKey} December · Mulch and seed swap`,
        summaryLine: `${plan.summaryStem} · approved by Ada${plan.summaryRevisionTail}`,
        reason: plan.revisionReason,
        claims: [
          "- Observed: We checked in about winter mulch and planned a spring seed swap.",
        ],
        provenanceLine: `${plan.provenanceStem}; claim evidence 1: chat:1; approved ${plan.originalApprovedDate} by Ada; ${plan.provenanceRevisionTail}`,
      });
      const draftPath = writeDraftFile(
        buildDraftWithFrontMatter(revisionThroughLine, [
          standingFactsBlock(),
          revisedDecBlock,
          fixture.novPlainBlock,
        ]),
      );

      const applied = await runChapterApplyReviseInProcess({
        cli: fixture.cli,
        wiki: fixture.wiki,
        draftPath,
        chapterKey: fixture.decKey,
      });
      expect(applied.exitCode, applied.envelope.message).toBe(0);
      expect(applied.envelope.result.effects).toEqual({
        completed: ["relationship-section.write"],
        remaining: [],
        uncertain: [],
        inventoryComplete: true,
      });
      expect(applied.envelope.result.data).toMatchObject({
        status: "written",
        chapterKey: fixture.decKey,
      });

      const noteAfter = readFileSync(fixture.notePath, "utf8");
      const decBlockAfter = extractMarkedBlockText(
        noteAfter,
        `${fixture.decKey} December`,
      );
      expect(decBlockAfter).toContain(
        `> [!success]- ${fixture.decKey} December · Mulch and seed swap`,
      );
      expect(decBlockAfter).toContain(`Revised because: ${revisionReason}`);
      expect(decBlockAfter).toContain(`^c-${fixture.decKey}`);
      expect(noteAfter).not.toContain("%%");
      expect(noteAfter).not.toContain("provenance:");
      expect({
        summary: parseFrontMatterField(noteAfter, "summary"),
        updated: parseFrontMatterField(noteAfter, "updated"),
        lastChapter: parseFrontMatterField(noteAfter, "last_chapter"),
      }).toEqual({
        summary: revisionThroughLine,
        updated: revisionDay,
        lastChapter: fixture.decKey,
      });
      expect(
        extractMarkedBlockText(noteAfter, `${fixture.novKey} November`),
      ).toBe(novBefore);

      const entriesAfter = readRawBlockEntriesForKey(
        fixture.storePath,
        `${fixture.decKey} December`,
      );
      expect(entriesAfter).toHaveLength(2);
      expect(entriesAfter[0]).toMatchObject({
        version: 1,
        seal: v1Row?.seal,
        plain_text: v1Row?.plain_text,
        adapter_key: null,
      });
      expect(entriesAfter[1]).toMatchObject({
        version: 2,
        seal: independentSealOfBlockKey(
          noteAfter,
          `${fixture.decKey} December`,
        ),
        state: "in-note",
      });
      expect(readPendingPublicationsCount(fixture.storePath)).toBe(0);
      expect(readRawReopenRows(fixture.storePath)[0]).toMatchObject({
        chapter_key: fixture.decKey,
        state: "closed",
        revised_after_log_row: 0,
      });

      const shown = await fixture.cli.inProcess([
        "chapter",
        "show",
        "--wiki",
        fixture.wiki,
        "--record",
        "person_ada",
        "--chapter-key",
        fixture.decKey,
      ]);
      expect(shown.kind).toBe("envelope");
      if (shown.kind === "envelope") {
        expect(shown.exitCode, shown.envelope.message).toBe(0);
        const shownData = readObject(
          shown.envelope.result.data,
          "chapter show data",
          (value) => value,
        );
        const chapter = readObject(
          shownData["chapter"],
          "chapter show chapter",
          (value) => value,
        );
        expect(chapter["heading"]).toBe(
          `${fixture.decKey} December · Mulch and seed swap`,
        );
        expect(chapter["plainText"]).toContain(
          `Revised because: ${revisionReason}`,
        );
      }
    },
    testTimeoutForCommands(6),
  );

  test(
    "revising an earlier approved chapter preserves last_chapter pinned to the newest approved chapter, keeps the later chapter byte-identical, updates summary and updated, and passes family check and note check",
    async () => {
      const fixture = await setupTwoChapterWiki({ includeStandingFacts: true });
      const decBefore = extractMarkedBlockText(
        fixture.noteTextBefore,
        `${fixture.decKey} December`,
      );
      await openReopenForChapter({
        cli: fixture.cli,
        wiki: fixture.wiki,
        chapterKey: fixture.novKey,
      });
      const plan = await readRevisionPlanStems(
        fixture.cli,
        fixture.wiki,
        fixture.novKey,
      );
      const revisedNovBlock = buildRevisedChapterBlock({
        heading: `${fixture.novKey} November · Heirloom seedlings clarified`,
        summaryLine: `${plan.summaryStem} · approved by Ada${plan.summaryRevisionTail}`,
        reason: plan.revisionReason,
        claims: [
          "- Observed: We traded heirloom tomato seedlings on Saturday morning after the frost.",
        ],
        provenanceLine: `${plan.provenanceStem}; claim evidence 1: chat:1; approved ${plan.originalApprovedDate} by Ada; ${plan.provenanceRevisionTail}`,
      });
      const draftPath = writeDraftFile(
        buildDraftWithFrontMatter(revisionThroughLine, [
          standingFactsBlock(),
          fixture.decPlainBlock,
          revisedNovBlock,
        ]),
      );

      const applied = await runChapterApplyReviseInProcess({
        cli: fixture.cli,
        wiki: fixture.wiki,
        draftPath,
        chapterKey: fixture.novKey,
      });
      expect(applied.exitCode, applied.envelope.message).toBe(0);
      expect(applied.envelope.result.effects).toEqual({
        completed: ["relationship-section.write"],
        remaining: [],
        uncertain: [],
        inventoryComplete: true,
      });

      const noteAfter = readFileSync(fixture.notePath, "utf8");
      expect(parseFrontMatterField(noteAfter, "last_chapter")).toBe(
        fixture.decKey,
      );
      expect(parseFrontMatterField(noteAfter, "updated")).toBe(revisionDay);
      expect(parseFrontMatterField(noteAfter, "summary")).toBe(
        revisionThroughLine,
      );
      expect(
        extractMarkedBlockText(noteAfter, `${fixture.decKey} December`),
      ).toBe(decBefore);
      expect(
        extractMarkedBlockText(noteAfter, `${fixture.novKey} November`),
      ).toContain(`^c-${fixture.novKey}`);

      const entriesAfter = readRawBlockEntriesForKey(
        fixture.storePath,
        `${fixture.novKey} November`,
      );
      expect(entriesAfter).toHaveLength(2);
      expect(entriesAfter[0]?.adapter_key).toBeNull();
      expect(entriesAfter[1]?.seal).toBe(
        independentSealOfBlockKey(noteAfter, `${fixture.novKey} November`),
      );

      const familyCheck = await fixture.cli.inProcess([
        "family",
        "check",
        "--wiki",
        fixture.wiki,
      ]);
      expect(
        familyCheck.kind === "envelope" ? familyCheck.exitCode : -1,
        "family check",
      ).toBe(0);
      if (familyCheck.kind === "envelope") {
        expect(
          readFamilyCheckFindings(familyCheck.envelope.result.data),
        ).toEqual([]);
      }
      const noteCheck = await fixture.cli.inProcess([
        "note",
        "check",
        "--wiki",
        fixture.wiki,
      ]);
      expect(
        noteCheck.kind === "envelope" ? noteCheck.exitCode : -1,
        "note check",
      ).toBe(0);
      if (noteCheck.kind === "envelope") {
        expect(noteCheck.envelope.result.data).toMatchObject({ findings: [] });
      }
    },
    testTimeoutForCommands(6),
  );
});

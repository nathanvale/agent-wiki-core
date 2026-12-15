import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { readItemStore } from "../src/shared/item-store/read.ts";
import {
  overwriteNoteFile,
  runChapterApplyInProcess,
  runChapterApplyRepairInProcess,
  setupCleanFirstChapterWiki,
} from "./support/chapter-apply.ts";
import { storeSelectionIn } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

describe("spec O check 4: family check seal findings on approved chapter and sealed block", () => {
  test("reports seal-broken for a one-character edit to an approved chapter's claim and summary line, for an edit to Standing facts, and seal-missing for an approved chapter deleted whole", async () => {
    const fixture = await setupCleanFirstChapterWiki({
      includeStandingFacts: true,
    });
    const applied = await runChapterApplyInProcess(
      fixture.cli,
      fixture.wiki,
      fixture.draftPath,
    );
    expect(applied.exitCode, applied.envelope.message).toBe(0);
    const cleanNote = readFileSync(fixture.notePath, "utf8");
    const chapterKey = fixture.stems.chapterKey;

    const editedClaim = cleanNote.replace(
      "We traded tomato seedlings on Saturday morning.",
      "We traded tomato seedlings on Saturday morninh.",
    );
    expect(editedClaim).not.toBe(cleanNote);
    overwriteNoteFile(fixture.notePath, editedClaim);

    const claimCheck = await fixture.cli.inProcess([
      "family",
      "check",
      "--wiki",
      fixture.wiki,
    ]);
    expect(claimCheck.kind).toBe("envelope");
    if (claimCheck.kind !== "envelope") return;
    const claimSealFindings = readFamilyCheckFindings(
      claimCheck.envelope.result.data,
    ).filter((finding) => finding.check === "seal");
    expect(claimSealFindings).toHaveLength(1);
    expect(claimSealFindings[0]?.kind).toBe("seal-broken");
    expect(claimSealFindings[0]?.detail).toContain(
      `Chapter ${chapterKey} changed after approval`,
    );
    expect(claimSealFindings[0]?.detail).toContain(
      `chapter reopen --wiki <root> --record person_ada --reference ${chapterKey} --from-edit`,
    );

    const editedSummary = cleanNote.replace(
      "approved by Ada",
      "approved by Adb",
    );
    expect(editedSummary).not.toBe(cleanNote);
    overwriteNoteFile(fixture.notePath, editedSummary);

    const summaryCheck = await fixture.cli.inProcess([
      "family",
      "check",
      "--wiki",
      fixture.wiki,
    ]);
    expect(summaryCheck.kind).toBe("envelope");
    if (summaryCheck.kind !== "envelope") return;
    const summarySealFindings = readFamilyCheckFindings(
      summaryCheck.envelope.result.data,
    ).filter((finding) => finding.check === "seal");
    expect(summarySealFindings).toHaveLength(1);
    expect(summarySealFindings[0]?.kind).toBe("seal-broken");
    expect(summarySealFindings[0]?.detail).toContain(
      `Chapter ${chapterKey} changed after approval`,
    );
    expect(summarySealFindings[0]?.detail).toContain(
      `chapter reopen --wiki <root> --record person_ada --reference ${chapterKey} --from-edit`,
    );

    const editedStanding = cleanNote.replace(
      "Saturday morning at the allotment gate",
      "Sunday morning at the allotment gate",
    );
    expect(editedStanding).not.toBe(cleanNote);
    overwriteNoteFile(fixture.notePath, editedStanding);

    const standingCheck = await fixture.cli.inProcess([
      "family",
      "check",
      "--wiki",
      fixture.wiki,
    ]);
    expect(standingCheck.kind).toBe("envelope");
    if (standingCheck.kind !== "envelope") return;
    const standingSealFindings = readFamilyCheckFindings(
      standingCheck.envelope.result.data,
    ).filter((finding) => finding.check === "seal");
    expect(standingSealFindings).toHaveLength(1);
    expect(standingSealFindings[0]?.kind).toBe("seal-broken");
    expect(standingSealFindings[0]?.detail).toContain(
      "chapter apply --wiki <root> --record person_ada --draft <path>",
    );

    const chapterBlockKey = `${chapterKey} ${chapterKey === "2025-11" ? "November" : "April"}`;
    const startMarker = `<!-- BEGIN:agent-wiki-core-block ${chapterBlockKey} -->`;
    const endMarker = `<!-- END:agent-wiki-core-block ${chapterBlockKey} -->`;
    const startIdx = cleanNote.indexOf(startMarker);
    const endIdx = cleanNote.indexOf(endMarker);
    expect(startIdx).toBeGreaterThan(-1);
    expect(endIdx).toBeGreaterThan(startIdx);
    const deletedChapter =
      cleanNote.slice(0, startIdx) + cleanNote.slice(endIdx + endMarker.length);
    overwriteNoteFile(fixture.notePath, deletedChapter);

    const deletedCheck = await fixture.cli.inProcess([
      "family",
      "check",
      "--wiki",
      fixture.wiki,
    ]);
    expect(deletedCheck.kind).toBe("envelope");
    if (deletedCheck.kind !== "envelope") return;
    const deletedSealFindings = readFamilyCheckFindings(
      deletedCheck.envelope.result.data,
    ).filter((finding) => finding.check === "seal");
    expect(deletedSealFindings).toHaveLength(1);
    expect(deletedSealFindings[0]?.kind).toBe("seal-missing");
    expect(deletedSealFindings[0]?.detail).toContain("--repair");

    const refusedAfterDelete = await runChapterApplyInProcess(
      fixture.cli,
      fixture.wiki,
      fixture.draftPath,
    );
    expect(
      refusedAfterDelete.exitCode,
      refusedAfterDelete.envelope.message,
    ).toBe(3);
    expect(refusedAfterDelete.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_REFUSED",
    );
    expect(refusedAfterDelete.envelope.message).toContain("--repair");

    const repairedDelete = await runChapterApplyRepairInProcess(
      fixture.cli,
      fixture.wiki,
    );
    expect(repairedDelete.exitCode, repairedDelete.envelope.message).toBe(0);
    expect(repairedDelete.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    const clearedDeleteCheck = await fixture.cli.inProcess([
      "family",
      "check",
      "--wiki",
      fixture.wiki,
    ]);
    expect(clearedDeleteCheck.kind).toBe("envelope");
    if (clearedDeleteCheck.kind !== "envelope") return;
    expect(
      readFamilyCheckFindings(clearedDeleteCheck.envelope.result.data),
    ).toEqual([]);
  });

  test("refuses at step 1 with seal-broken naming the chapter and chapter reopen --from-edit when an approved chapter's heading is hand-edited", async () => {
    const fixture = await setupCleanFirstChapterWiki({
      includeStandingFacts: true,
    });
    const applied = await runChapterApplyInProcess(
      fixture.cli,
      fixture.wiki,
      fixture.draftPath,
    );
    expect(applied.exitCode, applied.envelope.message).toBe(0);
    const cleanNote = readFileSync(fixture.notePath, "utf8");
    const chapterKey = fixture.stems.chapterKey;
    const chapterBlockKey = `${chapterKey} ${chapterKey === "2025-11" ? "November" : "April"}`;
    const editedHeading = cleanNote.replace(
      `> [!success]- ${chapterBlockKey} · Seedlings planted`,
      "> [!success]- Spring notes · Seedlings planted",
    );
    expect(editedHeading).not.toBe(cleanNote);
    overwriteNoteFile(fixture.notePath, editedHeading);

    const noteBytesBefore = readFileSync(fixture.notePath);
    const storeBefore = readItemStore(storeSelectionIn(fixture.stateHome));
    expect(storeBefore.kind).toBe("ok");
    if (storeBefore.kind !== "ok") return;

    const refused = await runChapterApplyInProcess(
      fixture.cli,
      fixture.wiki,
      fixture.draftPath,
    );
    expect(refused.exitCode, refused.envelope.message).toBe(3);
    expect(refused.envelope.result.causeCode).toBe("DOMAIN_WIKI_WRITE_REFUSED");
    expect(refused.envelope.result.transactionState).toBe("unchanged");
    expect(refused.envelope.message).toContain(
      `Chapter ${chapterKey} changed after approval`,
    );
    expect(refused.envelope.message).toContain(
      `chapter reopen --wiki <root> --record person_ada --reference ${chapterKey} --from-edit`,
    );
    const data = readObject(
      refused.envelope.result.data,
      "seal refusal data",
      (record) => record,
    );
    const findings = data["findings"];
    expect(Array.isArray(findings)).toBe(true);
    if (!Array.isArray(findings)) return;
    expect(findings).toHaveLength(1);
    const first = readObject(findings[0], "first finding", (record) => record);
    expect(first["check"]).toBe("seal");
    expect(first["kind"]).toBe("seal-broken");
    expect(first["detail"]).toContain(
      `Chapter ${chapterKey} changed after approval`,
    );
    expect(first["detail"]).toContain(
      `chapter reopen --wiki <root> --record person_ada --reference ${chapterKey} --from-edit`,
    );

    expect(readFileSync(fixture.notePath)).toEqual(noteBytesBefore);
    const storeAfter = readItemStore(storeSelectionIn(fixture.stateHome));
    expect(storeAfter.kind).toBe("ok");
    if (storeAfter.kind !== "ok") return;
    expect(storeAfter.value.blockEntries).toEqual(
      storeBefore.value.blockEntries,
    );

    const repairedHeading = await runChapterApplyRepairInProcess(
      fixture.cli,
      fixture.wiki,
    );
    expect(repairedHeading.exitCode, repairedHeading.envelope.message).toBe(0);
    expect(repairedHeading.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    const clearedHeadingCheck = await fixture.cli.inProcess([
      "family",
      "check",
      "--wiki",
      fixture.wiki,
    ]);
    expect(clearedHeadingCheck.kind).toBe("envelope");
    if (clearedHeadingCheck.kind !== "envelope") return;
    expect(
      readFamilyCheckFindings(clearedHeadingCheck.envelope.result.data),
    ).toEqual([]);
  });
});

import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { formatSectionFindingLine } from "../src/family/section-finding-line.ts";
import {
  createChapterApplyCli,
  overwriteNoteFile,
} from "./support/chapter-apply.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import {
  copyBlockEntriesToStore,
  readRawReopenRows,
  runChapterReopenInProcess,
  setupApprovedChapterForReopen,
  writeReasonFile,
} from "./support/chapter-reopen.ts";
import {
  firstStoreId,
  newStateHome,
  readPragmaUserVersion,
  storeFolderIn,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { root } from "./support/wiki.ts";

const formatSevenFixturePath = join(
  root,
  "tests",
  "fixtures",
  "ingestion",
  "format-seven-store",
  `${firstStoreId}.sqlite`,
);

function editApprovedChapter(
  noteText: string,
  addedLines: readonly string[],
): string {
  const edited = noteText.replace("approved by Ada", "approved by Adb");
  const extra = addedLines.map((line) => `> ${line}`).join("\n");
  return edited.replace("\n\n^c-", `\n${extra}\n\n^c-`);
}

describe("spec W AC 8 & AC 10: --from-edit, proposed_lines, Q13, boundaries, and seal-broken UTF-8 cap", () => {
  test("formatSectionFindingLine truncates at grapheme boundaries without splitting surrogate pairs or ZWJ clusters and honors the 120 vs 121 code-point cap", () => {
    const command =
      "chapter reopen --record 11111111-1111-4111-8111-111111111111 --reference 2025-11 --from-edit";
    const straddlingEmojiSummary = `${"a".repeat(116)}😀${"b".repeat(20)}`;
    const straddlingEmojiLine = formatSectionFindingLine({
      summary: straddlingEmojiSummary,
      noteLabel: "Ada Mercer",
      command,
    });
    const [emojiFirst, emojiSecond] = straddlingEmojiLine.split("\n");
    expect(emojiFirst).toBe(`${"a".repeat(116)}😀...`);
    expect([...(emojiFirst ?? "")].length).toBe(120);
    expect((emojiFirst ?? "").isWellFormed()).toBe(true);
    expect(Buffer.from(emojiFirst ?? "", "utf8").toString("utf8")).toBe(
      emojiFirst ?? "",
    );
    expect(emojiSecond).toBe(`Run: ${command}`);

    const zwjFamily = "👨‍👩‍👧‍👦";
    const zwjSummary = `${"a".repeat(114)}${zwjFamily}${"b".repeat(20)}`;
    const zwjLine = formatSectionFindingLine({
      summary: zwjSummary,
      noteLabel: "Ada Mercer",
      command,
    });
    const [zwjFirst] = zwjLine.split("\n");
    expect(zwjFirst).toBe(`${"a".repeat(114)}...`);
    expect([...(zwjFirst ?? "")].length).toBeLessThanOrEqual(120);
    expect((zwjFirst ?? "").isWellFormed()).toBe(true);
    expect(zwjFirst).not.toContain("\u200d");

    const withNote120Summary = `${"🌿".repeat(10)}${"a".repeat(90)}`;
    const exactWithNote120 = formatSectionFindingLine({
      summary: withNote120Summary,
      noteLabel: "Ada",
      repair: "Check note.",
    });
    expect([...exactWithNote120].length).toBe(120);
    expect(exactWithNote120).toBe(`${withNote120Summary} on Ada. Check note.`);

    const withoutNote120Summary = `${"🌿".repeat(10)}${"a".repeat(97)}`;
    const exactWithoutNote120 = formatSectionFindingLine({
      summary: withoutNote120Summary,
      noteLabel: "Ada",
      repair: "Check note.",
    });
    expect([...exactWithoutNote120].length).toBe(120);
    expect(exactWithoutNote120).toBe(`${withoutNote120Summary}. Check note.`);

    const withoutNote121Summary = `${"🌿".repeat(10)}${"a".repeat(98)}`;
    const overWithoutNote121 = formatSectionFindingLine({
      summary: withoutNote121Summary,
      noteLabel: "Ada",
      repair: "Check note.",
    });
    const [overFirst, overSecond] = overWithoutNote121.split("\n");
    expect([...(overFirst ?? "")].length).toBe(120);
    expect(overFirst?.endsWith("...")).toBe(true);
    expect(overSecond).toBe("Check note.");
  });

  test("seal-broken names --from-edit and --from-edit works unattended", async () => {
    const fixture = await setupApprovedChapterForReopen();
    const addedLine = "Owner added note: check November reflection again.";
    const tampered = editApprovedChapter(fixture.cleanNoteText, [addedLine]);
    overwriteNoteFile(fixture.notePath, tampered);

    const checkBefore = await fixture.applyFixture.cli.inProcess([
      "family",
      "check",
      "--wiki",
      fixture.wiki,
    ]);
    expect(checkBefore.kind).toBe("envelope");
    if (checkBefore.kind !== "envelope") return;
    const sealFindings = readFamilyCheckFindings(
      checkBefore.envelope.result.data,
    ).filter((f) => f.check === "seal");
    expect(sealFindings).toHaveLength(1);
    expect(sealFindings[0]?.kind).toBe("seal-broken");
    expect(sealFindings[0]?.detail).toContain(
      `chapter reopen --wiki <root> --record person_ada --reference ${fixture.chapterKey} --from-edit`,
    );

    const unattendedCli = createChapterApplyCli({
      stateHome: fixture.stateHome,
    });
    const fromEdit = await runChapterReopenInProcess(unattendedCli, [
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      fixture.chapterKey,
      "--from-edit",
      "--unattended",
    ]);
    expect(fromEdit.exitCode, fromEdit.envelope.message).toBe(0);
    expect(
      Buffer.compare(readFileSync(fixture.notePath), fixture.cleanNoteBytes),
    ).toBe(0);

    const rows = readRawReopenRows(fixture.storePath);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.state).toBe("proposed");
    expect(rows[0]?.proposed_lines).toContain(addedLine);

    const checkAfter = await fixture.applyFixture.cli.inProcess([
      "family",
      "check",
      "--wiki",
      fixture.wiki,
    ]);
    expect(checkAfter.kind).toBe("envelope");
    if (checkAfter.kind === "envelope") {
      expect(readFamilyCheckFindings(checkAfter.envelope.result.data)).toEqual(
        [],
      );
    }
  });

  test("second edit appends unseen line without duplicates, proposed -> open preserves proposed_lines, and Q13 hand edit while open preserves state and reason", async () => {
    const fixture = await setupApprovedChapterForReopen();
    const cli = createChapterApplyCli({ stateHome: fixture.stateHome });
    const lineOne = "First hand edit line.";
    const lineTwo = "Second hand edit line.";
    const lineThree = "Third hand edit while open.";

    overwriteNoteFile(
      fixture.notePath,
      editApprovedChapter(fixture.cleanNoteText, [lineOne]),
    );
    const first = await runChapterReopenInProcess(cli, [
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      fixture.chapterKey,
      "--from-edit",
    ]);
    expect(first.exitCode, first.envelope.message).toBe(0);

    overwriteNoteFile(
      fixture.notePath,
      editApprovedChapter(fixture.cleanNoteText, [lineOne, lineTwo]),
    );
    const second = await runChapterReopenInProcess(cli, [
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      fixture.chapterKey,
      "--from-edit",
    ]);
    expect(second.exitCode, second.envelope.message).toBe(0);
    const proposedLinesAfterSecond =
      readRawReopenRows(fixture.storePath)[0]?.proposed_lines.split("\n") ?? [];
    expect(proposedLinesAfterSecond).toContain(lineOne);
    expect(proposedLinesAfterSecond).toContain(lineTwo);
    expect(
      proposedLinesAfterSecond.filter((line) => line === lineOne),
    ).toHaveLength(1);

    const reasonPath = writeReasonFile(
      fixture.wiki,
      "Confirmed owner reason for revision.",
      "confirm.txt",
    );
    const opened = await runChapterReopenInProcess(cli, [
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
    const rowAfterOpen = readRawReopenRows(fixture.storePath)[0];
    expect(rowAfterOpen?.state).toBe("open");
    expect(rowAfterOpen?.reason).toBe("Confirmed owner reason for revision.");
    expect(rowAfterOpen?.proposed_lines).toContain(lineOne);
    expect(rowAfterOpen?.proposed_lines).toContain(lineTwo);

    overwriteNoteFile(
      fixture.notePath,
      editApprovedChapter(fixture.cleanNoteText, [lineThree]),
    );
    const q13Edit = await runChapterReopenInProcess(cli, [
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      fixture.chapterKey,
      "--from-edit",
    ]);
    expect(q13Edit.exitCode, q13Edit.envelope.message).toBe(0);
    expect(
      Buffer.compare(readFileSync(fixture.notePath), fixture.cleanNoteBytes),
    ).toBe(0);
    const rowAfterQ13 = readRawReopenRows(fixture.storePath)[0];
    expect(rowAfterQ13?.state).toBe("open");
    expect(rowAfterQ13?.reason).toBe("Confirmed owner reason for revision.");
    expect(rowAfterQ13?.proposed_lines).toContain(lineThree);
  });

  test("enforces 2,000-code-point proposed_lines boundary (passing 2000 with surrogate pairs, refusing exact 2001 leaving store and note unchanged, and rolling back v7 store)", async () => {
    const fixture = await setupApprovedChapterForReopen();
    const cli = createChapterApplyCli({ stateHome: fixture.stateHome });
    const exact1999 = "🌿".repeat(1999);
    const noteWith1999 = fixture.cleanNoteText.replace(
      "\n\n^c-",
      `\n> ${exact1999}\n\n^c-`,
    );
    overwriteNoteFile(fixture.notePath, noteWith1999);
    const pass1999 = await runChapterReopenInProcess(cli, [
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      fixture.chapterKey,
      "--from-edit",
    ]);
    expect(pass1999.exitCode, pass1999.envelope.message).toBe(0);
    expect(readRawReopenRows(fixture.storePath)[0]?.proposed_lines).toBe(
      exact1999,
    );

    const noteWithExact2001Append = fixture.cleanNoteText.replace(
      "\n\n^c-",
      "\n> X\n\n^c-",
    );
    expect([...`${exact1999}\nX`].length).toBe(2001);
    overwriteNoteFile(fixture.notePath, noteWithExact2001Append);
    const noteBytesBefore = readFileSync(fixture.notePath);
    const storeBytesBefore = readFileSync(fixture.storePath);
    const fail2001 = await runChapterReopenInProcess(cli, [
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      fixture.chapterKey,
      "--from-edit",
    ]);
    expect(fail2001.exitCode, fail2001.envelope.message).toBe(3);
    expect(fail2001.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(
      Buffer.compare(readFileSync(fixture.notePath), noteBytesBefore),
    ).toBe(0);
    expect(
      Buffer.compare(readFileSync(fixture.storePath), storeBytesBefore),
    ).toBe(0);

    const dismissed = await runChapterReopenInProcess(cli, [
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      fixture.chapterKey,
      "--dismiss",
    ]);
    expect(dismissed.exitCode, dismissed.envelope.message).toBe(0);

    const exact2000 = "🌿".repeat(2000);
    overwriteNoteFile(
      fixture.notePath,
      fixture.cleanNoteText.replace("\n\n^c-", `\n> ${exact2000}\n\n^c-`),
    );
    const pass2000 = await runChapterReopenInProcess(cli, [
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      fixture.chapterKey,
      "--from-edit",
    ]);
    expect(pass2000.exitCode, pass2000.envelope.message).toBe(0);
    expect(readRawReopenRows(fixture.storePath)[0]?.proposed_lines).toBe(
      exact2000,
    );

    const v7StateHome = newStateHome();
    mkdirSync(storeFolderIn(v7StateHome), { recursive: true });
    const v7StorePath = storePathIn(v7StateHome, firstStoreId);
    copyFileSync(formatSevenFixturePath, v7StorePath);
    copyBlockEntriesToStore(fixture.storePath, v7StorePath);
    const v7BytesBefore = readFileSync(v7StorePath);
    const noteWith2001 = fixture.cleanNoteText.replace(
      "\n\n^c-",
      `\n> ${"🌿".repeat(2001)}\n\n^c-`,
    );
    overwriteNoteFile(fixture.notePath, noteWith2001);
    const v7Cli = createChapterApplyCli({ stateHome: v7StateHome });
    const v7Refused = await runChapterReopenInProcess(v7Cli, [
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      fixture.chapterKey,
      "--from-edit",
    ]);
    expect(v7Refused.exitCode, v7Refused.envelope.message).toBe(3);
    expect(Buffer.compare(readFileSync(v7StorePath), v7BytesBefore)).toBe(0);
    expect(readPragmaUserVersion(v7StorePath)).toBe(7);
  });

  test("only-removed line restores with 0 stored lines, closed -> proposed clears stale fields, and unchanged retry keeps proposed_lines", async () => {
    const fixture = await setupApprovedChapterForReopen();
    const cli = createChapterApplyCli({ stateHome: fixture.stateHome });

    const lines = fixture.cleanNoteText.split("\n");
    const chapterStart = lines.findIndex((line) =>
      line.startsWith("> [!success]- "),
    );
    const claimIndex = lines.findIndex(
      (line, index) => index > chapterStart && line.startsWith("> - "),
    );
    expect(claimIndex).toBeGreaterThan(chapterStart);
    const removedOnly = [
      ...lines.slice(0, claimIndex),
      ...lines.slice(claimIndex + 1),
    ].join("\n");
    overwriteNoteFile(fixture.notePath, removedOnly);

    const restored = await runChapterReopenInProcess(cli, [
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      fixture.chapterKey,
      "--from-edit",
    ]);
    expect(restored.exitCode, restored.envelope.message).toBe(0);
    const restoredData = readObject(
      restored.envelope.result.data,
      "restored data",
      (record) => record,
    );
    expect(restoredData["status"]).toBe("restored");
    expect(readRawReopenRows(fixture.storePath)).toEqual([]);
    expect(
      Buffer.compare(readFileSync(fixture.notePath), fixture.cleanNoteBytes),
    ).toBe(0);

    const reasonPath = writeReasonFile(
      fixture.wiki,
      "Open then dismiss.",
      "r-close.txt",
    );
    const openedForClose = await runChapterReopenInProcess(cli, [
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      fixture.chapterKey,
      "--because-file",
      reasonPath,
    ]);
    expect(openedForClose.exitCode, openedForClose.envelope.message).toBe(0);
    const dismissedForClose = await runChapterReopenInProcess(cli, [
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      fixture.chapterKey,
      "--dismiss",
    ]);
    expect(dismissedForClose.exitCode, dismissedForClose.envelope.message).toBe(
      0,
    );

    const dbSeedLogRow = new Database(fixture.storePath, {
      create: false,
      readwrite: true,
    });
    try {
      dbSeedLogRow
        .query(
          "UPDATE reopen_requests SET revised_after_log_row = 7 WHERE record_id = ? AND chapter_key = ?",
        )
        .run("person_ada", fixture.chapterKey);
    } finally {
      dbSeedLogRow.close();
    }
    expect(readRawReopenRows(fixture.storePath)[0]?.revised_after_log_row).toBe(
      7,
    );

    overwriteNoteFile(
      fixture.notePath,
      editApprovedChapter(fixture.cleanNoteText, [
        "Fresh proposed after close.",
      ]),
    );
    const freshProposed = await runChapterReopenInProcess(cli, [
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      fixture.chapterKey,
      "--from-edit",
    ]);
    expect(freshProposed.exitCode, freshProposed.envelope.message).toBe(0);
    expect(readRawReopenRows(fixture.storePath)[0]).toMatchObject({
      state: "proposed",
      reason: "",
      closed_at: null,
      revised_after_log_row: null,
    });

    const unchangedRetry = await runChapterReopenInProcess(cli, [
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      fixture.chapterKey,
      "--from-edit",
    ]);
    expect(unchangedRetry.exitCode, unchangedRetry.envelope.message).toBe(0);
    const retryData = readObject(
      unchangedRetry.envelope.result.data,
      "unchanged retry data",
      (record) => record,
    );
    expect(retryData["status"]).toBe("unchanged");
    expect(readRawReopenRows(fixture.storePath)[0]?.proposed_lines).toContain(
      "Fresh proposed after close.",
    );
  });
});

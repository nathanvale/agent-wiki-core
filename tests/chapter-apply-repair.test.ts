import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { readItemStore } from "../src/shared/item-store/read.ts";
import {
  chapterApplyPersonNote,
  createChapterApplyCli,
  createChapterApplyWiki,
  deleteMarkedBlock,
  overwriteNoteFile,
  pushAprilChatBatch,
  runChapterApplyInProcess,
  runChapterApplyRepairInProcess,
  setupCleanFirstChapterWiki,
} from "./support/chapter-apply.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import {
  newStateHome,
  pushArguments,
  runFixtureInProcess,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

async function familyCheckFindings(
  cli: ReturnType<typeof createChapterApplyCli>,
  wiki: string,
) {
  const outcome = await cli.inProcess(["family", "check", "--wiki", wiki]);
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") return [];
  return readFamilyCheckFindings(outcome.envelope.result.data);
}

describe("spec O check 10: chapter apply --repair restores approved chapters", () => {
  test("restores a one-character edit, an added line and a whole-block deletion byte for byte, keeps block entry and version, lists added lines, and replies unchanged on rerun", async () => {
    const fixture = await setupCleanFirstChapterWiki({
      includeStorySoFar: true,
    });
    const applied = await runChapterApplyInProcess(
      fixture.cli,
      fixture.wiki,
      fixture.draftPath,
    );
    expect(applied.exitCode, applied.envelope.message).toBe(0);

    const cleanBytes = readFileSync(fixture.notePath);
    const cleanText = cleanBytes.toString("utf8");
    const storeBefore = readItemStore(storeSelectionIn(fixture.stateHome));
    expect(storeBefore.kind).toBe("ok");
    if (storeBefore.kind !== "ok") return;
    const chapterKey = fixture.stems.chapterKey;
    const chapterBlockKey = `${chapterKey} ${chapterKey === "2025-11" ? "November" : "April"}`;

    const editedText = cleanText.replace(
      "We traded tomato seedlings on Saturday morning.",
      "We traded tomato seedlings on Saturday morninh.",
    );
    expect(editedText).not.toBe(cleanText);
    overwriteNoteFile(fixture.notePath, editedText);

    const repairedEdit = await runChapterApplyRepairInProcess(
      fixture.cli,
      fixture.wiki,
    );
    expect(repairedEdit.exitCode, repairedEdit.envelope.message).toBe(0);
    expect(repairedEdit.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(repairedEdit.envelope.result.effects.completed).toContain(
      "relationship-section.write",
    );
    expect(repairedEdit.envelope.result.data).toEqual({
      status: "repaired",
      record: "person_ada",
      chapterKeys: [chapterKey],
      repairedChapters: [
        {
          chapterKey,
          blockKey: chapterBlockKey,
          noteOnlyLines: [
            "- Observed: We traded tomato seedlings on Saturday morninh.",
          ],
        },
      ],
      location: "wiki/people/ada-mercer.md",
    });
    expect(readFileSync(fixture.notePath)).toEqual(cleanBytes);
    expect(await familyCheckFindings(fixture.cli, fixture.wiki)).toEqual([]);
    const storeAfterEdit = readItemStore(storeSelectionIn(fixture.stateHome));
    expect(storeAfterEdit.kind).toBe("ok");
    if (storeAfterEdit.kind !== "ok") return;
    expect(storeAfterEdit.value.blockEntries).toEqual(
      storeBefore.value.blockEntries,
    );

    const addedLine = "- Observed: She brought a spare trowel for the plot.";
    const withAddedLine = cleanText.replace(
      "> - Observed: We traded tomato seedlings on Saturday morning.",
      `> - Observed: We traded tomato seedlings on Saturday morning.\n> ${addedLine}`,
    );
    expect(withAddedLine).not.toBe(cleanText);
    overwriteNoteFile(fixture.notePath, withAddedLine);

    const repairedAdded = await runChapterApplyRepairInProcess(
      fixture.cli,
      fixture.wiki,
    );
    expect(repairedAdded.exitCode, repairedAdded.envelope.message).toBe(0);
    expect(repairedAdded.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(repairedAdded.envelope.result.effects.completed).toContain(
      "relationship-section.write",
    );
    expect(repairedAdded.envelope.result.data).toEqual({
      status: "repaired",
      record: "person_ada",
      chapterKeys: [chapterKey],
      repairedChapters: [
        {
          chapterKey,
          blockKey: chapterBlockKey,
          noteOnlyLines: [addedLine],
        },
      ],
      location: "wiki/people/ada-mercer.md",
    });
    expect(readFileSync(fixture.notePath)).toEqual(cleanBytes);
    expect(await familyCheckFindings(fixture.cli, fixture.wiki)).toEqual([]);
    const storeAfterAdd = readItemStore(storeSelectionIn(fixture.stateHome));
    expect(storeAfterAdd.kind).toBe("ok");
    if (storeAfterAdd.kind !== "ok") return;
    expect(storeAfterAdd.value.blockEntries).toEqual(
      storeBefore.value.blockEntries,
    );

    overwriteNoteFile(
      fixture.notePath,
      deleteMarkedBlock(cleanText, chapterBlockKey),
    );
    const repairedDelete = await runChapterApplyRepairInProcess(
      fixture.cli,
      fixture.wiki,
    );
    expect(repairedDelete.exitCode, repairedDelete.envelope.message).toBe(0);
    expect(repairedDelete.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(repairedDelete.envelope.result.effects.completed).toContain(
      "relationship-section.write",
    );
    expect(repairedDelete.envelope.result.data).toEqual({
      status: "repaired",
      record: "person_ada",
      chapterKeys: [chapterKey],
      repairedChapters: [
        {
          chapterKey,
          blockKey: chapterBlockKey,
          noteOnlyLines: [],
        },
      ],
      location: "wiki/people/ada-mercer.md",
    });
    expect(readFileSync(fixture.notePath)).toEqual(cleanBytes);
    expect(await familyCheckFindings(fixture.cli, fixture.wiki)).toEqual([]);
    const storeAfterDelete = readItemStore(storeSelectionIn(fixture.stateHome));
    expect(storeAfterDelete.kind).toBe("ok");
    if (storeAfterDelete.kind !== "ok") return;
    expect(storeAfterDelete.value.blockEntries).toEqual(
      storeBefore.value.blockEntries,
    );

    const secondRun = await runChapterApplyRepairInProcess(
      fixture.cli,
      fixture.wiki,
    );
    expect(secondRun.exitCode, secondRun.envelope.message).toBe(0);
    expect(secondRun.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(secondRun.envelope.result.effects.completed).toContain(
      "relationship-section.write",
    );
    expect(secondRun.envelope.result.data).toEqual({
      status: "unchanged",
      record: "person_ada",
      headingsWritten: [],
      chapterKey: null,
      location: "wiki/people/ada-mercer.md",
    });
    expect(readFileSync(fixture.notePath)).toEqual(cleanBytes);
  });

  test("with no record in the store for the note, family check reports no seal finding and repair replies unchanged", async () => {
    const wiki = createChapterApplyWiki();
    const cli = createChapterApplyCli({ stateHome: newStateHome() });
    await pushAprilChatBatch(cli, wiki);

    const findingsWithStore = await familyCheckFindings(cli, wiki);
    expect(findingsWithStore.filter((f) => f.check === "seal")).toEqual([]);
    const repairWithStore = await runChapterApplyRepairInProcess(cli, wiki);
    expect(repairWithStore.exitCode, repairWithStore.envelope.message).toBe(0);
    expect(repairWithStore.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(repairWithStore.envelope.result.effects.completed).toContain(
      "relationship-section.write",
    );
    expect(repairWithStore.envelope.result.data).toEqual({
      status: "unchanged",
      record: "person_ada",
      headingsWritten: [],
      chapterKey: null,
      location: "wiki/people/ada-mercer.md",
    });

    const freshWiki = familyWikiFixture({
      table: {
        baseTag: "wiki",
        discoveryTags: ["people"],
        tagLimit: 2,
        summaryRequired: true,
        summaryMaxLength: 200,
        createdRequired: true,
        unfiledFolder: null,
        familyFreeFolders: [],
        reservedFamilies: {},
        families: [
          {
            family: "person",
            folder: "wiki/people/",
            recordIdRequired: true,
            contactBase: true,
            familyFields: [
              {
                name: "status",
                valueType: "text",
                required: true,
                values: ["active", "archived"],
                writer: "owner",
                value: "active",
              },
              {
                name: "relationship_types",
                valueType: "list",
                required: false,
                pattern: "^[a-z][a-z_-]*$",
                writer: "contacts",
              },
            ],
            headings: [
              { name: "Relationship", optional: true },
              { name: "My notes", optional: true },
            ],
          },
        ],
      },
      notes: {
        "wiki/people/ada-mercer.md": chapterApplyPersonNote(),
      },
    });
    const freshCli = createChapterApplyCli({ stateHome: newStateHome() });
    expect(
      (await familyCheckFindings(freshCli, freshWiki)).filter(
        (f) => f.check === "seal",
      ),
    ).toEqual([]);
    const freshRepair = await runChapterApplyRepairInProcess(
      freshCli,
      freshWiki,
    );
    expect(freshRepair.exitCode, freshRepair.envelope.message).toBe(0);
    expect(freshRepair.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(freshRepair.envelope.result.data).toEqual({
      status: "unchanged",
      record: "person_ada",
      headingsWritten: [],
      chapterKey: null,
      location: "wiki/people/ada-mercer.md",
    });
  });

  test("writes only approved chapters, leaving a seal-broken non-approved block and an unmarked hand-kept chapter untouched", async () => {
    const fixture = await setupCleanFirstChapterWiki({
      includeStorySoFar: true,
    });
    const applied = await runChapterApplyInProcess(
      fixture.cli,
      fixture.wiki,
      fixture.draftPath,
    );
    expect(applied.exitCode, applied.envelope.message).toBe(0);

    const handKeptBlock = [
      "### 2026-04 April · Hand-kept note",
      "",
      "1 Apr to 10 Apr 2026 · approved by Ada",
      "",
      "- Observed: Hand-kept line that stays untouched.",
    ].join("\n");
    const cleanText = readFileSync(fixture.notePath, "utf8");
    const withTampering = cleanText
      .replace(
        "Saturday morning at the allotment gate.",
        "Sunday morning at the allotment gate.",
      )
      .replace(
        "We traded tomato seedlings on Saturday morning.",
        "We traded tomato seedlings on Saturday morninh.",
      )
      .replace("## My notes", `${handKeptBlock}\n\n## My notes`);
    overwriteNoteFile(fixture.notePath, withTampering);

    const repaired = await runChapterApplyRepairInProcess(
      fixture.cli,
      fixture.wiki,
    );
    expect(repaired.exitCode, repaired.envelope.message).toBe(0);
    expect(repaired.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");

    const afterText = readFileSync(fixture.notePath, "utf8");
    expect(afterText).toContain(
      "We traded tomato seedlings on Saturday morning.",
    );
    expect(afterText).toContain("Sunday morning at the allotment gate.");
    expect(afterText).toContain(handKeptBlock);

    const sealFindings = (
      await familyCheckFindings(fixture.cli, fixture.wiki)
    ).filter((finding) => finding.check === "seal");
    expect(sealFindings).toHaveLength(1);
    expect(sealFindings[0]?.kind).toBe("seal-broken");
    expect(sealFindings[0]?.detail).toContain("chapter apply --draft");
  });

  test("refuses before writing when a required header field is missing, on both tampered and unchanged notes", async () => {
    const fixture = await setupCleanFirstChapterWiki({
      includeStorySoFar: true,
    });
    const applied = await runChapterApplyInProcess(
      fixture.cli,
      fixture.wiki,
      fixture.draftPath,
    );
    expect(applied.exitCode, applied.envelope.message).toBe(0);

    const cleanText = readFileSync(fixture.notePath, "utf8");
    expect(cleanText).toContain("status: active\n");
    const storeBefore = readItemStore(storeSelectionIn(fixture.stateHome));
    expect(storeBefore.kind).toBe("ok");
    if (storeBefore.kind !== "ok") return;

    const tamperedWithoutStatus = cleanText
      .replace("status: active\n", "")
      .replace(
        "We traded tomato seedlings on Saturday morning.",
        "We traded tomato seedlings on Saturday morninh.",
      );
    overwriteNoteFile(fixture.notePath, tamperedWithoutStatus);
    const tamperedBytes = readFileSync(fixture.notePath);

    const refusedTampered = await runChapterApplyRepairInProcess(
      fixture.cli,
      fixture.wiki,
    );
    expect(refusedTampered.exitCode).not.toBe(0);
    expect(refusedTampered.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_REFUSED",
    );
    expect(refusedTampered.envelope.result.effects.completed).toEqual([]);
    expect(refusedTampered.envelope.message).toContain("status");
    expect(refusedTampered.envelope.message).toContain("Repair:");
    expect(readFileSync(fixture.notePath)).toEqual(tamperedBytes);
    const storeAfterTampered = readItemStore(
      storeSelectionIn(fixture.stateHome),
    );
    expect(storeAfterTampered.kind).toBe("ok");
    if (storeAfterTampered.kind !== "ok") return;
    expect(storeAfterTampered.value.blockEntries).toEqual(
      storeBefore.value.blockEntries,
    );
    expect(storeAfterTampered.value.pendingPublications).toEqual([]);

    const unchangedWithoutStatus = cleanText.replace("status: active\n", "");
    overwriteNoteFile(fixture.notePath, unchangedWithoutStatus);
    const unchangedBytes = readFileSync(fixture.notePath);

    const refusedUnchanged = await runChapterApplyRepairInProcess(
      fixture.cli,
      fixture.wiki,
    );
    expect(refusedUnchanged.exitCode).not.toBe(0);
    expect(refusedUnchanged.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_REFUSED",
    );
    expect(refusedUnchanged.envelope.result.effects.completed).toEqual([]);
    expect(refusedUnchanged.envelope.message).toContain("status");
    expect(refusedUnchanged.envelope.message).toContain("Repair:");
    expect(readFileSync(fixture.notePath)).toEqual(unchangedBytes);
    const storeAfterUnchanged = readItemStore(
      storeSelectionIn(fixture.stateHome),
    );
    expect(storeAfterUnchanged.kind).toBe("ok");
    if (storeAfterUnchanged.kind !== "ok") return;
    expect(storeAfterUnchanged.value.blockEntries).toEqual(
      storeBefore.value.blockEntries,
    );
    expect(storeAfterUnchanged.value.pendingPublications).toEqual([]);
  });

  test("ends DOMAIN_WIKI_WRITE_HELD when another writer holds the item-store lock, for both repair and unchanged runs", async () => {
    const fixture = await setupCleanFirstChapterWiki({
      includeStorySoFar: true,
    });
    const applied = await runChapterApplyInProcess(
      fixture.cli,
      fixture.wiki,
      fixture.draftPath,
    );
    expect(applied.exitCode, applied.envelope.message).toBe(0);

    const cleanBytes = readFileSync(fixture.notePath);
    const cleanText = cleanBytes.toString("utf8");

    const runRepairWhileStoreHeld = async (batchItemId: string) => {
      const capture: {
        outcome: Awaited<
          ReturnType<typeof runChapterApplyRepairInProcess>
        > | null;
      } = { outcome: null };
      const pushRun = await runFixtureInProcess(
        fixture.stateHome,
        pushArguments(
          fixture.wiki,
          chatBatch([chatItem(batchItemId, { record: "person_ada" })], {
            records: ["person_ada"],
          }),
        ),
        {
          stateHandle: (state) => ({
            descriptor: state.descriptor,
            report: state.report,
            history: state.history,
            transaction: (context, declaration, work) =>
              state.transaction(
                context,
                declaration,
                async (transaction, published) => {
                  capture.outcome = await runChapterApplyRepairInProcess(
                    fixture.cli,
                    fixture.wiki,
                  );
                  await work(transaction, published);
                },
              ),
          }),
        },
      );
      expect(pushRun.kind === "envelope" && pushRun.exitCode === 0).toBe(true);
      expect(capture.outcome).not.toBeNull();
      if (capture.outcome === null) {
        throw new Error("Expected repair run inside held store transaction.");
      }
      return capture.outcome;
    };

    const heldUnchanged = await runRepairWhileStoreHeld("held-repair-clean");
    expect(heldUnchanged.exitCode).toBe(3);
    expect(heldUnchanged.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_HELD",
    );
    expect(heldUnchanged.envelope.result.outcome).toBe("refused");
    expect(heldUnchanged.envelope.result.transactionState).toBe("unchanged");
    expect(heldUnchanged.envelope.result.effects.completed).toEqual([]);
    expect(heldUnchanged.envelope.message).toContain("Repair:");

    const tamperedText = cleanText.replace(
      "We traded tomato seedlings on Saturday morning.",
      "We traded tomato seedlings on Saturday morninh.",
    );
    expect(tamperedText).not.toBe(cleanText);
    overwriteNoteFile(fixture.notePath, tamperedText);
    const tamperedBytes = readFileSync(fixture.notePath);

    const heldRepair = await runRepairWhileStoreHeld("held-repair-tampered");
    expect(heldRepair.exitCode).toBe(3);
    expect(heldRepair.envelope.result.causeCode).toBe("DOMAIN_WIKI_WRITE_HELD");
    expect(heldRepair.envelope.result.outcome).toBe("refused");
    expect(heldRepair.envelope.result.transactionState).toBe("unchanged");
    expect(heldRepair.envelope.result.effects.completed).toEqual([]);
    expect(heldRepair.envelope.message).toContain("Repair:");
    expect(readFileSync(fixture.notePath)).toEqual(tamperedBytes);

    const afterRelease = await runChapterApplyRepairInProcess(
      fixture.cli,
      fixture.wiki,
    );
    expect(afterRelease.exitCode, afterRelease.envelope.message).toBe(0);
    expect(afterRelease.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(readFileSync(fixture.notePath)).toEqual(cleanBytes);
  });
});

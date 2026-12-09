import { describe, expect, test } from "bun:test";
import { readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import {
  eraseArguments,
  expectZeroRecordLeak,
  firstErasureRequestId,
  pushCombinedBatch,
  runCombinedInProcess,
  secondErasureRequestId,
} from "./support/ingestion-erasure.ts";
import { expectNoLeak } from "./support/ingestion-erasure-settle.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  personNote,
  pushArguments,
  runFixtureInProcess,
  secondStoreId,
  storePathIn,
  storedIn,
} from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";

function personNoteWithRelationshipSection(
  recordId: string,
  title: string,
): string {
  return [
    "---",
    "family: person",
    `title: "${title}"`,
    'summary: "Fictional person record."',
    'created: "2026-01-01"',
    "tags: [example-wiki]",
    `record_id: "${recordId}"`,
    "---",
    "",
    `# ${title}`,
    "",
    "## Overview",
    "",
    "Fictional overview.",
    "",
    "## Relationship",
    "",
    "### 2026-01 · Warm start",
    "",
    "1 chat · 2026-01-01 to 2026-01-31 · warm",
    "",
    "- [warm] First claim line.",
    "- [warm] Second claim line.",
    "",
    "### 2026-02 · Steady month",
    "",
    "1 chat · 2026-02-01 to 2026-02-28 · warm",
    "",
    "- [warm] Third claim line.",
    "",
  ].join("\n");
}

describe("spec G check 6: other record and note kept", () => {
  test("other record items, coverage, chapter plan, second wiki store, and erased record note are untouched while reply lists owner steps and exact note counts with zero names or record IDs", async () => {
    const stateHome = newStateHome();
    const targetRecord = "person_ada_erased";
    const keeperRecord = "person_grace_kept";
    const secondWikiRecord = "person_second_wiki";

    const targetNoteRelative = "wiki/people/ada-erased.md";
    const wikiOne = ingestionWiki({
      storeId: firstStoreId,
      notes: {
        [targetNoteRelative]: personNoteWithRelationshipSection(
          targetRecord,
          "Ada Erased",
        ),
        "wiki/people/grace-kept.md": personNote(keeperRecord, "Grace Kept"),
      },
    });
    const wikiTwo = ingestionWiki({
      storeId: secondStoreId,
      notes: {
        "wiki/people/second-wiki.md": personNote(
          secondWikiRecord,
          "Second Wiki",
        ),
      },
    });

    const pushOne = await pushCombinedBatch(stateHome, wikiOne, {
      version: 1,
      source: "reflection",
      window: {
        from: "2026-04-01T00:00:00Z",
        through: "2026-04-15T00:00:00Z",
      },
      records: [targetRecord, keeperRecord],
      items: [
        {
          id: "erased-item-1",
          kind: "own-words",
          record: targetRecord,
          locator: "reflection:erased-1",
          occurred: "2026-04-02T10:00:00Z",
          text: "To be erased.",
        },
        {
          id: "kept-item-1",
          kind: "own-words",
          record: keeperRecord,
          locator: "reflection:kept-1",
          occurred: "2026-04-03T10:00:00Z",
          text: "Must stay intact.",
        },
      ],
    });
    expect(pushOne.kind === "envelope" && pushOne.exitCode === 0).toBe(true);

    const pushTwo = await runFixtureInProcess(
      stateHome,
      pushArguments(wikiTwo, {
        version: 1,
        source: "reflection",
        window: {
          from: "2026-04-01T00:00:00Z",
          through: "2026-04-15T00:00:00Z",
        },
        records: [secondWikiRecord],
        items: [
          {
            id: "second-wiki-item-1",
            kind: "own-words",
            record: secondWikiRecord,
            locator: "reflection:second-1",
            occurred: "2026-04-04T10:00:00Z",
            text: "Second wiki content.",
          },
        ],
      }),
    );
    expect(pushTwo.kind === "envelope" && pushTwo.exitCode === 0).toBe(true);

    const secondStorePath = storePathIn(stateHome, secondStoreId);
    const secondStoreBytesBefore = readFileSync(secondStorePath);
    const targetNotePath = join(wikiOne, targetNoteRelative);
    const targetNoteBytesBefore = readFileSync(targetNotePath);

    const keeperPlanBefore = await runCombinedInProcess(stateHome, [
      "chapter",
      "plan",
      "--wiki",
      wikiOne,
      "--record",
      keeperRecord,
    ]);
    expect(
      keeperPlanBefore.kind === "envelope" && keeperPlanBefore.exitCode === 0,
    ).toBe(true);
    if (keeperPlanBefore.kind !== "envelope") return;

    const snapshotBefore = storedIn(stateHome, firstStoreId);
    const keeperItemsBefore = snapshotBefore.items.filter(
      (item) =>
        item.subject.kind === "record" && item.subject.record === keeperRecord,
    );
    const keeperCoverageBefore = snapshotBefore.coverage.filter(
      (claim) =>
        claim.subject.kind === "record" &&
        claim.subject.record === keeperRecord,
    );

    const erased = await runCombinedInProcess(
      stateHome,
      eraseArguments(wikiOne, {
        version: 1,
        requestId: firstErasureRequestId,
        record: targetRecord,
      }),
    );
    expect(erased.kind).toBe("envelope");
    if (erased.kind !== "envelope") return;
    expect(erased.exitCode).toBe(0);
    expectZeroRecordLeak(erased.envelope, targetRecord);
    expect(JSON.stringify(erased.envelope)).not.toContain("Ada Erased");
    expectNoLeak({
      texts: [JSON.stringify(erased.envelope)],
      stateHome,
      recordId: targetRecord,
    });

    const data = readObject(
      erased.envelope.result.data,
      "erasure data",
      (r) => r,
    );
    expect(data["requestId"]).toBe(firstErasureRequestId);
    expect(data["storeEpoch"]).toBe(1);
    expect(data["noteCounts"]).toEqual({ chapters: 2, claims: 3 });
    const remainingSteps = Array.isArray(data["remainingOwnerSteps"])
      ? data["remainingOwnerSteps"].flatMap((entry) =>
          typeof entry === "string" ? [entry] : [],
        )
      : [];
    const expectedOwnerStepTopics = [
      /people-list\.json/i,
      /relationship section/i,
      /re-export.*store epoch/i,
      /other machine/i,
      /strictest notes.*locked storage/i,
    ];
    expect(remainingSteps.length).toBe(5);
    expect(
      expectedOwnerStepTopics.map((pattern) =>
        remainingSteps.findIndex((step) => pattern.test(step)),
      ),
    ).toEqual([0, 1, 2, 3, 4]);

    expect(readFileSync(secondStorePath).equals(secondStoreBytesBefore)).toBe(
      true,
    );
    expect(readFileSync(targetNotePath).equals(targetNoteBytesBefore)).toBe(
      true,
    );

    const snapshotAfter = storedIn(stateHome, firstStoreId);
    const keeperItemsAfter = snapshotAfter.items.filter(
      (item) =>
        item.subject.kind === "record" && item.subject.record === keeperRecord,
    );
    const keeperCoverageAfter = snapshotAfter.coverage.filter(
      (claim) =>
        claim.subject.kind === "record" &&
        claim.subject.record === keeperRecord,
    );
    expect(keeperItemsAfter).toEqual(keeperItemsBefore);
    expect(keeperCoverageAfter).toEqual(keeperCoverageBefore);

    const keeperPlanAfter = await runCombinedInProcess(stateHome, [
      "chapter",
      "plan",
      "--wiki",
      wikiOne,
      "--record",
      keeperRecord,
    ]);
    expect(
      keeperPlanAfter.kind === "envelope" && keeperPlanAfter.exitCode === 0,
    ).toBe(true);
    if (keeperPlanAfter.kind !== "envelope") return;
    const planBeforeData = readObject(
      keeperPlanBefore.envelope.result.data,
      "before plan",
      (r) => r,
    );
    const planAfterData = readObject(
      keeperPlanAfter.envelope.result.data,
      "after plan",
      (r) => r,
    );
    expect(planAfterData["items"]).toEqual(planBeforeData["items"]);
    expect(planAfterData["counted"]).toEqual(planBeforeData["counted"]);
    expect(planAfterData["coverageGaps"]).toEqual(
      planBeforeData["coverageGaps"],
    );
  });

  test("negative control: erasing an unfiled or deleted-note record succeeds without noteCounts", async () => {
    const stateHome = newStateHome();
    const deletedNoteRecord = "person_deleted_note";
    const noteRelative = "wiki/people/deleted-note.md";
    const wiki = ingestionWiki({
      storeId: firstStoreId,
      notes: {
        [noteRelative]: personNote(deletedNoteRecord, "Deleted Note"),
      },
    });

    const pushed = await pushCombinedBatch(stateHome, wiki, {
      version: 1,
      source: "reflection",
      window: {
        from: "2026-04-01T00:00:00Z",
        through: "2026-04-10T00:00:00Z",
      },
      records: [deletedNoteRecord],
      items: [
        {
          id: "deleted-note-item-1",
          kind: "own-words",
          record: deletedNoteRecord,
          locator: "reflection:deleted-1",
          occurred: "2026-04-02T10:00:00Z",
          text: "Will be erased after note is deleted.",
        },
      ],
    });
    expect(pushed.kind === "envelope" && pushed.exitCode === 0).toBe(true);

    unlinkSync(join(wiki, noteRelative));

    const erased = await runCombinedInProcess(
      stateHome,
      eraseArguments(wiki, {
        version: 1,
        requestId: secondErasureRequestId,
        record: deletedNoteRecord,
      }),
    );
    expect(erased.kind).toBe("envelope");
    if (erased.kind !== "envelope") return;
    expect(erased.exitCode).toBe(0);
    expectZeroRecordLeak(erased.envelope, deletedNoteRecord);
    expectNoLeak({
      texts: [JSON.stringify(erased.envelope)],
      stateHome,
      recordId: deletedNoteRecord,
    });
    const data = readObject(
      erased.envelope.result.data,
      "erasure data",
      (r) => r,
    );
    expect(data["noteCounts"]).toBeUndefined();
  });
});

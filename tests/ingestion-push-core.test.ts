import { describe, expect, test } from "bun:test";
import { renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chatBatch, chatItem, ownWordsBatch } from "./support/ingestion.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  personNote,
  pushArguments,
  runFixtureInProcess,
  runFixtureProcess,
  secondStoreId,
  storedIn,
} from "./support/ingestion-wiki.ts";
import { testFolder } from "./support/test-folder.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

describe("spec B checks 2, 3, 8 and 9: push, re-send, revisions, lateness, coverage and multi-wiki", () => {
  test(
    "check 2: valid push reports counts, offset-preserving coveredTo and plain output; re-ordered re-send says nothing new",
    () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki({
        notes: {
          "wiki/people/ada.md": personNote("person_ada_example", "Ada"),
          "wiki/people/ben.md": personNote("person_ben_example", "Ben"),
        },
      });
      const batch = chatBatch(
        [
          chatItem("m1", { record: "person_ada_example" }),
          chatItem("m2", { record: "person_ben_example" }),
        ],
        {
          window: {
            from: "2026-11-01T00:00:00+11:00",
            through: "2026-11-08T00:00:00+11:00",
          },
          records: ["person_ada_example", "person_ben_example"],
        },
      );

      const firstPlain = runFixtureProcess(
        stateHome,
        pushArguments(wiki, batch),
      );
      expect(firstPlain.exitCode).toBe(0);
      expect(firstPlain.stdout).toContain(
        "Stored the batch: 2 added, 0 revised, 0 unchanged.",
      );
      expect(firstPlain.stdout).toContain(
        "person_ada_example: covered to 2026-11-08T00:00:00+11:00 (no coverage gaps)",
      );
      expect(firstPlain.stdout).not.toContain("Diagnostics:");

      const storedAfterFirst = storedIn(stateHome);
      expect(storedAfterFirst.revisions).toHaveLength(2);
      expect(storedAfterFirst.coverage).toHaveLength(2);
      expect(storedAfterFirst.receiptCount).toBe(1);
      expect(storedAfterFirst.recordMarks).toEqual({
        person_ada_example: "filed",
        person_ben_example: "filed",
      });

      const reordered = {
        items: [
          {
            channel: "direct",
            occurred: "2026-11-02T09:00:00+11:00",
            locator: "chat:m2",
            record: "person_ben_example",
            kind: "interaction",
            id: "m2",
          },
          {
            channel: "direct",
            occurred: "2026-11-02T09:00:00+11:00",
            locator: "chat:m1",
            record: "person_ada_example",
            kind: "interaction",
            id: "m1",
          },
        ],
        records: ["person_ben_example", "person_ada_example"],
        window: {
          through: "2026-11-08T00:00:00+11:00",
          from: "2026-11-01T00:00:00+11:00",
        },
        source: "chat",
        version: 1,
      };
      const resendPlain = runFixtureProcess(
        stateHome,
        pushArguments(wiki, reordered),
      );
      expect(resendPlain.exitCode).toBe(0);
      expect(resendPlain.stdout).toContain(
        "Nothing new: all 2 items were already stored.",
      );
      expect(resendPlain.stdout).not.toContain("Stored the batch");
      expect(resendPlain.stdout).not.toContain("Diagnostics:");

      const storedAfterResend = storedIn(stateHome);
      expect(storedAfterResend.revisions).toEqual(storedAfterFirst.revisions);
      expect(storedAfterResend.coverage).toEqual(storedAfterFirst.coverage);
      expect(storedAfterResend.receiptCount).toBe(2);
      expect(storedAfterResend.readThrough).toBe(2);
    },
    testTimeoutForCommands(2),
  );

  test(
    "check 2b: pushing an empty batch twice says Stored when coverage is new and Nothing new on unchanged re-send",
    () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki();
      const emptyBatch = {
        version: 1,
        source: "mail",
        window: {
          from: "2026-11-01T00:00:00+11:00",
          through: "2026-11-08T00:00:00+11:00",
        },
        records: ["person_ada_example"],
        items: [],
      };
      const args = pushArguments(wiki, emptyBatch);

      const first = runFixtureProcess(stateHome, args);
      expect(first.exitCode).toBe(0);
      expect(first.stdout).toContain(
        "Stored the batch: 0 added, 0 revised, 0 unchanged.",
      );

      const second = runFixtureProcess(stateHome, args);
      expect(second.exitCode).toBe(0);
      expect(second.stdout).toContain("Nothing new:");
      expect(second.stdout).not.toContain("Stored");
    },
    testTimeoutForCommands(2),
  );

  test("check 3: edits add item revisions, re-sending batch 1 after batch 2 adds a third revision, other-offset instant is unchanged, empty items records coverage (run twice)", async () => {
    for (let trial = 0; trial < 2; trial += 1) {
      const stateHome = newStateHome();
      const wiki = ingestionWiki();

      const batch1 = chatBatch([chatItem("m1", { channel: "direct" })]);
      const batch2 = chatBatch([chatItem("m1", { channel: "group" })]);
      const otherOffset = chatBatch([
        chatItem("m1", {
          channel: "direct",
          occurred: "2026-11-01T22:00:00Z",
        }),
      ]);
      const emptyBatch = {
        version: 1,
        source: "mail",
        window: {
          from: "2026-11-01T00:00:00+11:00",
          through: "2026-11-08T00:00:00+11:00",
        },
        records: ["person_ada_example"],
        items: [],
      };

      const r1 = await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, batch1),
      );
      expect(r1.kind === "envelope" && r1.exitCode === 0).toBe(true);
      if (r1.kind === "envelope") {
        expect(r1.envelope.result.data).toMatchObject({
          added: 1,
          revised: 0,
          unchanged: 0,
          readThrough: 1,
          accepts: { version: 1, addition: 3 },
        });
      }

      const r2 = await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, batch2),
      );
      expect(r2.kind === "envelope" && r2.exitCode === 0).toBe(true);
      if (r2.kind === "envelope") {
        expect(r2.envelope.result.data).toMatchObject({
          added: 0,
          revised: 1,
          unchanged: 0,
          readThrough: 2,
        });
      }

      const r3 = await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, batch1),
      );
      expect(r3.kind === "envelope" && r3.exitCode === 0).toBe(true);
      if (r3.kind === "envelope") {
        expect(r3.envelope.result.data).toMatchObject({
          added: 0,
          revised: 1,
          unchanged: 0,
          readThrough: 3,
        });
      }

      const r4 = await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, otherOffset),
      );
      expect(r4.kind === "envelope" && r4.exitCode === 0).toBe(true);
      if (r4.kind === "envelope") {
        expect(r4.envelope.result.data).toMatchObject({
          added: 0,
          revised: 0,
          unchanged: 1,
          readThrough: 3,
        });
      }

      const r5 = await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, emptyBatch),
      );
      expect(r5.kind === "envelope" && r5.exitCode === 0).toBe(true);

      const withRefersTo = ownWordsBatch("A spring reflection.", {
        refersTo: { from: "2026-07-01", through: "2026-07-10" },
      });
      const r6 = await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, withRefersTo),
      );
      expect(r6.kind === "envelope" && r6.exitCode === 0).toBe(true);

      const stored = storedIn(stateHome);
      const chatItemRow = stored.items.find((item) => item.id === "m1");
      expect(chatItemRow?.revisionCount).toBe(3);
      expect(chatItemRow?.channel).toBe("direct");
      expect(chatItemRow?.arrival).toBe(3);
      expect(stored.coverage.some((claim) => claim.source === "mail")).toBe(
        true,
      );
      const reflectionRow = stored.items.find(
        (item) => item.id === "reflection-c3",
      );
      expect(reflectionRow?.refersTo).toEqual({
        from: "2026-07-01",
        through: "2026-07-10",
      });
    }
  });

  test("check 8: late-item flag rules and covered-to with coverage gaps for two disjoint spans", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();

    await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch(
          [chatItem("on-time", { occurred: "2026-11-02T10:00:00+11:00" })],
          {
            window: {
              from: "2026-11-01T00:00:00+11:00",
              through: "2026-11-05T00:00:00+11:00",
            },
          },
        ),
      ),
    );

    const second = await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch(
          [
            chatItem("at-through", { occurred: "2026-11-05T00:00:00+11:00" }),
            chatItem("in-gap", { occurred: "2026-11-07T12:00:00+11:00" }),
          ],
          {
            window: {
              from: "2026-11-05T00:00:00+11:00",
              through: "2026-11-08T00:00:00+11:00",
            },
          },
        ),
      ),
    );
    expect(second.kind === "envelope" && second.exitCode === 0).toBe(true);

    const third = await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch(
          [
            chatItem("late-one", { occurred: "2026-11-03T10:00:00+11:00" }),
            chatItem("on-time", {
              occurred: "2026-11-02T10:00:00+11:00",
              channel: "group",
            }),
          ],
          {
            window: {
              from: "2026-11-01T00:00:00+11:00",
              through: "2026-11-04T00:00:00+11:00",
            },
          },
        ),
      ),
    );
    expect(third.kind === "envelope" && third.exitCode === 0).toBe(true);

    await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch(
          [
            chatItem("late-one", {
              occurred: "2026-11-03T10:00:00+11:00",
              channel: "group",
            }),
          ],
          {
            window: {
              from: "2026-11-01T00:00:00+11:00",
              through: "2026-11-04T00:00:00+11:00",
            },
          },
        ),
      ),
    );

    const disjoint = await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch([], {
          window: {
            from: "2026-11-12T00:00:00+11:00",
            through: "2026-11-15T00:00:00+11:00",
          },
        }),
      ),
    );
    expect(disjoint.kind).toBe("envelope");
    if (disjoint.kind === "envelope") {
      expect(disjoint.envelope.result.data).toMatchObject({
        records: [
          {
            record: "person_ada_example",
            coveredTo: "2026-11-15T00:00:00+11:00",
            coverageGaps: [
              {
                from: "2026-11-08T00:00:00+11:00",
                through: "2026-11-12T00:00:00+11:00",
              },
            ],
          },
        ],
      });
    }

    const stored = storedIn(stateHome);
    const byId = new Map(stored.items.map((item) => [item.id, item]));
    expect(byId.get("on-time")?.late).toBe(false);
    expect(byId.get("at-through")?.late).toBe(false);
    expect(byId.get("in-gap")?.late).toBe(false);
    expect(byId.get("late-one")?.late).toBe(true);
    expect(byId.get("late-one")?.revisionCount).toBe(2);
  });

  test("check 9: two wikis stay isolated on one tool, a moved wiki keeps its store, and a fresh ID starts a separate store", async () => {
    const stateHome = newStateHome();
    const wiki1 = ingestionWiki({ storeId: firstStoreId });
    const wiki2 = ingestionWiki({ storeId: secondStoreId });
    const batchA = chatBatch([chatItem("shared-id", { channel: "direct" })]);
    const batchB = chatBatch([chatItem("shared-id", { channel: "group" })]);

    const p1 = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki1, batchA),
    );
    const p2 = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki2, batchB),
    );
    const p3 = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki1, batchA),
    );
    expect(p1.kind === "envelope" && p1.exitCode === 0).toBe(true);
    expect(p2.kind === "envelope" && p2.exitCode === 0).toBe(true);
    expect(p3.kind === "envelope" && p3.exitCode === 0).toBe(true);
    if (p3.kind === "envelope") {
      expect(p3.envelope.result.data).toMatchObject({
        added: 0,
        revised: 0,
        unchanged: 1,
      });
    }
    expect(storedIn(stateHome, firstStoreId).items[0]?.channel).toBe("direct");
    expect(storedIn(stateHome, secondStoreId).items[0]?.channel).toBe("group");

    const movedFolder = join(testFolder("moved-wiki-"), "relocated");
    renameSync(wiki1, movedFolder);
    const afterMove = await runFixtureInProcess(
      stateHome,
      pushArguments(movedFolder, batchA),
    );
    expect(afterMove.kind === "envelope" && afterMove.exitCode === 0).toBe(
      true,
    );
    if (afterMove.kind === "envelope") {
      expect(afterMove.envelope.result.data).toMatchObject({
        added: 0,
        revised: 0,
        unchanged: 1,
      });
    }

    const thirdStoreId = "33333333-3333-4333-8333-333333333333";
    writeFileSync(
      join(movedFolder, "item-store-id.json"),
      JSON.stringify({ version: 1, storeId: thirdStoreId }),
    );
    const freshStore = await runFixtureInProcess(
      stateHome,
      pushArguments(movedFolder, batchA),
    );
    expect(freshStore.kind === "envelope" && freshStore.exitCode === 0).toBe(
      true,
    );
    if (freshStore.kind === "envelope") {
      expect(freshStore.envelope.result.data).toMatchObject({
        added: 1,
        revised: 0,
        unchanged: 0,
      });
    }
    expect(storedIn(stateHome, thirdStoreId).items).toHaveLength(1);
  });
});

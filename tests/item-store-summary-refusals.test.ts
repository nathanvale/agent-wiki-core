import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readItemStoreSummary } from "../src/shared/item-store/summary.ts";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  pushArguments,
  runFixtureInProcess,
  runFixtureProcess,
  secondStoreId,
  storeFolderIn,
  storePathIn,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import {
  assertEveryPlainInstantLabelledUtc,
  assertExclusiveLockAvailable,
  attemptSecondConnectionPush,
  expectInProcessSummaryRefusal,
  expectProcessSummaryRefusal,
  readSummaryData,
} from "./support/item-store-summary.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

function writeMismatchedStore(storePath: string, wrongId: string): void {
  const database = new Database(storePath, { create: true, readwrite: true });
  try {
    database.run(
      "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
    );
    database
      .query("INSERT INTO meta (key, value) VALUES (?, ?)")
      .run("store_id", wrongId);
    database
      .query("INSERT INTO meta (key, value) VALUES (?, ?)")
      .run("fingerprint_algorithm", "1");
    database.run("PRAGMA user_version = 3");
  } finally {
    database.close();
  }
}

describe("spec F check 9: item-store summary refusals and span class properties", () => {
  test(
    "missing or invalid identity, corrupt store, busy store, mismatched store ID and unresolvable state folder are refused with repair",
    async () => {
      const stateHome = newStateHome();
      const missingIdentityWiki = ingestionWiki({ storeId: null });
      expectInProcessSummaryRefusal(
        await runFixtureInProcess(stateHome, [
          "item-store",
          "summary",
          "--wiki",
          missingIdentityWiki,
        ]),
        /item-store-id\.json/i,
      );
      expectProcessSummaryRefusal(
        runFixtureProcess(stateHome, [
          "item-store",
          "summary",
          "--wiki",
          missingIdentityWiki,
          "--json",
        ]),
        /item-store-id\.json/i,
      );

      const invalidIdentityWiki = ingestionWiki({
        rawIdentity: '{"version": 1, "storeId": "not-a-uuid"}',
      });
      expectInProcessSummaryRefusal(
        await runFixtureInProcess(stateHome, [
          "item-store",
          "summary",
          "--wiki",
          invalidIdentityWiki,
        ]),
        /item-store-id\.json/i,
      );

      const corruptState = newStateHome();
      const corruptWiki = ingestionWiki();
      mkdirSync(storeFolderIn(corruptState), { recursive: true });
      writeFileSync(storePathIn(corruptState), "not a sqlite database");
      expectInProcessSummaryRefusal(
        await runFixtureInProcess(corruptState, [
          "item-store",
          "summary",
          "--wiki",
          corruptWiki,
        ]),
        /corrupt/i,
      );
      expectProcessSummaryRefusal(
        runFixtureProcess(corruptState, [
          "item-store",
          "summary",
          "--wiki",
          corruptWiki,
          "--json",
        ]),
        /corrupt/i,
      );

      const mismatchState = newStateHome();
      const mismatchWiki = ingestionWiki({ storeId: firstStoreId });
      mkdirSync(storeFolderIn(mismatchState), { recursive: true });
      writeMismatchedStore(storePathIn(mismatchState), secondStoreId);
      expectInProcessSummaryRefusal(
        await runFixtureInProcess(mismatchState, [
          "item-store",
          "summary",
          "--wiki",
          mismatchWiki,
        ]),
        /another store ID/i,
      );

      const busyState = newStateHome();
      const busyWiki = ingestionWiki();
      const busyPush = await runFixtureInProcess(
        busyState,
        pushArguments(
          busyWiki,
          chatBatch([chatItem("m-busy", { record: "person_ada_example" })]),
        ),
      );
      expect(busyPush.kind).toBe("envelope");
      const holder = new Database(storePathIn(busyState), {
        create: false,
        readwrite: true,
      });
      holder.run("BEGIN EXCLUSIVE");
      try {
        expectProcessSummaryRefusal(
          runFixtureProcess(busyState, [
            "item-store",
            "summary",
            "--wiki",
            busyWiki,
            "--json",
          ]),
          /busy|locked/i,
        );
      } finally {
        holder.run("ROLLBACK");
        holder.close();
      }

      const unresolvedWiki = ingestionWiki({ storeId: firstStoreId });
      expectInProcessSummaryRefusal(
        await runFixtureInProcess(null, [
          "item-store",
          "summary",
          "--wiki",
          unresolvedWiki,
        ]),
        /state folder|XDG_STATE_HOME|HOME/i,
      );
    },
    testTimeoutForCommands(3),
  );

  test(
    "property class: generated disjoint and merged spans with varied offsets preserve gap count, UTC labels, zero locator leaks and unchanged store bytes",
    async () => {
      const offsets = ["Z", "+02:00", "-05:00", "+11:00"] as const;
      const formatDayWithOffset = (
        utcDay: number,
        offset: (typeof offsets)[number],
      ): { readonly text: string; readonly utcIso: string } => {
        const utcMs = Date.UTC(2026, 10, utcDay, 0, 0, 0);
        const utcIso = new Date(utcMs).toISOString().replace(/\.000Z$/, "Z");
        if (offset === "Z") return { text: utcIso, utcIso };
        const sign = offset.startsWith("-") ? -1 : 1;
        const hours = Number.parseInt(offset.slice(1, 3), 10);
        const shifted = new Date(utcMs + sign * hours * 3_600_000);
        const text = `${shifted.toISOString().slice(0, 19)}${offset}`;
        return { text, utcIso };
      };

      const spanSpecs = [
        { id: "single", segments: [[1, 4]] },
        {
          id: "two-disjoint",
          segments: [
            [1, 3],
            [6, 9],
          ],
        },
        {
          id: "three-disjoint",
          segments: [
            [1, 3],
            [6, 8],
            [12, 14],
          ],
        },
        {
          id: "adjacent-and-overlap",
          segments: [
            [1, 5],
            [5, 9],
            [7, 11],
          ],
        },
      ] as const;

      for (const [specIndex, spec] of spanSpecs.entries()) {
        const stateHome = newStateHome();
        const wiki = ingestionWiki();
        const locatorSentinel = `chat:gen-loc-${spec.id}`;
        const merged: { startDay: number; endDay: number }[] = [];
        for (const [index, [startDay, endDay]] of spec.segments.entries()) {
          const offset = offsets[(specIndex + index) % offsets.length] ?? "Z";
          const from = formatDayWithOffset(startDay, offset);
          const through = formatDayWithOffset(endDay, offset);
          const pushed = await runFixtureInProcess(
            stateHome,
            pushArguments(
              wiki,
              chatBatch(
                [
                  chatItem(`gen-${String(index)}`, {
                    record: "person_ada_example",
                    locator: `${locatorSentinel}-${String(index)}`,
                    occurred: from.text,
                  }),
                ],
                {
                  window: { from: from.text, through: through.text },
                  records: ["person_ada_example"],
                },
              ),
            ),
          );
          expect(pushed.kind, spec.id).toBe("envelope");
          if (pushed.kind === "envelope") {
            expect(pushed.envelope.result.causeCode, spec.id).toBe(
              "SUCCESS_COMPLETED",
            );
          }
          const last = merged.at(-1);
          if (last !== undefined && startDay <= last.endDay) {
            last.endDay = Math.max(last.endDay, endDay);
          } else {
            merged.push({ startDay, endDay });
          }
        }
        const expectedCoveredTo = formatDayWithOffset(
          merged.at(-1)?.endDay ?? 1,
          "Z",
        ).utcIso;
        const expectedGaps = merged.slice(1).map((span, index) => ({
          from: formatDayWithOffset(merged[index]?.endDay ?? 1, "Z").utcIso,
          through: formatDayWithOffset(span.startDay, "Z").utcIso,
        }));
        const storePath = storePathIn(stateHome);
        const bytesBefore = readFileSync(storePath);
        const outcome = await runFixtureInProcess(stateHome, [
          "item-store",
          "summary",
          "--wiki",
          wiki,
        ]);
        expect(outcome.kind, spec.id).toBe("envelope");
        if (outcome.kind !== "envelope") continue;
        expect(outcome.envelope.result.causeCode, spec.id).toBe(
          "SUCCESS_UNCHANGED",
        );
        const summary = readSummaryData(outcome.envelope.result.data);
        expect(summary.coverage, spec.id).toEqual([
          {
            source: "chat",
            record: "person_ada_example",
            coveredTo: expectedCoveredTo,
            coverageGaps: expectedGaps,
          },
        ]);
        expect(JSON.stringify(outcome.envelope), spec.id).not.toContain(
          locatorSentinel,
        );
        const plainRun = runFixtureProcess(stateHome, [
          "item-store",
          "summary",
          "--wiki",
          wiki,
        ]);
        expect(plainRun.exitCode, spec.id).toBe(0);
        assertEveryPlainInstantLabelledUtc(plainRun.stdout);
        expect(plainRun.stdout, spec.id).not.toContain(locatorSentinel);
        expect(readFileSync(storePath), spec.id).toEqual(bytesBefore);
      }
    },
    testTimeoutForCommands(4),
  );

  test("summary reads every field from one committed state inside a deferred read transaction", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const seeded = await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch(
          [
            chatItem("m-single-1", {
              record: "person_ada_example",
              occurred: "2026-11-02T00:00:00Z",
            }),
          ],
          {
            window: {
              from: "2026-11-01T00:00:00Z",
              through: "2026-11-05T00:00:00Z",
            },
            records: ["person_ada_example"],
          },
        ),
      ),
    );
    expect(seeded.kind).toBe("envelope");

    const storePath = storePathIn(stateHome);
    const bytesBefore = readFileSync(storePath);
    const midReadAttempts: (
      | { readonly committed: true }
      | { readonly committed: false; readonly code: string }
    )[] = [];

    const outcome = readItemStoreSummary(storeSelectionIn(stateHome), {
      afterReadThrough: () => {
        midReadAttempts.push(attemptSecondConnectionPush(storePath));
      },
    });

    expect(midReadAttempts).toEqual([
      { committed: false, code: "SQLITE_BUSY" },
    ]);
    expect(outcome.kind).toBe("summary");
    if (outcome.kind === "summary") {
      expect(outcome.summary.counts).toEqual({
        items: 1,
        itemRevisions: 1,
        pushReceipts: 1,
      });
      expect(outcome.summary.readThrough).toBe(1);
      expect(outcome.summary.latestPush?.added).toBe(1);
      expect(outcome.summary.latestPush?.revised).toBe(0);
      expect(outcome.summary.latestPush?.unchanged).toBe(0);
      expect(outcome.summary.coverage).toEqual([
        {
          source: "chat",
          record: "person_ada_example",
          coveredTo: "2026-11-05T00:00:00Z",
          coverageGaps: [],
        },
      ]);
      expect(outcome.summary.recordMarks).toEqual([
        { record: "person_ada_example", mark: "filed", itemCount: 1 },
      ]);
    }
    expect(readFileSync(storePath)).toEqual(bytesBefore);
    expect(attemptSecondConnectionPush(storePath)).toEqual({ committed: true });
  });

  test("summary uses a deferred read transaction without blocking on BEGIN IMMEDIATE and ends on refusal and thrown error", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const seeded = await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch([
          chatItem("m-deferred-1", {
            record: "person_ada_example",
            occurred: "2026-11-02T00:00:00Z",
          }),
        ]),
      ),
    );
    expect(seeded.kind).toBe("envelope");

    const storePath = storePathIn(stateHome);
    const selection = storeSelectionIn(stateHome);

    const immediateWriter = new Database(storePath, {
      create: false,
      readwrite: true,
    });
    immediateWriter.run("BEGIN IMMEDIATE");
    try {
      immediateWriter
        .query(
          "INSERT INTO receipts (operation_id, sequence, batch_fingerprint, added, revised, unchanged, highest_arrival) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .run("op-uncommitted", 2, "batch-fp-uncommitted", 1, 0, 0, 2);
      const duringImmediate = readItemStoreSummary(selection);
      expect(duringImmediate.kind).toBe("summary");
      if (duringImmediate.kind === "summary") {
        expect(duringImmediate.summary.counts.pushReceipts).toBe(1);
      }
    } finally {
      immediateWriter.run("ROLLBACK");
      immediateWriter.close();
    }

    const thrownOutcome = readItemStoreSummary(selection, {
      afterReadThrough: () => {
        throw new Error("injected summary failure");
      },
    });
    expect(thrownOutcome.kind).toBe("refused");
    if (thrownOutcome.kind === "refused") {
      expect(thrownOutcome.reason).toBe("store-error");
      expect(thrownOutcome.message).toContain("Repair:");
    }
    assertExclusiveLockAvailable(storePath);

    const corruptMarkWriter = new Database(storePath, {
      create: false,
      readwrite: true,
    });
    try {
      corruptMarkWriter.run("PRAGMA ignore_check_constraints = ON");
      corruptMarkWriter
        .query("UPDATE record_marks SET mark = ? WHERE record = ?")
        .run("bogus-mark", "person_ada_example");
    } finally {
      corruptMarkWriter.close();
    }
    const refusalOutcome = readItemStoreSummary(selection);
    expect(refusalOutcome.kind).toBe("refused");
    if (refusalOutcome.kind === "refused") {
      expect(refusalOutcome.reason).toBe("corrupt");
      expect(refusalOutcome.message).toContain("Repair:");
    }
    assertExclusiveLockAvailable(storePath);
  });
});

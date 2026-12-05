import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
} from "./support/ingestion-wiki.ts";
import {
  assertEveryPlainInstantLabelledUtc,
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
      const cases = [
        {
          id: "disjoint-offsets",
          label: "three disjoint spans with non-UTC offsets",
          windows: [
            {
              from: "2026-11-01T02:00:00+02:00",
              through: "2026-11-03T02:00:00+02:00",
            },
            {
              from: "2026-11-06T00:00:00-05:00",
              through: "2026-11-08T00:00:00-05:00",
            },
            {
              from: "2026-11-12T00:00:00Z",
              through: "2026-11-14T00:00:00Z",
            },
          ],
          expectedCoveredTo: "2026-11-14T00:00:00Z",
          expectedGaps: [
            {
              from: "2026-11-03T00:00:00Z",
              through: "2026-11-06T05:00:00Z",
            },
            {
              from: "2026-11-08T05:00:00Z",
              through: "2026-11-12T00:00:00Z",
            },
          ],
        },
        {
          id: "merged-spans",
          label: "adjacent and overlapping spans merge with zero gaps",
          windows: [
            {
              from: "2026-11-01T00:00:00Z",
              through: "2026-11-05T00:00:00Z",
            },
            {
              from: "2026-11-05T00:00:00Z",
              through: "2026-11-09T00:00:00Z",
            },
            {
              from: "2026-11-07T00:00:00Z",
              through: "2026-11-11T00:00:00Z",
            },
          ],
          expectedCoveredTo: "2026-11-11T00:00:00Z",
          expectedGaps: [],
        },
      ] as const;

      for (const scenario of cases) {
        const stateHome = newStateHome();
        const wiki = ingestionWiki();
        const locatorSentinel = `chat:gen-loc-${scenario.id}`;
        for (const [index, window] of scenario.windows.entries()) {
          const pushed = await runFixtureInProcess(
            stateHome,
            pushArguments(
              wiki,
              chatBatch(
                [
                  chatItem(`gen-${String(index)}`, {
                    record: "person_ada_example",
                    locator: `${locatorSentinel}-${String(index)}`,
                    occurred: window.from,
                  }),
                ],
                { window, records: ["person_ada_example"] },
              ),
            ),
          );
          expect(pushed.kind, scenario.label).toBe("envelope");
          if (pushed.kind === "envelope") {
            expect(pushed.envelope.result.causeCode, scenario.label).toBe(
              "SUCCESS_COMPLETED",
            );
          }
        }
        const storePath = storePathIn(stateHome);
        const bytesBefore = readFileSync(storePath);
        const outcome = await runFixtureInProcess(stateHome, [
          "item-store",
          "summary",
          "--wiki",
          wiki,
        ]);
        expect(outcome.kind, scenario.label).toBe("envelope");
        if (outcome.kind !== "envelope") continue;
        expect(outcome.envelope.result.causeCode, scenario.label).toBe(
          "SUCCESS_UNCHANGED",
        );
        const summary = readSummaryData(outcome.envelope.result.data);
        expect(summary.coverage, scenario.label).toEqual([
          {
            source: "chat",
            record: "person_ada_example",
            coveredTo: scenario.expectedCoveredTo,
            coverageGaps: scenario.expectedGaps,
          },
        ]);
        expect(JSON.stringify(outcome.envelope), scenario.label).not.toContain(
          locatorSentinel,
        );
        const plainRun = runFixtureProcess(stateHome, [
          "item-store",
          "summary",
          "--wiki",
          wiki,
        ]);
        expect(plainRun.exitCode, scenario.label).toBe(0);
        assertEveryPlainInstantLabelledUtc(plainRun.stdout);
        expect(plainRun.stdout, scenario.label).not.toContain(locatorSentinel);
        expect(readFileSync(storePath), scenario.label).toEqual(bytesBefore);
      }
    },
    testTimeoutForCommands(3),
  );
});

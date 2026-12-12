import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { chatBatch, chatItem, ownWordsBatch } from "./support/ingestion.ts";
import { expectedStoreFormatVersion } from "./support/ingestion-store-faults.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  parseProcessEnvelope,
  personNote,
  pushArguments,
  runFixtureInProcess,
  runFixtureProcess,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import {
  assertEveryPlainInstantLabelledUtc,
  readSummaryData,
} from "./support/item-store-summary.ts";
import { parseJsonRecord, readObject } from "./support/json.ts";
import { expectNoLeak, expectPlainCovers } from "./support/output-checks.ts";
import { root, testTimeoutForCommands } from "./support/wiki.ts";

const expectedBatchContractOracle = { version: 1, addition: 4 } as const;

describe("spec F check 9: item-store summary in process and as a real process", () => {
  test(
    "prints store ID, format version, accepted contract, counts, readThrough, latest push, waiting, orphaned, disjoint coverage gaps, UTC plain output, zero text/locator leaks and zero bytes changed",
    async () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki({
        notes: {
          "wiki/people/ada-example.md": personNote("person_ada_example", "Ada"),
          "wiki/people/orphan-example.md": personNote(
            "person_orphan_example",
            "Orphan",
          ),
        },
      });
      const secretText = "PRIVATE_SUMMARY_LEAK_SENTINEL_TEXT";
      const secretChatLocator = "chat:secret-locator-9911";
      const secretReflectionLocator = "reflection:secret-locator-9922";

      const pushOne = await runFixtureInProcess(
        stateHome,
        pushArguments(
          wiki,
          chatBatch(
            [
              chatItem("m-1", {
                record: "person_ada_example",
                locator: secretChatLocator,
                occurred: "2026-11-02T00:00:00Z",
              }),
              chatItem("m-orphan-1", {
                record: "person_orphan_example",
                locator: "chat:orphan-locator-1",
                occurred: "2026-11-03T00:00:00Z",
              }),
              chatItem("m-wait-1", {
                record: "person_waiting_example",
                locator: "chat:waiting-locator-1",
                occurred: "2026-11-04T00:00:00Z",
              }),
            ],
            {
              window: {
                from: "2026-11-01T00:00:00Z",
                through: "2026-11-05T00:00:00Z",
              },
              records: [
                "person_ada_example",
                "person_orphan_example",
                "person_waiting_example",
              ],
              unfiled: [{ record: "person_waiting_example", family: "person" }],
            },
          ),
        ),
      );
      expect(pushOne.kind).toBe("envelope");
      if (pushOne.kind === "envelope") {
        expect(pushOne.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
      }

      const pushTwo = await runFixtureInProcess(
        stateHome,
        pushArguments(
          wiki,
          chatBatch(
            [
              chatItem("m-1", {
                record: "person_ada_example",
                locator: secretChatLocator,
                channel: "group",
                occurred: "2026-11-12T00:00:00Z",
              }),
            ],
            {
              window: {
                from: "2026-11-10T00:00:00Z",
                through: "2026-11-15T00:00:00Z",
              },
              records: ["person_ada_example"],
            },
          ),
        ),
      );
      expect(pushTwo.kind).toBe("envelope");
      if (pushTwo.kind === "envelope") {
        expect(pushTwo.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
      }

      const pushThree = await runFixtureInProcess(
        stateHome,
        pushArguments(
          wiki,
          ownWordsBatch(secretText, {
            id: "r-secret",
            locator: secretReflectionLocator,
            occurred: "2026-11-01T10:00:00Z",
          }),
        ),
      );
      expect(pushThree.kind).toBe("envelope");
      if (pushThree.kind === "envelope") {
        expect(pushThree.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
      }

      rmSync(join(wiki, "wiki/people/orphan-example.md"));

      const storePath = storePathIn(stateHome);
      const bytesBefore = readFileSync(storePath);

      const inProcessOutcome = await runFixtureInProcess(stateHome, [
        "item-store",
        "summary",
        "--wiki",
        wiki,
      ]);
      expect(inProcessOutcome.kind).toBe("envelope");
      if (inProcessOutcome.kind !== "envelope") return;
      expect(inProcessOutcome.envelope.result.causeCode).toBe(
        "SUCCESS_UNCHANGED",
      );
      const summary = readSummaryData(inProcessOutcome.envelope.result.data);
      expect(summary.storeId).toBe(firstStoreId);
      expect(summary.storeExists).toBe(true);
      expect(summary.formatVersion).toBe(expectedStoreFormatVersion);
      expect(summary.storeEpoch).toBe(0);
      expect(summary.accepts).toEqual(expectedBatchContractOracle);
      expect(summary.counts).toEqual({
        items: 4,
        itemRevisions: 5,
        retractions: 0,
        pushReceipts: 3,
      });
      expect(summary.readThrough).toBe(5);
      expect(summary.latestPush).not.toBeNull();
      expect(summary.latestPush?.kind).toBe("recorded");
      if (summary.latestPush?.kind === "recorded") {
        expect(summary.latestPush.added).toBe(1);
        expect(summary.latestPush.revised).toBe(0);
        expect(summary.latestPush.unchanged).toBe(0);
        expect(summary.latestPush.arrivedAt).toMatch(
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/,
        );
      }
      expect(summary.waiting).toEqual([
        { record: "person_waiting_example", itemCount: 1 },
      ]);
      expect(summary.orphaned).toEqual([
        { record: "person_orphan_example", itemCount: 1 },
      ]);
      expect(summary.coverage).toEqual([
        {
          source: "chat",
          record: "person_ada_example",
          coveredTo: "2026-11-15T00:00:00Z",
          coverageGaps: [
            {
              from: "2026-11-05T00:00:00Z",
              through: "2026-11-10T00:00:00Z",
            },
          ],
        },
        {
          source: "chat",
          record: "person_orphan_example",
          coveredTo: "2026-11-05T00:00:00Z",
          coverageGaps: [],
        },
        {
          source: "chat",
          record: "person_waiting_example",
          coveredTo: "2026-11-05T00:00:00Z",
          coverageGaps: [],
        },
        {
          source: "reflection",
          record: "person_ada_example",
          coveredTo: "2026-11-02T00:00:00Z",
          coverageGaps: [],
        },
      ]);

      const jsonRun = runFixtureProcess(stateHome, [
        "item-store",
        "summary",
        "--wiki",
        wiki,
        "--json",
      ]);
      expect(jsonRun.exitCode, `${jsonRun.stderr}${jsonRun.stdout}`).toBe(0);
      const processEnvelope = parseProcessEnvelope(jsonRun);
      const processResult = readObject(
        processEnvelope["result"],
        "process.result",
        (record) => record,
      );
      expect(readSummaryData(processResult["data"])).toEqual(summary);

      const plainRun = runFixtureProcess(stateHome, [
        "item-store",
        "summary",
        "--wiki",
        wiki,
      ]);
      expect(plainRun.exitCode, plainRun.stderr).toBe(0);
      expect(plainRun.stderr).toBe("");
      expect(jsonRun.stderr).toBe("");
      expect(plainRun.stdout).toContain(`Store ID: ${firstStoreId}`);
      expect(plainRun.stdout).toContain(
        `Format version: ${String(expectedStoreFormatVersion)}`,
      );
      expect(plainRun.stdout).toContain(
        "Accepted contract: version 1, addition 4",
      );
      expect(plainRun.stdout).toContain(
        "Counts: 4 items, 5 item revisions, 0 retractions, 3 push receipts",
      );
      expect(plainRun.stdout).toContain("Read-through: 5");
      expect(plainRun.stdout).toContain("person_waiting_example: 1 item");
      expect(plainRun.stdout).toContain("person_orphan_example: 1 item");
      expect(plainRun.stdout).toContain(
        "2026-11-05T00:00:00 UTC to 2026-11-10T00:00:00 UTC",
      );
      const utcInstant = (value: unknown): string =>
        typeof value === "string" && value.endsWith("Z")
          ? `${value.slice(0, -1)} UTC`
          : String(value);

      expectPlainCovers(summary, plainRun.stdout, {
        omit: ["storeExists", "latestPush.kind"],
        allowPlainLines: [inProcessOutcome.envelope.message, "Parties: none"],
        format: {
          "latestPush.arrivedAt": utcInstant,
          "coverage[].coveredTo": utcInstant,
          "coverage[].coverageGaps[].from": utcInstant,
          "coverage[].coverageGaps[].through": utcInstant,
        },
        context: "item-store summary plain",
      });
      assertEveryPlainInstantLabelledUtc(plainRun.stdout);

      for (const [context, output] of [
        ["in-process JSON", JSON.stringify(inProcessOutcome.envelope)],
        ["real-process JSON", jsonRun.stdout],
        ["plain stdout", plainRun.stdout],
      ] as const) {
        expectNoLeak(
          output,
          [
            { label: "item text", value: secretText },
            { label: "chat locator", value: secretChatLocator },
            { label: "reflection locator", value: secretReflectionLocator },
            { label: "orphan locator", value: "chat:orphan-locator-1" },
            { label: "waiting locator", value: "chat:waiting-locator-1" },
          ],
          { context },
        );
      }

      expect(readFileSync(storePath)).toEqual(bytesBefore);
    },
    testTimeoutForCommands(2),
  );

  test(
    "missing database prints empty summary and creates no store file, in process and as a real process",
    async () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki({ storeId: firstStoreId });

      const inProcessOutcome = await runFixtureInProcess(stateHome, [
        "item-store",
        "summary",
        "--wiki",
        wiki,
      ]);
      expect(inProcessOutcome.kind).toBe("envelope");
      if (inProcessOutcome.kind !== "envelope") return;
      expect(inProcessOutcome.envelope.result.causeCode).toBe(
        "SUCCESS_UNCHANGED",
      );
      expect(inProcessOutcome.envelope.message).toMatch(
        /no .*store exists yet/i,
      );
      const summary = readSummaryData(inProcessOutcome.envelope.result.data);
      expect(summary).toEqual({
        storeId: firstStoreId,
        storeExists: false,
        formatVersion: null,
        storeEpoch: 0,
        accepts: expectedBatchContractOracle,
        counts: { items: 0, itemRevisions: 0, retractions: 0, pushReceipts: 0 },
        nonOwnWordsTextRows: 0,
        readThrough: 0,
        latestPush: null,
        waiting: [],
        orphaned: [],
        coverage: [],
        parties: [],
      });

      const plainRun = runFixtureProcess(stateHome, [
        "item-store",
        "summary",
        "--wiki",
        wiki,
      ]);
      expect(plainRun.exitCode, plainRun.stderr).toBe(0);
      expect(plainRun.stderr).toBe("");
      expect(plainRun.stdout).toMatch(/no .*store exists yet/i);
      expect(plainRun.stdout).toContain(`Store ID: ${firstStoreId}`);
      expect(plainRun.stdout).toContain("Format version: none");
      expect(plainRun.stdout).toContain("Read-through: 0");
      expectPlainCovers(summary, plainRun.stdout, {
        format: {
          storeExists: (value) =>
            value === false ? "Store: none (no store exists yet)" : "",
          formatVersion: (value) =>
            value === null
              ? "Format version: none"
              : typeof value === "number"
                ? String(value)
                : "",
          latestPush: (value) => (value === null ? "Latest push: none" : ""),
        },
        allowPlainLines: [
          inProcessOutcome.envelope.message,
          "Waiting records: none",
          "Orphaned records: none",
          "Coverage: none",
          "Parties: none",
        ],
        context: "empty item-store summary plain",
      });
      expect(existsSync(storePathIn(stateHome, firstStoreId))).toBe(false);
    },
    testTimeoutForCommands(1),
  );

  test("recorded-surface.json lists item-store summary in fixtureDiscovery", () => {
    const surface = parseJsonRecord(
      readFileSync(join(root, "recorded-surface.json"), "utf8"),
      "recorded-surface.json",
    );
    const fixtureDiscovery = readObject(
      surface["fixtureDiscovery"],
      "public-surface.fixtureDiscovery",
      (record) => record,
    );
    const availablePaths = fixtureDiscovery["availablePaths"];
    expect(Array.isArray(availablePaths)).toBe(true);
    expect(availablePaths).toContain("fixture-wiki.item-store.summary");
  });
});

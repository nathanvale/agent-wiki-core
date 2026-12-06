import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { assertIngestionOption } from "../src/ingestion/option.ts";
import {
  chatBatch,
  chatItem,
  exampleDeclarationsOracle,
} from "./support/ingestion.ts";
import { expectedStoreFormatVersion } from "./support/ingestion-store-faults.ts";
import {
  ingestionWiki,
  newStateHome,
  parseProcessEnvelope,
  pushArguments,
  readPragmaUserVersion,
  readSqlReceipts,
  runFixtureInProcess,
  runFixtureProcess,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import {
  assertEveryPlainInstantLabelledUtc,
  readSummaryData,
} from "./support/item-store-summary.ts";
import { readObject } from "./support/json.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const arrivalClassSeed = 233_001;

function nextInteger(state: { value: number }): number {
  state.value = (Math.imul(state.value, 1_664_525) + 1_013_904_223) >>> 0;
  return state.value;
}

function formatExpectedUtcJson(date: Date): string {
  return date.toISOString().replace(/\.000Z$/, "Z");
}

function formatExpectedUtcPlain(date: Date): string {
  return `${formatExpectedUtcJson(date).slice(0, -1)} UTC`;
}

function generateValidUtcInstants(seed: number): readonly Date[] {
  const rng = { value: seed };
  const instants: Date[] = [
    new Date("2024-02-29T23:59:59.999Z"),
    new Date("2026-01-01T00:00:00.000Z"),
    new Date("2026-12-31T23:59:59.000Z"),
  ];
  const baseMilliseconds = Date.UTC(2025, 0, 1, 0, 0, 0, 0);
  const spanMilliseconds = 365 * 24 * 60 * 60 * 1000;
  for (let index = 0; index < 8; index += 1) {
    const offset =
      ((nextInteger(rng) % 1_000_000) / 1_000_000) * spanMilliseconds;
    const wholeMs = Math.floor(offset);
    instants.push(new Date(baseMilliseconds + wholeMs));
  }
  return instants;
}

describe("spec F check 9: push receipt arrival time from ingestion.clock", () => {
  test(
    "second unchanged push records its exact ingestion.clock instant in receipts and item-store summary JSON and plain output",
    async () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki();
      const batch = chatBatch([chatItem("same-item-1")]);
      const firstInstant = "2026-12-06T09:15:30.000Z";
      const secondInstant = "2026-12-06T10:45:12.250Z";

      const firstPush = await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, batch),
        { ingestionClock: () => new Date(firstInstant) },
      );
      expect(firstPush.kind === "envelope" && firstPush.exitCode === 0).toBe(
        true,
      );

      const secondPush = await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, batch),
        { ingestionClock: () => new Date(secondInstant) },
      );
      expect(secondPush.kind === "envelope" && secondPush.exitCode === 0).toBe(
        true,
      );

      const storePath = storePathIn(stateHome);
      expect(readPragmaUserVersion(storePath)).toBe(expectedStoreFormatVersion);
      const receipts = readSqlReceipts(storePath);
      expect(receipts).toHaveLength(2);
      expect(receipts[0]).toMatchObject({
        sequence: 1,
        added: 1,
        revised: 0,
        unchanged: 0,
        arrived_at: firstInstant,
      });
      expect(receipts[1]).toMatchObject({
        sequence: 2,
        added: 0,
        revised: 0,
        unchanged: 1,
        arrived_at: secondInstant,
      });

      const inProcessSummary = await runFixtureInProcess(stateHome, [
        "item-store",
        "summary",
        "--wiki",
        wiki,
      ]);
      expect(inProcessSummary.kind).toBe("envelope");
      if (inProcessSummary.kind !== "envelope") return;
      const summaryData = readSummaryData(
        inProcessSummary.envelope.result.data,
      );
      expect(summaryData.latestPush).toEqual({
        arrivedAt: "2026-12-06T10:45:12.250Z",
        added: 0,
        revised: 0,
        unchanged: 1,
      });

      const jsonRun = runFixtureProcess(stateHome, [
        "item-store",
        "summary",
        "--wiki",
        wiki,
        "--json",
      ]);
      expect(jsonRun.exitCode).toBe(0);
      const jsonResult = readObject(
        parseProcessEnvelope(jsonRun)["result"],
        "result",
        (record) => record,
      );
      expect(readSummaryData(jsonResult["data"]).latestPush).toEqual({
        arrivedAt: "2026-12-06T10:45:12.250Z",
        added: 0,
        revised: 0,
        unchanged: 1,
      });

      const plainRun = runFixtureProcess(stateHome, [
        "item-store",
        "summary",
        "--wiki",
        wiki,
      ]);
      expect(plainRun.exitCode).toBe(0);
      expect(plainRun.stdout).toContain(
        "Latest push: 2026-12-06T10:45:12.250 UTC (0 added, 0 revised, 1 unchanged)",
      );
      assertEveryPlainInstantLabelledUtc(plainRun.stdout);
    },
    testTimeoutForCommands(3),
  );

  test(`generated valid UTC instant class (seed ${String(arrivalClassSeed)}): unchanged pushes record each exact instant in SQL and summary`, async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const batch = chatBatch([chatItem("class-item-1")]);
    const instants = generateValidUtcInstants(arrivalClassSeed);

    for (const [index, instant] of instants.entries()) {
      const pushed = await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, batch),
        { ingestionClock: () => instant },
      );
      expect(pushed.kind === "envelope" && pushed.exitCode === 0).toBe(true);

      const summary = await runFixtureInProcess(stateHome, [
        "item-store",
        "summary",
        "--wiki",
        wiki,
      ]);
      expect(summary.kind).toBe("envelope");
      if (summary.kind !== "envelope") return;
      const summaryData = readSummaryData(summary.envelope.result.data);
      expect(summaryData.latestPush?.arrivedAt).toBe(
        formatExpectedUtcJson(instant),
      );
      expect(summaryData.latestPush?.added).toBe(index === 0 ? 1 : 0);
      expect(summaryData.latestPush?.unchanged).toBe(index === 0 ? 0 : 1);
    }

    const receipts = readSqlReceipts(storePathIn(stateHome));
    expect(receipts).toHaveLength(instants.length);
    for (const [index, instant] of instants.entries()) {
      expect(receipts[index]?.arrived_at).toBe(instant.toISOString());
    }

    const lastInstant = instants.at(-1);
    expect(lastInstant).toBeDefined();
    if (lastInstant === undefined) return;
    const plainRun = runFixtureProcess(stateHome, [
      "item-store",
      "summary",
      "--wiki",
      wiki,
    ]);
    expect(plainRun.exitCode).toBe(0);
    expect(plainRun.stdout).toContain(
      `Latest push: ${formatExpectedUtcPlain(lastInstant)} (0 added, 0 revised, 1 unchanged)`,
    );
  });

  test(
    "invalid instant from ingestion.clock refuses the push naming ingestion.clock and writes nothing",
    async () => {
      const invalidInstants: readonly {
        readonly label: string;
        readonly clock: () => Date;
      }[] = [
        { label: "NaN Date", clock: () => new Date(Number.NaN) },
        { label: "unparseable Date", clock: () => new Date("not-a-date") },
        {
          label: "positive Infinity Date",
          clock: () => new Date(Number.POSITIVE_INFINITY),
        },
        {
          label: "negative Infinity Date",
          clock: () => new Date(Number.NEGATIVE_INFINITY),
        },
      ];

      for (const entry of invalidInstants) {
        const stateHome = newStateHome();
        const wiki = ingestionWiki();
        const outcome = await runFixtureInProcess(
          stateHome,
          pushArguments(wiki, chatBatch([chatItem("invalid-clock-item")])),
          { ingestionClock: entry.clock },
        );
        expect(outcome.kind, entry.label).toBe("envelope");
        if (outcome.kind !== "envelope") continue;
        expect(outcome.exitCode, entry.label).toBe(3);
        expect(outcome.envelope.result.causeCode, entry.label).toBe(
          "DOMAIN_PRECONDITION_UNMET",
        );
        expect(outcome.envelope.result.transactionState, entry.label).toBe(
          "unchanged",
        );
        expect(outcome.envelope.message, entry.label).toContain("Repair:");
        expect(outcome.envelope.message, entry.label).toContain(
          "ingestion.clock",
        );
        expect(existsSync(storePathIn(stateHome)), entry.label).toBe(false);
      }

      const seededHome = newStateHome();
      const wiki = ingestionWiki();
      const seeded = await runFixtureInProcess(
        seededHome,
        pushArguments(wiki, chatBatch([chatItem("before-bad-clock")])),
        { ingestionClock: () => new Date("2026-12-06T08:00:00Z") },
      );
      expect(seeded.kind === "envelope" && seeded.exitCode === 0).toBe(true);
      const storePath = storePathIn(seededHome);
      const bytesBefore = readFileSync(storePath);

      const realProcessRefusal = runFixtureProcess(
        seededHome,
        [
          ...pushArguments(wiki, chatBatch([chatItem("after-bad-clock")])),
          "--json",
        ],
        { extraEnv: { FIXTURE_WIKI_INGESTION_CLOCK: "not-a-date" } },
      );
      expect(realProcessRefusal.exitCode).toBe(3);
      const envelope = parseProcessEnvelope(realProcessRefusal);
      expect(envelope["result"]).toMatchObject({
        causeCode: "DOMAIN_PRECONDITION_UNMET",
        outcome: "refused",
        transactionState: "unchanged",
      });
      expect(String(envelope["message"])).toContain("Repair:");
      expect(String(envelope["message"])).toContain("ingestion.clock");
      expect(readFileSync(storePath)).toEqual(bytesBefore);
    },
    testTimeoutForCommands(2),
  );

  test("non-function ingestion.clock is refused by assertIngestionOption with a repair naming ingestion.clock", () => {
    const stateStub = {
      descriptor: {
        ifNoResult: {
          step: {
            kind: "command",
            command: "fixture-wiki.state.report",
            args: [],
          },
        },
      },
    };
    const invalidOption: unknown = {
      ...exampleDeclarationsOracle,
      state: stateStub,
      clock: "2026-12-06T09:00:00Z",
    };
    expect(() => {
      Reflect.apply(assertIngestionOption, undefined, [
        "fixture-wiki",
        invalidOption,
      ]);
    }).toThrow(/Repair:.*ingestion\.clock/);
  });
});

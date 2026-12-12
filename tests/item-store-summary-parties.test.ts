import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { partyKey } from "agent-wiki-core/ingestion";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  ingestionWiki,
  newStateHome,
  parseProcessEnvelope,
  personNote,
  pushArguments,
  runFixtureInProcess,
  runFixtureProcess,
} from "./support/ingestion-wiki.ts";
import { readSummaryData } from "./support/item-store-summary.ts";
import { readObject } from "./support/json.ts";
import { expectNoLeak, expectPlainCovers } from "./support/output-checks.ts";
import { fixedTestDay } from "./support/seal-check.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const fixedSecret = new Uint8Array(
  Array.from({ length: 32 }, (_, index) => index),
);
const secretHex = Buffer.from(fixedSecret).toString("hex");
const secretBase64 = Buffer.from(fixedSecret).toString("base64");
const handleA = "+61 491 570 156";
const handleB = "grace.example@example.com";

const keyAOutcome = partyKey({
  kind: "phone",
  handle: handleA,
  defaultCallingCode: "+61",
  secret: fixedSecret,
});
const keyBOutcome = partyKey({
  kind: "email",
  handle: handleB,
  secret: fixedSecret,
});
if (!keyAOutcome.ok || !keyBOutcome.ok) {
  throw new Error("Expected valid fictional party keys.");
}
const partyA = keyAOutcome.key;
const partyB = keyBOutcome.key;

const fixedPushClock = () => new Date(`${fixedTestDay}T10:00:00Z`);

async function seedSummaryPartiesWorld() {
  const stateHome = newStateHome();
  const wiki = ingestionWiki({
    notes: {
      "wiki/people/ada-example.md": personNote(
        "person_ada_example",
        "Ada Example",
      ),
    },
  });

  const chatBatch = {
    version: 1,
    source: "chat",
    window: {
      from: "2025-10-01T00:00:00Z",
      through: "2025-12-01T00:00:00Z",
    },
    records: [],
    parties: [partyA, partyB],
    items: [
      {
        id: "sum-a-covered",
        kind: "interaction",
        party: partyA,
        locator: "chat:sum-a-covered",
        occurred: "2025-10-10T09:00:00Z",
        channel: "direct",
      },
      {
        id: "sum-a-uncovered",
        kind: "interaction",
        party: partyA,
        locator: "chat:sum-a-uncovered",
        occurred: "2025-11-20T09:00:00Z",
        channel: "direct",
      },
      {
        id: "sum-b-1",
        kind: "interaction",
        party: partyB,
        locator: "chat:sum-b-1",
        occurred: "2025-10-12T09:00:00Z",
        channel: "direct",
      },
      {
        id: "sum-b-2",
        kind: "interaction",
        party: partyB,
        locator: "chat:sum-b-2",
        occurred: "2025-11-22T09:00:00Z",
        channel: "direct",
      },
    ],
  };

  const mailBatch = {
    version: 1,
    source: "mail",
    window: {
      from: "2025-11-01T00:00:00Z",
      through: "2025-12-01T00:00:00Z",
    },
    records: [],
    parties: [partyB],
    items: [
      {
        id: "sum-mail-b-1",
        kind: "interaction",
        party: partyB,
        locator: "mail:sum-mail-b-1",
        occurred: "2025-11-05T09:00:00Z",
        channel: "inbox",
      },
    ],
  };

  const pushChat = await runFixtureInProcess(
    stateHome,
    pushArguments(wiki, chatBatch),
    { ingestionClock: fixedPushClock },
  );
  expect(pushChat).toMatchObject({ kind: "envelope", exitCode: 0 });

  const pushMail = await runFixtureInProcess(
    stateHome,
    pushArguments(wiki, mailBatch),
    { ingestionClock: fixedPushClock },
  );
  expect(pushMail).toMatchObject({ kind: "envelope", exitCode: 0 });

  writeFileSync(
    join(wiki, "people-list.json"),
    JSON.stringify({
      version: 1,
      rows: [
        {
          party: partyA,
          record: "person_ada_example",
          through: "2025-11-15T00:00:00Z",
        },
      ],
    }),
  );

  return { stateHome, wiki };
}

describe("spec H check 7: item-store summary counts party keys, unlinked party keys and unlinked items per source", () => {
  test(
    "tells apart unlinked party keys from unlinked items, prints counts in plain output, and reads no clock",
    async () => {
      const { stateHome, wiki } = await seedSummaryPartiesWorld();

      const throwingClockCli = fixtureWiki({
        environment: { XDG_STATE_HOME: stateHome },
        ingestion: true,
        ingestionClock: () => {
          throw new Error("item-store summary must not read ingestion.clock");
        },
      });
      const inProcessOutcome = await throwingClockCli.inProcess([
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
      expect(summary.parties).toEqual([
        {
          source: "chat",
          partyKeys: 2,
          unlinkedPartyKeys: 1,
          unlinkedItems: 3,
        },
        {
          source: "mail",
          partyKeys: 1,
          unlinkedPartyKeys: 1,
          unlinkedItems: 1,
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
      expect(jsonRun.stderr).toBe("");
      const processEnvelope = parseProcessEnvelope(jsonRun);
      const processResult = readObject(
        processEnvelope["result"],
        "summary.result",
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
      expect(plainRun.stdout).toContain(
        "chat: 2 party keys (1 unlinked party key, 3 unlinked items)",
      );
      expect(plainRun.stdout).toContain(
        "mail: 1 party key (1 unlinked party key, 1 unlinked item)",
      );

      const utcInstant = (value: unknown): string =>
        typeof value === "string" && value.endsWith("Z")
          ? `${value.slice(0, -1)} UTC`
          : String(value);

      expectPlainCovers(summary, plainRun.stdout, {
        omit: ["storeExists", "latestPush.kind"],
        allowPlainLines: [
          inProcessOutcome.envelope.message,
          "Waiting records: none",
          "Orphaned records: none",
          "Coverage: none",
        ],
        format: {
          "latestPush.arrivedAt": utcInstant,
        },
        context: "item-store summary parties plain",
      });
    },
    testTimeoutForCommands(2),
  );
});

describe("spec H check 9: item-store summary leaks no party key, handle or secret", () => {
  test(
    "in-process JSON, real-process JSON and plain summary outputs hold no party key, handle or secret bytes",
    async () => {
      const { stateHome, wiki } = await seedSummaryPartiesWorld();
      const leakValues = [
        { label: "partyA", value: partyA },
        { label: "partyB", value: partyB },
        { label: "handleA", value: handleA },
        { label: "handleB", value: handleB },
        { label: "secretHex", value: secretHex },
        { label: "secretBase64", value: secretBase64 },
      ];

      const inProcessOutcome = await runFixtureInProcess(stateHome, [
        "item-store",
        "summary",
        "--wiki",
        wiki,
      ]);
      expect(inProcessOutcome.kind).toBe("envelope");
      if (inProcessOutcome.kind !== "envelope") return;
      expectNoLeak(JSON.stringify(inProcessOutcome.envelope), leakValues, {
        context: "in-process summary JSON",
      });

      const jsonRun = runFixtureProcess(stateHome, [
        "item-store",
        "summary",
        "--wiki",
        wiki,
        "--json",
      ]);
      expect(jsonRun.exitCode, `${jsonRun.stderr}${jsonRun.stdout}`).toBe(0);
      expectNoLeak(`${jsonRun.stdout}\n${jsonRun.stderr}`, leakValues, {
        context: "real-process summary JSON",
      });

      const plainRun = runFixtureProcess(stateHome, [
        "item-store",
        "summary",
        "--wiki",
        wiki,
      ]);
      expect(plainRun.exitCode, plainRun.stderr).toBe(0);
      expectNoLeak(`${plainRun.stdout}\n${plainRun.stderr}`, leakValues, {
        context: "real-process summary plain",
      });
    },
    testTimeoutForCommands(2),
  );
});

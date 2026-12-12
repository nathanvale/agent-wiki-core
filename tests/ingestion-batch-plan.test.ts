import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  assertPlanMatchesPush,
  envelopeData,
  lateCountForBatch,
  mustPartyKey,
  processEnvelopeData,
} from "./support/ingestion-plan.ts";
import {
  ingestionWiki,
  newStateHome,
  personNote,
  planArguments,
  pushArguments,
  runFixtureInProcess,
  runFixtureProcess,
  storePathIn,
  writeBatchFile,
} from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { expectPlainCovers } from "./support/output-checks.ts";
import { fixedTestDay } from "./support/seal-check.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const fixedSecret = new Uint8Array(
  Array.from({ length: 32 }, (_, index) => index + 7),
);
const partyA = mustPartyKey("phone", "+61 491 570 156", fixedSecret);
const partyB = mustPartyKey("email", "grace.example@example.com", fixedSecret);
const fixedPushClock = () => new Date(`${fixedTestDay}T10:00:00Z`);

function snapshotTree(folder: string): readonly [string, string][] {
  if (!existsSync(folder)) return [];
  const entries: [string, string][] = [];
  const walk = (current: string, prefix: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true }).toSorted(
      (left, right) =>
        left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
    )) {
      const fullPath = join(current, entry.name);
      const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) walk(fullPath, relative);
      else entries.push([relative, readFileSync(fullPath).toString("hex")]);
    }
  };
  walk(folder, "");
  return entries;
}

function parityBatch(offset: string, textSuffix: string) {
  return {
    version: 1,
    source: "reflection",
    window: {
      from: `2025-11-01T00:00:00${offset}`,
      through: `2025-11-15T00:00:00${offset}`,
    },
    records: ["person_ada_example"],
    unfiled: [{ record: "person_ada_example", family: "person" }],
    parties: [partyA, partyB],
    items: [
      {
        id: "parity-rec-1",
        kind: "own-words",
        record: "person_ada_example",
        locator: "reflection:parity-rec-1",
        occurred: `2025-11-02T09:00:00${offset}`,
        text: `note ${textSuffix}`,
      },
      {
        id: "parity-party-1",
        kind: "interaction",
        party: partyA,
        locator: "reflection:parity-party-1",
        occurred: `2025-11-03T09:00:00${offset}`,
      },
      {
        id: "parity-party-2",
        kind: "interaction",
        party: partyB,
        locator: "reflection:parity-party-2",
        occurred: `2025-11-04T09:00:00${offset}`,
      },
    ],
  };
}

describe("spec H check 8: ingestion-batch plan parity, wouldRefuse and plain output", () => {
  for (const linkedRow of [false, true]) {
    test(
      `plan and push agree in process and as a real process on empty and re-sent stores (linkedRow=${String(linkedRow)})`,
      async () => {
        const stateHome = newStateHome();
        const wiki = ingestionWiki({
          notes: {
            "wiki/people/ada-example.md": personNote(
              "person_ada_example",
              "Ada Example",
            ),
          },
        });
        if (linkedRow) {
          writeFileSync(
            join(wiki, "people-list.json"),
            JSON.stringify({
              version: 1,
              rows: [{ party: partyA, record: "person_ada_example" }],
            }),
          );
          const partyOnlyBatchPath = writeBatchFile({
            version: 1,
            source: "chat",
            window: {
              from: "2025-10-01T00:00:00+05:30",
              through: "2025-10-15T00:00:00+05:30",
            },
            records: [],
            parties: [partyA],
            items: [
              {
                id: "seed-party-early",
                kind: "interaction",
                party: partyA,
                locator: "chat:seed-party-early",
                occurred: "2025-10-05T09:00:00+05:30",
                channel: "direct",
              },
            ],
          });
          envelopeData(
            await runFixtureInProcess(
              stateHome,
              pushArguments(wiki, partyOnlyBatchPath),
              { ingestionClock: fixedPushClock },
            ),
          );
        }

        const firstBatch = parityBatch("+05:30", "v1");
        const firstPath = writeBatchFile(firstBatch);
        const beforeFirstPlan = snapshotTree(stateHome);

        const firstPlan = envelopeData(
          await runFixtureInProcess(stateHome, planArguments(wiki, firstPath)),
        );
        expect(snapshotTree(stateHome)).toEqual(beforeFirstPlan);
        expect(firstPlan["unlinkedPartyKeys"]).toBe(linkedRow ? 1 : 2);

        const firstPush = envelopeData(
          await runFixtureInProcess(stateHome, pushArguments(wiki, firstPath), {
            ingestionClock: fixedPushClock,
          }),
        );
        assertPlanMatchesPush(
          firstPlan,
          firstPush,
          lateCountForBatch(
            stateHome,
            firstBatch.source,
            firstBatch.items.map((item) => item.id),
          ),
        );

        const storeBytesBeforeSecond = readFileSync(storePathIn(stateHome));
        const stateBeforeSecond = snapshotTree(stateHome);

        const resendPlanProc = runFixtureProcess(stateHome, [
          ...planArguments(wiki, firstPath),
          "--json",
        ]);
        const resendPlan = processEnvelopeData(resendPlanProc);
        expect(readFileSync(storePathIn(stateHome))).toEqual(
          storeBytesBeforeSecond,
        );
        expect(snapshotTree(stateHome)).toEqual(stateBeforeSecond);
        expect(resendPlan["wouldAdd"]).toBe(0);
        expect(resendPlan["wouldRevise"]).toBe(0);
        expect(resendPlan["unchanged"]).toBe(3);

        const resendPushProc = runFixtureProcess(
          stateHome,
          [...pushArguments(wiki, firstPath), "--json"],
          {
            extraEnv: {
              FIXTURE_WIKI_INGESTION_CLOCK: `${fixedTestDay}T10:00:00Z`,
            },
          },
        );
        const resendPush = processEnvelopeData(resendPushProc);
        assertPlanMatchesPush(
          resendPlan,
          resendPush,
          lateCountForBatch(
            stateHome,
            firstBatch.source,
            firstBatch.items.map((item) => item.id),
          ),
        );
      },
      testTimeoutForCommands(4),
    );
  }

  test(
    "would-refuse batch exits 0 with push findings, unreadable batch refuses, and plain output covers every field",
    async () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki({
        notes: {
          "wiki/people/ada-example.md": personNote(
            "person_ada_example",
            "Ada Example",
          ),
        },
      });

      const validBatch = parityBatch("+05:30", "plain");
      const validPath = writeBatchFile(validBatch);
      const validJson = envelopeData(
        await runFixtureInProcess(stateHome, planArguments(wiki, validPath)),
      );
      const validPlain = runFixtureProcess(
        stateHome,
        planArguments(wiki, validPath),
      );
      expect(validPlain.exitCode, validPlain.stderr).toBe(0);
      expect(validPlain.stderr).toBe("");
      expectPlainCovers(validJson, validPlain.stdout, {
        omit: ["wouldRefuse"],
        context: "ingestion-batch plan ready plain",
      });

      const badBatch = {
        version: 1,
        source: "chat",
        window: {
          from: "2025-11-01T00:00:00Z",
          through: "2025-11-08T00:00:00Z",
        },
        records: ["person_unknown_example"],
        items: [
          {
            id: "bad-1",
            kind: "interaction",
            record: "person_unknown_example",
            locator: "chat:bad-1",
            occurred: "2025-11-02T09:00:00Z",
            channel: "direct",
          },
        ],
      };
      const badPath = writeBatchFile(badBatch);
      const pushRefusal = await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, badPath),
        { ingestionClock: fixedPushClock },
      );
      expect(pushRefusal.kind).toBe("envelope");
      if (pushRefusal.kind !== "envelope") {
        throw new Error("Expected envelope from refused push.");
      }
      expect(pushRefusal.exitCode, pushRefusal.envelope.message).toBe(3);
      const pushRefusalData = readObject(
        pushRefusal.envelope.result.data,
        "pushRefusal.data",
        (record) => record,
      );

      const planRefusal = envelopeData(
        await runFixtureInProcess(stateHome, planArguments(wiki, badPath)),
      );
      expect(planRefusal["wouldRefuse"]).toBe(true);
      expect(planRefusal["findings"]).toEqual(pushRefusalData["findings"]);
      expect(planRefusal["accepts"]).toEqual(pushRefusalData["accepts"]);

      const badPlain = runFixtureProcess(
        stateHome,
        planArguments(wiki, badPath),
      );
      expect(badPlain.exitCode, badPlain.stderr).toBe(0);
      expect(badPlain.stderr).toBe("");
      expect(badPlain.stdout).toContain("records.0");
      expect(badPlain.stdout).toContain("record-not-filed");
      expect(badPlain.stdout).toContain("Repair:");
      expectPlainCovers(planRefusal, badPlain.stdout, {
        omit: ["wouldRefuse"],
        allowPlainLines: [/^Would refuse the batch/, /^Repair:/],
        context: "ingestion-batch plan wouldRefuse plain",
      });

      const nonJsonPath = writeBatchFile("{not-json", "broken.json");
      const nonJsonPlan = await runFixtureInProcess(
        stateHome,
        planArguments(wiki, nonJsonPath),
      );
      expect(nonJsonPlan.kind).toBe("envelope");
      if (nonJsonPlan.kind !== "envelope") {
        throw new Error("Expected envelope for non-JSON batch.");
      }
      expect(nonJsonPlan.exitCode, nonJsonPlan.envelope.message).toBe(3);
      expect(nonJsonPlan.envelope.result.causeCode).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );
    },
    testTimeoutForCommands(4),
  );
});

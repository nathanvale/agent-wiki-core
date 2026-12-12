import { describe, expect, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { runChapterPlanInProcess } from "./support/chapter-plan.ts";
import {
  ingestionWiki,
  newStateHome,
  pushArguments,
  runFixtureInProcess,
  storePathIn,
  storedIn,
} from "./support/ingestion-wiki.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { fixedTestDay } from "./support/seal-check.ts";

const partyA =
  "pk1_a873f72d1f1a3d55acf3e43245f212956e431f95e01bc9a48598af6472ed68f2";
const partyB =
  "pk1_f45ae0047c6e9360c91cdc6319c56484d43497684fa115446a9217741a94c7b2";
const fixedPushClock = () => new Date(`${fixedTestDay}T10:00:00Z`);
const fixedPlanClock = () => new Date(`${fixedTestDay}T12:00:00Z`);

describe("spec H check 4: chapter plan record resolution, lateness per party key, and push ignores invalid people list", () => {
  test("undated people list row makes chapter plan list key items and count episodes; removing row removes them with unchanged store bytes", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const batch = {
      version: 1,
      source: "chat",
      window: {
        from: "2025-12-01T00:00:00Z",
        through: "2025-12-08T00:00:00Z",
      },
      records: [],
      parties: [partyA],
      items: [
        {
          id: "plan-msg-1",
          kind: "interaction",
          party: partyA,
          locator: "chat:plan-msg-1",
          occurred: "2025-12-02T09:00:00Z",
          channel: "direct",
        },
        {
          id: "plan-msg-2",
          kind: "interaction",
          party: partyA,
          locator: "chat:plan-msg-2",
          occurred: "2025-12-04T15:00:00Z",
          channel: "direct",
        },
      ],
    };

    const pushed = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, batch),
      { ingestionClock: fixedPushClock },
    );
    expect(pushed).toMatchObject({ kind: "envelope", exitCode: 0 });

    const storeBytesBefore = readFileSync(storePathIn(stateHome));
    const peopleListPath = join(wiki, "people-list.json");
    writeFileSync(
      peopleListPath,
      JSON.stringify({
        version: 1,
        rows: [{ party: partyA, record: "person_ada_example" }],
      }),
    );

    const planCli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        clock: fixedPlanClock,
      },
    });

    const withRow = await runChapterPlanInProcess(
      planCli,
      wiki,
      "person_ada_example",
    );
    expect(withRow).toMatchObject({
      contactEpisodes: {
        written: 2,
        other: 0,
      },
      items: [{ locator: "chat:plan-msg-1" }, { locator: "chat:plan-msg-2" }],
    });

    rmSync(peopleListPath);
    const withoutRow = await runChapterPlanInProcess(
      planCli,
      wiki,
      "person_ada_example",
    );
    expect(withoutRow).toMatchObject({
      contactEpisodes: {
        written: 0,
        other: 0,
      },
      items: [],
    });

    const storeBytesAfter = readFileSync(storePathIn(stateHome));
    expect(Buffer.compare(storeBytesBefore, storeBytesAfter)).toBe(0);
  });

  test("an item for key A inside key B's earlier window is not late; inside key A's earlier window it is late", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();

    const firstPushKeyB = {
      version: 1,
      source: "chat",
      window: {
        from: "2025-12-01T00:00:00Z",
        through: "2025-12-08T00:00:00Z",
      },
      records: [],
      parties: [partyB],
      items: [],
    };
    const r1 = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, firstPushKeyB),
      { ingestionClock: () => new Date(`${fixedTestDay}T10:00:00Z`) },
    );
    expect(r1).toMatchObject({ kind: "envelope", exitCode: 0 });

    const secondPushKeyA = {
      version: 1,
      source: "chat",
      window: {
        from: "2025-12-01T00:00:00Z",
        through: "2025-12-08T00:00:00Z",
      },
      records: [],
      parties: [partyA],
      items: [
        {
          id: "key-a-first",
          kind: "interaction",
          party: partyA,
          locator: "chat:key-a-first",
          occurred: "2025-12-03T09:00:00Z",
          channel: "direct",
        },
      ],
    };
    const r2 = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, secondPushKeyA),
      { ingestionClock: () => new Date(`${fixedTestDay}T10:05:00Z`) },
    );
    expect(r2).toMatchObject({ kind: "envelope", exitCode: 0 });

    const thirdPushKeyALate = {
      version: 1,
      source: "chat",
      window: {
        from: "2025-12-01T00:00:00Z",
        through: "2025-12-08T00:00:00Z",
      },
      records: [],
      parties: [partyA],
      items: [
        {
          id: "key-a-late",
          kind: "interaction",
          party: partyA,
          locator: "chat:key-a-late",
          occurred: "2025-12-04T09:00:00Z",
          channel: "direct",
        },
      ],
    };
    const r3 = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, thirdPushKeyALate),
      { ingestionClock: () => new Date(`${fixedTestDay}T10:10:00Z`) },
    );
    expect(r3).toMatchObject({ kind: "envelope", exitCode: 0 });

    const stored = storedIn(stateHome);
    const lateCount = stored.items.filter((item) => item.late).length;
    const onTimeCount = stored.items.filter((item) => !item.late).length;
    expect(lateCount).toBe(1);
    expect(onTimeCount).toBe(1);
    expect(stored.items.find((item) => item.id === "key-a-first")?.late).toBe(
      false,
    );
    expect(stored.items.find((item) => item.id === "key-a-late")?.late).toBe(
      true,
    );
  });

  test("an invalid people-list.json does not stop ingestion-batch push, and refuses chapter plan without echoing values", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const badKey = "not-a-valid-party-key-secret-value";
    writeFileSync(
      join(wiki, "people-list.json"),
      JSON.stringify({
        version: 1,
        rows: [{ party: badKey, record: "person_ada_example" }],
      }),
    );

    const batch = {
      version: 1,
      source: "chat",
      window: {
        from: "2025-12-01T00:00:00Z",
        through: "2025-12-08T00:00:00Z",
      },
      records: [],
      parties: [partyA],
      items: [
        {
          id: "invalid-pl-msg-1",
          kind: "interaction",
          party: partyA,
          locator: "chat:invalid-pl-msg-1",
          occurred: "2025-12-02T09:00:00Z",
          channel: "direct",
        },
      ],
    };
    const pushed = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, batch),
      { ingestionClock: fixedPushClock },
    );
    expect(pushed.kind).toBe("envelope");
    if (pushed.kind === "envelope") {
      expect(pushed.exitCode, pushed.envelope.message).toBe(0);
    }

    const planCli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        clock: fixedPlanClock,
      },
    });
    const planRefused = await planCli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      wiki,
      "--record",
      "person_ada_example",
    ]);
    expect(planRefused.kind).toBe("envelope");
    if (planRefused.kind === "envelope") {
      expect(planRefused.exitCode, planRefused.envelope.message).toBe(3);
      expect(planRefused.envelope.message).toContain("rows.0.party");
      expect(planRefused.envelope.message).toContain("shape");
      expect(planRefused.envelope.message).not.toContain(badKey);
    }
  });
});

import { describe, expect, test } from "bun:test";
import {
  assertPlanMatchesPush,
  envelopeData,
  lateCountForBatch,
  mustPartyKey,
} from "./support/ingestion-plan.ts";
import {
  ingestionWiki,
  newStateHome,
  personNote,
  planArguments,
  pushArguments,
  runFixtureInProcess,
  writeBatchFile,
} from "./support/ingestion-wiki.ts";
import { fixedTestDay } from "./support/seal-check.ts";

const fixedSecret = new Uint8Array(
  Array.from({ length: 32 }, (_, index) => index + 19),
);
const partyA = mustPartyKey("phone", "+61 491 570 156", fixedSecret);
const fixedPushClock = () => new Date(`${fixedTestDay}T10:00:00Z`);

describe("spec H check 8: ingestion-batch plan literal counts and generated batch parity", () => {
  test("literal counts for revised, unchanged and known-late items match following push and readItemStore", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/ada-example.md": personNote(
          "person_ada_example",
          "Ada Example",
        ),
      },
    });

    const seedBatch1 = {
      version: 1,
      source: "reflection",
      window: {
        from: "2025-10-01T00:00:00Z",
        through: "2025-10-20T00:00:00Z",
      },
      records: ["person_ada_example"],
      items: [
        {
          id: "item-revise",
          kind: "own-words",
          record: "person_ada_example",
          locator: "reflection:item-revise",
          occurred: "2025-10-02T09:00:00Z",
          text: "before",
        },
        {
          id: "item-unchanged",
          kind: "own-words",
          record: "person_ada_example",
          locator: "reflection:item-unchanged",
          occurred: "2025-10-03T09:00:00Z",
          text: "same",
        },
      ],
    };
    envelopeData(
      await runFixtureInProcess(stateHome, pushArguments(wiki, seedBatch1), {
        ingestionClock: fixedPushClock,
      }),
    );

    const seedBatch2 = {
      version: 1,
      source: "reflection",
      window: {
        from: "2025-10-01T00:00:00Z",
        through: "2025-10-25T00:00:00Z",
      },
      records: ["person_ada_example"],
      items: [
        {
          id: "item-known-late",
          kind: "own-words",
          record: "person_ada_example",
          locator: "reflection:item-known-late",
          occurred: "2025-10-05T09:00:00Z",
          text: "arrived late on first push",
        },
      ],
    };
    envelopeData(
      await runFixtureInProcess(stateHome, pushArguments(wiki, seedBatch2), {
        ingestionClock: fixedPushClock,
      }),
    );

    const nextBatch = {
      version: 1,
      source: "reflection",
      window: {
        from: "2025-10-01T00:00:00Z",
        through: "2025-10-30T00:00:00Z",
      },
      records: ["person_ada_example"],
      items: [
        {
          id: "item-revise",
          kind: "own-words",
          record: "person_ada_example",
          locator: "reflection:item-revise",
          occurred: "2025-10-02T09:00:00Z",
          text: "after",
        },
        {
          id: "item-unchanged",
          kind: "own-words",
          record: "person_ada_example",
          locator: "reflection:item-unchanged",
          occurred: "2025-10-03T09:00:00Z",
          text: "same",
        },
        {
          id: "item-known-late",
          kind: "own-words",
          record: "person_ada_example",
          locator: "reflection:item-known-late",
          occurred: "2025-10-05T09:00:00Z",
          text: "arrived late on first push",
        },
        {
          id: "item-new-late",
          kind: "own-words",
          record: "person_ada_example",
          locator: "reflection:item-new-late",
          occurred: "2025-10-06T09:00:00Z",
          text: "new late item",
        },
      ],
    };
    const nextPath = writeBatchFile(nextBatch);
    const plan = envelopeData(
      await runFixtureInProcess(stateHome, planArguments(wiki, nextPath)),
    );
    expect(plan["wouldAdd"]).toBe(1);
    expect(plan["wouldRevise"]).toBe(1);
    expect(plan["unchanged"]).toBe(2);
    expect(plan["wouldBeLate"]).toBe(2);

    const pushed = envelopeData(
      await runFixtureInProcess(stateHome, pushArguments(wiki, nextPath), {
        ingestionClock: fixedPushClock,
      }),
    );
    assertPlanMatchesPush(
      plan,
      pushed,
      lateCountForBatch(
        stateHome,
        nextBatch.source,
        nextBatch.items.map((item) => item.id),
      ),
    );
  });

  test("generated batches across item states and offsets always match following push and readItemStore", async () => {
    const cases = [
      {
        label: "all-new-utc",
        offset: "Z",
        includeRevised: false,
        includeUnchanged: false,
        includeLateNew: false,
        includeParty: true,
        expectedAdd: 1,
        expectedRevise: 0,
        expectedUnchanged: 0,
        expectedLate: 0,
      },
      {
        label: "mixed-positive-offset",
        offset: "+02:00",
        includeRevised: true,
        includeUnchanged: true,
        includeLateNew: true,
        includeParty: true,
        expectedAdd: 2,
        expectedRevise: 1,
        expectedUnchanged: 1,
        expectedLate: 1,
      },
      {
        label: "revised-only-negative-offset",
        offset: "-04:00",
        includeRevised: true,
        includeUnchanged: false,
        includeLateNew: false,
        includeParty: false,
        expectedAdd: 1,
        expectedRevise: 1,
        expectedUnchanged: 0,
        expectedLate: 0,
      },
      {
        label: "late-and-unchanged",
        offset: "+09:30",
        includeRevised: false,
        includeUnchanged: true,
        includeLateNew: true,
        includeParty: true,
        expectedAdd: 2,
        expectedRevise: 0,
        expectedUnchanged: 1,
        expectedLate: 1,
      },
    ] as const;

    for (const scenario of cases) {
      const stateHome = newStateHome();
      const wiki = ingestionWiki({
        notes: {
          "wiki/people/ada-example.md": personNote(
            "person_ada_example",
            "Ada Example",
          ),
        },
      });
      const baseBatch = {
        version: 1,
        source: "reflection",
        window: {
          from: `2025-10-01T00:00:00${scenario.offset}`,
          through: `2025-10-10T00:00:00${scenario.offset}`,
        },
        records: ["person_ada_example"],
        parties: [partyA],
        items: [
          {
            id: "gen-rev",
            kind: "own-words",
            record: "person_ada_example",
            locator: "reflection:gen-rev",
            occurred: `2025-10-02T10:00:00${scenario.offset}`,
            text: "orig",
          },
          {
            id: "gen-same",
            kind: "own-words",
            party: partyA,
            locator: "reflection:gen-same",
            occurred: `2025-10-03T10:00:00${scenario.offset}`,
            text: "stable",
          },
        ],
      };
      envelopeData(
        await runFixtureInProcess(stateHome, pushArguments(wiki, baseBatch), {
          ingestionClock: fixedPushClock,
        }),
      );

      const items: Record<string, unknown>[] = [
        {
          id: `gen-new-${scenario.label}`,
          kind: "interaction",
          record: "person_ada_example",
          locator: `reflection:gen-new-${scenario.label}`,
          occurred: `2025-10-12T10:00:00${scenario.offset}`,
        },
      ];
      if (scenario.includeRevised) {
        items.push({
          id: "gen-rev",
          kind: "own-words",
          record: "person_ada_example",
          locator: "reflection:gen-rev",
          occurred: `2025-10-02T10:00:00${scenario.offset}`,
          text: "edited",
        });
      }
      if (scenario.includeUnchanged) {
        items.push({
          id: "gen-same",
          kind: "own-words",
          party: partyA,
          locator: "reflection:gen-same",
          occurred: `2025-10-03T10:00:00${scenario.offset}`,
          text: "stable",
        });
      }
      if (scenario.includeLateNew) {
        items.push({
          id: `gen-late-${scenario.label}`,
          kind: "interaction",
          record: "person_ada_example",
          locator: `reflection:gen-late-${scenario.label}`,
          occurred: `2025-10-04T10:00:00${scenario.offset}`,
        });
      }
      const nextBatch = {
        version: 1,
        source: "reflection",
        window: {
          from: `2025-10-01T00:00:00${scenario.offset}`,
          through: `2025-10-20T00:00:00${scenario.offset}`,
        },
        records: ["person_ada_example"],
        ...(scenario.includeParty || scenario.includeUnchanged
          ? { parties: [partyA] }
          : {}),
        items,
      };
      const path = writeBatchFile(nextBatch);
      const plan = envelopeData(
        await runFixtureInProcess(stateHome, planArguments(wiki, path)),
      );
      expect(plan["wouldAdd"]).toBe(scenario.expectedAdd);
      expect(plan["wouldRevise"]).toBe(scenario.expectedRevise);
      expect(plan["unchanged"]).toBe(scenario.expectedUnchanged);
      expect(plan["wouldBeLate"]).toBe(scenario.expectedLate);
      const pushed = envelopeData(
        await runFixtureInProcess(stateHome, pushArguments(wiki, path), {
          ingestionClock: fixedPushClock,
        }),
      );
      assertPlanMatchesPush(
        plan,
        pushed,
        lateCountForBatch(
          stateHome,
          nextBatch.source,
          items.map((item) => String(item["id"])),
        ),
      );
    }
  });

  test("scheduled source future and past items under injected ingestion clock match between plan and push", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/ada-example.md": personNote(
          "person_ada_example",
          "Ada Example",
        ),
      },
    });
    const scheduledSources = new Set(["calendar"]);
    const ingestionSources = {
      chat: {
        channels: ["direct", "group"],
        countName: { one: "text", many: "texts" },
      },
      calendar: {
        channels: ["meeting"],
        countName: { one: "meeting", many: "meetings" },
        scheduled: true as const,
      },
      reflection: { channels: [] },
    };
    const nowClock = () => new Date("2025-10-15T10:00:00Z");

    const seedBatch = {
      version: 1,
      source: "calendar",
      window: {
        from: "2025-10-01T00:00:00Z",
        through: "2025-11-30T00:00:00Z",
      },
      records: ["person_ada_example"],
      items: [
        {
          id: "cal-tomorrow",
          kind: "interaction",
          record: "person_ada_example",
          locator: "calendar:cal-tomorrow",
          occurred: "2025-10-16T09:00:00Z",
          channel: "meeting",
        },
      ],
    };
    envelopeData(
      await runFixtureInProcess(stateHome, pushArguments(wiki, seedBatch), {
        ingestionClock: nowClock,
        ingestionSources,
      }),
    );

    const nextBatch = {
      version: 1,
      source: "calendar",
      window: {
        from: "2025-10-01T00:00:00Z",
        through: "2025-11-30T00:00:00Z",
      },
      records: ["person_ada_example"],
      items: [
        {
          id: "cal-next-month",
          kind: "interaction",
          record: "person_ada_example",
          locator: "calendar:cal-next-month",
          occurred: "2025-11-10T09:00:00Z",
          channel: "meeting",
        },
        {
          id: "cal-last-week",
          kind: "interaction",
          record: "person_ada_example",
          locator: "calendar:cal-last-week",
          occurred: "2025-10-08T09:00:00Z",
          channel: "meeting",
        },
      ],
    };
    const nextPath = writeBatchFile(nextBatch);
    const plan = envelopeData(
      await runFixtureInProcess(stateHome, planArguments(wiki, nextPath), {
        ingestionClock: nowClock,
        ingestionSources,
      }),
    );
    expect(plan["wouldAdd"]).toBe(2);
    expect(plan["wouldBeLate"]).toBe(1);

    const pushed = envelopeData(
      await runFixtureInProcess(stateHome, pushArguments(wiki, nextPath), {
        ingestionClock: nowClock,
        ingestionSources,
      }),
    );
    assertPlanMatchesPush(
      plan,
      pushed,
      lateCountForBatch(
        stateHome,
        nextBatch.source,
        nextBatch.items.map((item) => item.id),
        scheduledSources,
      ),
    );
  });
});

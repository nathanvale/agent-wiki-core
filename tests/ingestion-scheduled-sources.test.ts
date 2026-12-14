import { describe, expect, test } from "bun:test";
import { stateAddon } from "agent-cli-kernel/addons/state";
import { stateReportIdentity, wikiCoreFor } from "agent-wiki-core/commands";
import type { IngestionDeclarations } from "agent-wiki-core/ingestion";
import { assertIngestionDeclarations } from "../src/ingestion/rules.ts";
import { scheduledSourcesOf } from "../src/shared/item-store/late-item.ts";
import { envelopeData } from "./support/ingestion-plan.ts";
import {
  ingestionWiki,
  newStateHome,
  personNote,
  pushArguments,
  runFixtureInProcess,
  storedIn,
} from "./support/ingestion-wiki.ts";
import { root } from "./support/wiki.ts";

const scheduledSourceDeclarations: IngestionDeclarations["sources"] = {
  chat: {
    channels: ["direct", "group"],
    countName: { one: "text", many: "texts" },
  },
  mail: {
    channels: ["inbox"],
    countName: { one: "email", many: "emails" },
  },
  calendar: {
    channels: ["meeting"],
    countName: { one: "meeting", many: "meetings" },
    scheduled: true,
  },
  reflection: { channels: [] },
};

function makeStateHandle(root: string) {
  return stateAddon({
    root,
    report: stateReportIdentity("test-cli"),
  });
}

describe("spec S ticket 3: scheduled source declarations and ownWordsSource guard", () => {
  test("accepts scheduled: true and rejects non-true scheduled values without echoing them", () => {
    expect(() =>
      assertIngestionDeclarations({
        sources: scheduledSourceDeclarations,
        kinds: { interaction: { text: false } },
        families: ["person"],
        ownWordsSource: "reflection",
      }),
    ).not.toThrow();

    expect(() =>
      assertIngestionDeclarations({
        sources: {
          calendar: { channels: ["meeting"], scheduled: false },
        },
        kinds: { interaction: { text: false } },
        families: ["person"],
      }),
    ).toThrow(/scheduled flag must be true/);

    const badValue = "secret-untrusted-flag";
    let caught: unknown;
    try {
      assertIngestionDeclarations({
        sources: {
          calendar: { channels: ["meeting"], scheduled: badValue },
        },
        kinds: { interaction: { text: false } },
        families: ["person"],
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    const message = caught instanceof Error ? caught.message : "";
    expect(message).toMatch(/scheduled flag must be true/);
    expect(message).not.toContain(badValue);
  });

  test("wikiCoreFor throws when ownWordsSource is declared scheduled: true", () => {
    const stateHome = newStateHome();
    const sources: IngestionDeclarations["sources"] = {
      reflection: { channels: [], scheduled: true },
    };
    expect(() =>
      wikiCoreFor("test-cli", {
        repoRoot: root,
        environment: { XDG_STATE_HOME: stateHome },
        ingestion: {
          sources,
          kinds: {
            "own-words": { text: { maxCharacters: 2000 } },
          },
          families: ["person"],
          ownWordsSource: "reflection",
          state: makeStateHandle(stateHome),
        },
      }),
    ).toThrow(/ownWordsSource cannot name a scheduled source/);
  });

  test("scheduledSourcesOf ignores an inherited prototype scheduled getter", () => {
    class InheritedScheduledSource {
      readonly channels: readonly string[] = ["meeting"];
      get scheduled(): true {
        return true;
      }
    }
    const inheritedSource = new InheritedScheduledSource();
    expect(Object.hasOwn(inheritedSource, "scheduled")).toBe(false);
    expect(inheritedSource.scheduled).toBe(true);
    const ownScheduled: IngestionDeclarations["sources"][string] = {
      channels: ["meeting"],
      scheduled: true,
    };
    const sources: IngestionDeclarations["sources"] = {
      inherited: inheritedSource,
      calendar: ownScheduled,
    };
    const scheduled = scheduledSourcesOf(sources);
    expect(scheduled.has("inherited")).toBe(false);
    expect(scheduled.has("calendar")).toBe(true);
  });
});

describe("spec S ticket 3: scheduled push, read-time late-item boundaries, move, and retraction", () => {
  test("future items inside a claimed span are not late on a scheduled source, while non-scheduled and past items are late", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/ada-example.md": personNote(
          "person_ada_example",
          "Ada Example",
        ),
      },
    });
    const fixedNow = () => new Date("2026-10-10T10:00:00Z");
    const scheduledSources = new Set(["calendar"]);

    const initialCalendar = {
      version: 1,
      source: "calendar",
      window: {
        from: "2026-10-01T00:00:00Z",
        through: "2026-11-15T00:00:00Z",
      },
      records: ["person_ada_example"],
      items: [
        {
          id: "cal-tomorrow",
          kind: "interaction",
          record: "person_ada_example",
          locator: "calendar:cal-tomorrow",
          occurred: "2026-10-11T09:00:00Z",
          channel: "meeting",
        },
        {
          id: "cal-next-week",
          kind: "interaction",
          record: "person_ada_example",
          locator: "calendar:cal-next-week",
          occurred: "2026-10-17T14:00:00Z",
          channel: "meeting",
        },
      ],
    };
    envelopeData(
      await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, initialCalendar),
        {
          ingestionClock: fixedNow,
          ingestionSources: scheduledSourceDeclarations,
        },
      ),
    );

    const followUpCalendar = {
      version: 1,
      source: "calendar",
      window: {
        from: "2026-10-01T00:00:00Z",
        through: "2026-11-15T00:00:00Z",
      },
      records: ["person_ada_example"],
      items: [
        {
          id: "cal-next-month",
          kind: "interaction",
          record: "person_ada_example",
          locator: "calendar:cal-next-month",
          occurred: "2026-11-10T09:00:00Z",
          channel: "meeting",
        },
        {
          id: "cal-last-week",
          kind: "interaction",
          record: "person_ada_example",
          locator: "calendar:cal-last-week",
          occurred: "2026-10-03T09:00:00Z",
          channel: "meeting",
        },
        {
          id: "cal-at-arrival",
          kind: "interaction",
          record: "person_ada_example",
          locator: "calendar:cal-at-arrival",
          occurred: "2026-10-10T10:00:00Z",
          channel: "meeting",
        },
      ],
    };
    envelopeData(
      await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, followUpCalendar),
        {
          ingestionClock: fixedNow,
          ingestionSources: scheduledSourceDeclarations,
        },
      ),
    );

    const scheduledView = storedIn(stateHome, undefined, scheduledSources);
    const byIdScheduled = new Map(
      scheduledView.items.map((item) => [item.id, item]),
    );
    expect(byIdScheduled.get("cal-tomorrow")?.late).toBe(false);
    expect(byIdScheduled.get("cal-next-week")?.late).toBe(false);
    expect(byIdScheduled.get("cal-next-month")?.late).toBe(false);
    expect(byIdScheduled.get("cal-last-week")?.late).toBe(true);
    expect(byIdScheduled.get("cal-at-arrival")?.late).toBe(true);

    const unscheduledView = storedIn(stateHome);
    const byIdUnscheduled = new Map(
      unscheduledView.items.map((item) => [item.id, item]),
    );
    expect(byIdUnscheduled.get("cal-next-month")?.late).toBe(true);
  });

  test("revising a moved event updates occurred under the same item ID and locator, and retracting it leaves it ineligible", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/ada-example.md": personNote(
          "person_ada_example",
          "Ada Example",
        ),
      },
    });
    const fixedNow = () => new Date("2026-10-10T10:00:00Z");
    const scheduledSources = new Set(["calendar"]);

    envelopeData(
      await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, {
          version: 1,
          source: "calendar",
          window: {
            from: "2026-10-01T00:00:00Z",
            through: "2026-11-30T00:00:00Z",
          },
          records: ["person_ada_example"],
          items: [
            {
              id: "cal-movable",
              kind: "interaction",
              record: "person_ada_example",
              locator: "calendar:event/v1.bmv2g43s",
              occurred: "2026-10-11T09:00:00Z",
              channel: "meeting",
            },
          ],
        }),
        {
          ingestionClock: fixedNow,
          ingestionSources: scheduledSourceDeclarations,
        },
      ),
    );

    envelopeData(
      await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, {
          version: 1,
          source: "calendar",
          window: {
            from: "2026-10-01T00:00:00Z",
            through: "2026-11-30T00:00:00Z",
          },
          records: ["person_ada_example"],
          items: [
            {
              id: "cal-movable",
              kind: "interaction",
              record: "person_ada_example",
              locator: "calendar:event/v1.bmv2g43s",
              occurred: "2026-11-12T15:30:00Z",
              channel: "meeting",
            },
          ],
        }),
        {
          ingestionClock: fixedNow,
          ingestionSources: scheduledSourceDeclarations,
        },
      ),
    );

    const moved = storedIn(stateHome, undefined, scheduledSources).items.find(
      (item) => item.id === "cal-movable",
    );
    expect(moved?.locator).toBe("calendar:event/v1.bmv2g43s");
    expect(moved?.eventTime).toEqual({
      kind: "dated",
      occurred: "2026-11-12T15:30:00Z",
      occurredMilliseconds: Date.parse("2026-11-12T15:30:00Z"),
    });
    expect(moved?.revisionCount).toBe(2);
    expect(moved?.eligibility).toBe("eligible");
    expect(moved?.late).toBe(false);

    envelopeData(
      await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, {
          version: 1,
          source: "calendar",
          window: {
            from: "2026-10-01T00:00:00Z",
            through: "2026-11-30T00:00:00Z",
          },
          records: ["person_ada_example"],
          items: [],
          retractions: [{ id: "cal-movable", record: "person_ada_example" }],
        }),
        {
          ingestionClock: fixedNow,
          ingestionSources: scheduledSourceDeclarations,
        },
      ),
    );

    const retracted = storedIn(
      stateHome,
      undefined,
      scheduledSources,
    ).items.find((item) => item.id === "cal-movable");
    expect(retracted?.eligibility).toBe("retracted");
  });
});

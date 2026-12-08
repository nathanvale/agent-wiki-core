import { describe, expect, test } from "bun:test";
import type { IngestionDeclarations } from "agent-wiki-core/ingestion";
import { partitionWindowEntries } from "../src/relationship/chapter-plan/evidence-mix/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { envelopeData } from "./support/ingestion-plan.ts";
import {
  ingestionWiki,
  newStateHome,
  pushArguments,
  storedIn,
} from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { noClaimApprovedChapterPlain } from "./support/relationship-recorded.ts";
import {
  defaultCombinedRelationshipSettings,
  relationshipPersonNote,
} from "./support/relationship.ts";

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

const unscheduledSourceDeclarations: IngestionDeclarations["sources"] = {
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
  },
  reflection: { channels: [] },
};

describe("spec S ticket 3: chapter plan future cutoff, multi-subject events, and declaration flip", () => {
  test("chapter plan excludes future items, counts yesterday as 1 other-class episode, and counts a 3-subject event once per record", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/ada-example.md": relationshipPersonNote({
          recordId: "person_ada_example",
          relationship: noClaimApprovedChapterPlain,
        }),
        "wiki/people/grace-example.md": relationshipPersonNote({
          recordId: "person_grace_example",
          relationship: noClaimApprovedChapterPlain,
        }),
        "wiki/people/linus-example.md": relationshipPersonNote({
          recordId: "person_linus_example",
          relationship: noClaimApprovedChapterPlain,
        }),
      },
    });
    const now = () => new Date("2026-10-15T12:00:00Z");

    const runCli = (sources: IngestionDeclarations["sources"]) =>
      fixtureWiki({
        environment: { XDG_STATE_HOME: stateHome },
        ingestion: true,
        ingestionSources: sources,
        ingestionClock: now,
        relationship: {
          ...defaultCombinedRelationshipSettings,
          chapterLength: "monthly",
          clock: now,
        },
      });

    const pushRun = await runCli(scheduledSourceDeclarations).inProcess(
      pushArguments(wiki, {
        version: 1,
        source: "calendar",
        window: {
          from: "2026-10-01T00:00:00Z",
          through: "2026-11-15T00:00:00Z",
        },
        records: [
          "person_ada_example",
          "person_grace_example",
          "person_linus_example",
        ],
        items: [
          {
            id: "cal-yesterday-ada",
            kind: "interaction",
            record: "person_ada_example",
            locator: "calendar:event/v1.byesterday",
            occurred: "2026-10-14T15:00:00Z",
            channel: "meeting",
          },
          {
            id: "cal-yesterday-grace",
            kind: "interaction",
            record: "person_grace_example",
            locator: "calendar:event/v1.byesterday",
            occurred: "2026-10-14T15:00:00Z",
            channel: "meeting",
          },
          {
            id: "cal-yesterday-linus",
            kind: "interaction",
            record: "person_linus_example",
            locator: "calendar:event/v1.byesterday",
            occurred: "2026-10-14T15:00:00Z",
            channel: "meeting",
          },
          {
            id: "cal-future-ada",
            kind: "interaction",
            record: "person_ada_example",
            locator: "calendar:event/v1.bfuture",
            occurred: "2026-10-20T15:00:00Z",
            channel: "meeting",
          },
        ],
      }),
    );
    envelopeData(pushRun);

    for (const recordId of [
      "person_ada_example",
      "person_grace_example",
      "person_linus_example",
    ]) {
      const planData = envelopeData(
        await runCli(scheduledSourceDeclarations).inProcess([
          "chapter",
          "plan",
          "--wiki",
          wiki,
          "--record",
          recordId,
        ]),
      );
      const episodes = readObject(
        planData["contactEpisodes"],
        "contactEpisodes",
        (record) => record,
      );
      expect(episodes["written"]).toBe(0);
      expect(episodes["other"]).toBe(1);
      expect(planData["items"]).toHaveLength(1);
    }
  });

  test("negative control: partitionWindowEntries cutoff excludes future items and advancing cutoff includes them", () => {
    const futureItem = {
      arrival: 1,
      source: "calendar",
      id: "cal-future",
      fingerprint: "fp-future",
      kind: "interaction",
      record: "person_ada_example",
      locator: "calendar:event/v1.bfuture",
      occurred: "2026-10-20T15:00:00Z",
      occurredMilliseconds: Date.parse("2026-10-20T15:00:00Z"),
      channel: "meeting",
      text: null,
      refersTo: null,
      late: false,
    };
    const baseInput = {
      recordId: "person_ada_example",
      window: { firstLocalDate: "2026-10-01", lastLocalDate: "2026-10-31" },
      timeZone: "UTC",
      reflectionSource: "reflection",
      approvedChapters: [],
      chapterLength: "monthly" as const,
      items: [futureItem],
    };

    const beforeCutoff = partitionWindowEntries({
      ...baseInput,
      cutoffMilliseconds: Date.parse("2026-10-15T12:00:00Z"),
    });
    expect(beforeCutoff.selected).toHaveLength(0);

    const afterCutoff = partitionWindowEntries({
      ...baseInput,
      cutoffMilliseconds: Date.parse("2026-10-25T12:00:00Z"),
    });
    expect(afterCutoff.selected).toHaveLength(1);
  });

  test("turning scheduled: true ON for an existing source updates read-time late and deterministically changes chapter evidenceBasis", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/ada-example.md": relationshipPersonNote({
          recordId: "person_ada_example",
          relationship: noClaimApprovedChapterPlain,
        }),
      },
    });
    const pushClock = () => new Date("2026-10-10T10:00:00Z");
    const chapterClock = () => new Date("2026-10-25T12:00:00Z");

    const cliFor = (sources: IngestionDeclarations["sources"]) =>
      fixtureWiki({
        environment: { XDG_STATE_HOME: stateHome },
        ingestion: true,
        ingestionSources: sources,
        ingestionClock: pushClock,
        relationship: {
          ...defaultCombinedRelationshipSettings,
          chapterLength: "monthly",
          clock: chapterClock,
        },
      });

    envelopeData(
      await cliFor(unscheduledSourceDeclarations).inProcess(
        pushArguments(wiki, {
          version: 1,
          source: "calendar",
          window: {
            from: "2026-10-01T00:00:00Z",
            through: "2026-10-31T00:00:00Z",
          },
          records: ["person_ada_example"],
          items: [],
        }),
      ),
    );
    envelopeData(
      await cliFor(unscheduledSourceDeclarations).inProcess(
        pushArguments(wiki, {
          version: 1,
          source: "calendar",
          window: {
            from: "2026-10-01T00:00:00Z",
            through: "2026-10-31T00:00:00Z",
          },
          records: ["person_ada_example"],
          items: [
            {
              id: "cal-future-at-arrival",
              kind: "interaction",
              record: "person_ada_example",
              locator: "calendar:event/v1.bflip",
              occurred: "2026-10-18T10:00:00Z",
              channel: "meeting",
            },
          ],
        }),
      ),
    );

    expect(
      storedIn(stateHome).items.find(
        (item) => item.id === "cal-future-at-arrival",
      )?.late,
    ).toBe(true);
    expect(
      storedIn(stateHome, undefined, new Set(["calendar"])).items.find(
        (item) => item.id === "cal-future-at-arrival",
      )?.late,
    ).toBe(false);

    const planUnscheduled = envelopeData(
      await cliFor(unscheduledSourceDeclarations).inProcess([
        "chapter",
        "plan",
        "--wiki",
        wiki,
        "--record",
        "person_ada_example",
      ]),
    );
    const planScheduled = envelopeData(
      await cliFor(scheduledSourceDeclarations).inProcess([
        "chapter",
        "plan",
        "--wiki",
        wiki,
        "--record",
        "person_ada_example",
      ]),
    );
    const planScheduledAgain = envelopeData(
      await cliFor(scheduledSourceDeclarations).inProcess([
        "chapter",
        "plan",
        "--wiki",
        wiki,
        "--record",
        "person_ada_example",
      ]),
    );

    expect(planUnscheduled["evidenceBasis"]).not.toBe(
      planScheduled["evidenceBasis"],
    );
    expect(planScheduled["evidenceBasis"]).toBe(
      planScheduledAgain["evidenceBasis"],
    );
  });
});

import { describe, expect, test } from "bun:test";
import { readStoredItems } from "agent-wiki-core/ingestion";
import {
  ingestionWiki,
  newStateHome,
  personNote,
} from "./support/ingestion-wiki.ts";
import {
  pushReadItemsBatch,
  readItemsBaseOptions,
  testOriginKey,
  testPartyKey,
} from "./support/read-items.ts";

describe("S4: readStoredItems revision history and coverage claims", () => {
  test("returns oldest-to-newest revision history across consecutive due moves, completions, subject moves, and kind changes", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/ada.md": personNote("person_ada_example", "Ada"),
        "wiki/people/ben.md": personNote("person_ben_example", "Ben"),
      },
    });
    const itemOrigin = testOriginKey("https://example.org/items/42");

    await pushReadItemsBatch(stateHome, wiki, {
      version: 1,
      source: "tasks",
      window: {
        from: "2026-11-01T00:00:00Z",
        through: "2026-11-08T00:00:00Z",
      },
      records: ["person_ada_example"],
      items: [
        {
          id: "tracked-1",
          kind: "followup",
          record: "person_ada_example",
          locator: "tasks:tracked-1",
          createdAt: "2026-11-01T08:00:00Z",
          due: { kind: "day", day: "2026-11-05" },
          completion: { kind: "open" },
          originKey: itemOrigin,
        },
      ],
    });

    await pushReadItemsBatch(stateHome, wiki, {
      version: 1,
      source: "tasks",
      window: {
        from: "2026-11-01T00:00:00Z",
        through: "2026-11-08T00:00:00Z",
      },
      records: ["person_ben_example"],
      items: [
        {
          id: "tracked-1",
          kind: "note",
          record: "person_ben_example",
          locator: "tasks:tracked-1",
          createdAt: "2026-11-01T08:00:00Z",
          due: { kind: "instant", at: "2026-12-01T09:30:00Z" },
          completion: { kind: "completed" },
          originKey: itemOrigin,
        },
      ],
    });

    await pushReadItemsBatch(stateHome, wiki, {
      version: 1,
      source: "tasks",
      window: {
        from: "2026-11-01T00:00:00Z",
        through: "2026-11-08T00:00:00Z",
      },
      records: ["person_ben_example"],
      items: [
        {
          id: "tracked-1",
          kind: "note",
          record: "person_ben_example",
          locator: "tasks:tracked-1",
          createdAt: "2026-11-01T08:00:00Z",
          due: { kind: "instant", at: "2026-12-01T09:30:00Z" },
          completion: { kind: "completed", at: "2026-11-06T15:00:00Z" },
          originKey: itemOrigin,
        },
      ],
    });

    const base = readItemsBaseOptions(stateHome, wiki);
    const oldSubjectRead = readStoredItems({
      ...base,
      subject: { kind: "record", record: "person_ada_example" },
    });
    expect(oldSubjectRead.kind).toBe("items");
    if (oldSubjectRead.kind !== "items") return;
    expect(oldSubjectRead.items).toEqual([]);

    const currentRead = readStoredItems({
      ...base,
      subject: { kind: "record", record: "person_ben_example" },
      kinds: ["note"],
    });
    expect(currentRead.kind).toBe("items");
    if (currentRead.kind !== "items") return;
    expect(currentRead.items.length).toBe(1);
    const item = currentRead.items[0];
    expect(item?.due).toEqual({
      kind: "instant",
      at: "2026-12-01T09:30:00Z",
    });
    expect(item?.completion).toEqual({
      kind: "completed",
      at: "2026-11-06T15:00:00Z",
    });
    expect(item?.originKey).toBe(itemOrigin);
    expect(item?.revisions.map((rev) => rev.arrival)).toEqual([1, 2, 3]);
    expect(
      item?.revisions.map((rev) => ({
        kind: rev.kind,
        subject: rev.subject,
        due: rev.due,
        completion: rev.completion,
        eventTime: rev.eventTime,
      })),
    ).toEqual([
      {
        kind: "followup",
        subject: { kind: "record", record: "person_ada_example" },
        due: { kind: "day", day: "2026-11-05" },
        completion: { kind: "open" },
        eventTime: { kind: "undated" },
      },
      {
        kind: "note",
        subject: { kind: "record", record: "person_ben_example" },
        due: { kind: "instant", at: "2026-12-01T09:30:00Z" },
        completion: { kind: "completed", at: null },
        eventTime: { kind: "undated" },
      },
      {
        kind: "note",
        subject: { kind: "record", record: "person_ben_example" },
        due: { kind: "instant", at: "2026-12-01T09:30:00Z" },
        completion: { kind: "completed", at: "2026-11-06T15:00:00Z" },
        eventTime: { kind: "undated" },
      },
    ]);
  });

  test("returns zero-item coverage claims and filters coverage by sources, subject, and half-open overlap in deterministic order", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/ada.md": personNote("person_ada_example", "Ada"),
        "wiki/people/ben.md": personNote("person_ben_example", "Ben"),
      },
    });
    const partyAda = testPartyKey("coverage-ada@example.test");

    await pushReadItemsBatch(stateHome, wiki, {
      version: 1,
      source: "tasks",
      window: {
        from: "2026-11-01T00:00:00Z",
        through: "2026-11-03T00:00:00Z",
      },
      records: ["person_ben_example", "person_ada_example"],
      items: [],
    });

    await pushReadItemsBatch(stateHome, wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-11-03T00:00:00Z",
        through: "2026-11-06T00:00:00Z",
      },
      records: ["person_ada_example"],
      parties: [partyAda],
      items: [],
    });

    await pushReadItemsBatch(stateHome, wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-11-06T00:00:00Z",
        through: "2026-11-09T00:00:00Z",
      },
      records: ["person_ada_example"],
      items: [],
    });

    const base = readItemsBaseOptions(stateHome, wiki);
    const allCoverage = readStoredItems(base);
    expect(allCoverage.kind).toBe("items");
    if (allCoverage.kind !== "items") return;
    expect(allCoverage.items).toEqual([]);
    expect(allCoverage.coverage).toEqual([
      {
        source: "chat",
        subject: { kind: "party", party: partyAda },
        from: "2026-11-03T00:00:00Z",
        through: "2026-11-06T00:00:00Z",
      },
      {
        source: "chat",
        subject: { kind: "record", record: "person_ada_example" },
        from: "2026-11-03T00:00:00Z",
        through: "2026-11-06T00:00:00Z",
      },
      {
        source: "chat",
        subject: { kind: "record", record: "person_ada_example" },
        from: "2026-11-06T00:00:00Z",
        through: "2026-11-09T00:00:00Z",
      },
      {
        source: "tasks",
        subject: { kind: "record", record: "person_ada_example" },
        from: "2026-11-01T00:00:00Z",
        through: "2026-11-03T00:00:00Z",
      },
      {
        source: "tasks",
        subject: { kind: "record", record: "person_ben_example" },
        from: "2026-11-01T00:00:00Z",
        through: "2026-11-03T00:00:00Z",
      },
    ]);

    const overlapFiltered = readStoredItems({
      ...base,
      coverage: {
        from: "2026-11-03T00:00:00Z",
        through: "2026-11-06T00:00:00Z",
      },
    });
    expect(overlapFiltered.kind).toBe("items");
    if (overlapFiltered.kind !== "items") return;
    expect(overlapFiltered.coverage).toEqual([
      {
        source: "chat",
        subject: { kind: "party", party: partyAda },
        from: "2026-11-03T00:00:00Z",
        through: "2026-11-06T00:00:00Z",
      },
      {
        source: "chat",
        subject: { kind: "record", record: "person_ada_example" },
        from: "2026-11-03T00:00:00Z",
        through: "2026-11-06T00:00:00Z",
      },
    ]);

    const partyFiltered = readStoredItems({
      ...base,
      sources: ["chat"],
      subject: { kind: "party", party: partyAda },
    });
    expect(partyFiltered.kind).toBe("items");
    if (partyFiltered.kind !== "items") return;
    expect(partyFiltered.coverage).toEqual([
      {
        source: "chat",
        subject: { kind: "party", party: partyAda },
        from: "2026-11-03T00:00:00Z",
        through: "2026-11-06T00:00:00Z",
      },
    ]);
  });
});

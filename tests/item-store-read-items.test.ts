import { describe, expect, test } from "bun:test";
import { readStoredItems } from "agent-wiki-core/ingestion";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  personNote,
} from "./support/ingestion-wiki.ts";
import {
  pushReadItemsBatch,
  readItemsBaseOptions,
  testPartyKey,
} from "./support/read-items.ts";

describe("S4: readStoredItems filters, occurred boundaries, and ordering", () => {
  test("filters by sources, kinds, subject (record and party), eligibility, and orders deterministically by first arrival ascending", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/ada.md": personNote("person_ada_example", "Ada"),
        "wiki/people/ben.md": personNote("person_ben_example", "Ben"),
      },
    });
    const partyAda = testPartyKey("ada@example.test");

    await pushReadItemsBatch(stateHome, wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-11-01T00:00:00Z",
        through: "2026-11-08T00:00:00Z",
      },
      records: ["person_ada_example", "person_ben_example"],
      parties: [partyAda],
      items: [
        {
          id: "chat-ada-1",
          kind: "interaction",
          record: "person_ada_example",
          locator: "chat:chat-ada-1",
          occurred: "2026-11-02T10:00:00Z",
          channel: "direct",
        },
        {
          id: "chat-party-1",
          kind: "interaction",
          party: partyAda,
          locator: "chat:chat-party-1",
          occurred: "2026-11-03T10:00:00Z",
          channel: "direct",
        },
        {
          id: "chat-retracted-1",
          kind: "interaction",
          record: "person_ben_example",
          locator: "chat:chat-retracted-1",
          occurred: "2026-11-04T10:00:00Z",
          channel: "direct",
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
      records: ["person_ada_example"],
      items: [
        {
          id: "task-1",
          kind: "followup",
          record: "person_ada_example",
          locator: "tasks:task-1",
        },
      ],
    });

    await pushReadItemsBatch(stateHome, wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-11-01T00:00:00Z",
        through: "2026-11-08T00:00:00Z",
      },
      records: ["person_ada_example", "person_ben_example"],
      items: [
        {
          id: "chat-ada-1",
          kind: "interaction",
          record: "person_ada_example",
          locator: "chat:chat-ada-1",
          occurred: "2026-11-02T11:00:00Z",
          channel: "direct",
        },
      ],
      retractions: [{ id: "chat-retracted-1", record: "person_ben_example" }],
    });

    const base = readItemsBaseOptions(stateHome, wiki);
    const defaultEligible = readStoredItems(base);
    expect(defaultEligible.kind).toBe("items");
    if (defaultEligible.kind !== "items") return;
    expect(defaultEligible.storeId).toBe(firstStoreId);
    expect(Number(defaultEligible.storeEpoch)).toBe(0);
    expect(defaultEligible.readThrough).toBe(6);
    expect(defaultEligible.items.map((item) => item.id)).toEqual([
      "chat-ada-1",
      "chat-party-1",
      "task-1",
    ]);

    const allEligibility = readStoredItems({ ...base, eligibility: "all" });
    expect(allEligibility.kind).toBe("items");
    if (allEligibility.kind !== "items") return;
    expect(
      allEligibility.items.map((item) => [item.id, item.eligibility]),
    ).toEqual([
      ["chat-ada-1", "eligible"],
      ["chat-party-1", "eligible"],
      ["chat-retracted-1", "retracted"],
      ["task-1", "eligible"],
    ]);

    const bySource = readStoredItems({ ...base, sources: ["tasks", "tasks"] });
    expect(bySource.kind).toBe("items");
    if (bySource.kind !== "items") return;
    expect(bySource.items.map((item) => item.id)).toEqual(["task-1"]);

    const byKind = readStoredItems({ ...base, kinds: ["followup"] });
    expect(byKind.kind).toBe("items");
    if (byKind.kind !== "items") return;
    expect(byKind.items.map((item) => item.id)).toEqual(["task-1"]);

    const byRecord = readStoredItems({
      ...base,
      subject: { kind: "record", record: "person_ada_example" },
    });
    expect(byRecord.kind).toBe("items");
    if (byRecord.kind !== "items") return;
    expect(byRecord.items.map((item) => item.id)).toEqual([
      "chat-ada-1",
      "task-1",
    ]);

    const byParty = readStoredItems({
      ...base,
      subject: { kind: "party", party: partyAda },
    });
    expect(byParty.kind).toBe("items");
    if (byParty.kind !== "items") return;
    expect(byParty.items.map((item) => item.id)).toEqual(["chat-party-1"]);
  });

  test("applies half-open occurred [from, through) boundaries, undated exclude/include modes, and returns both dated and undated when occurred is omitted", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();

    await pushReadItemsBatch(stateHome, wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-11-01T00:00:00Z",
        through: "2026-11-10T00:00:00Z",
      },
      records: ["person_ada_example"],
      items: [
        {
          id: "before-from",
          kind: "interaction",
          record: "person_ada_example",
          locator: "chat:before-from",
          occurred: "2026-11-02T23:59:59.999Z",
        },
        {
          id: "at-from",
          kind: "interaction",
          record: "person_ada_example",
          locator: "chat:at-from",
          occurred: "2026-11-03T00:00:00Z",
        },
        {
          id: "inside-offset",
          kind: "interaction",
          record: "person_ada_example",
          locator: "chat:inside-offset",
          occurred: "2026-11-05T02:00:00+02:00",
        },
        {
          id: "at-through",
          kind: "interaction",
          record: "person_ada_example",
          locator: "chat:at-through",
          occurred: "2026-11-06T00:00:00Z",
        },
      ],
    });

    await pushReadItemsBatch(stateHome, wiki, {
      version: 1,
      source: "tasks",
      window: {
        from: "2026-11-01T00:00:00Z",
        through: "2026-11-10T00:00:00Z",
      },
      records: ["person_ada_example"],
      items: [
        {
          id: "undated-item",
          kind: "followup",
          record: "person_ada_example",
          locator: "tasks:undated-item",
        },
      ],
    });

    const base = readItemsBaseOptions(stateHome, wiki);
    const omittedOccurred = readStoredItems(base);
    expect(omittedOccurred.kind).toBe("items");
    if (omittedOccurred.kind !== "items") return;
    expect(omittedOccurred.items.map((item) => item.id)).toEqual([
      "before-from",
      "at-from",
      "inside-offset",
      "at-through",
      "undated-item",
    ]);

    const halfOpenDefaultUndated = readStoredItems({
      ...base,
      occurred: {
        from: "2026-11-03T00:00:00Z",
        through: "2026-11-06T00:00:00Z",
      },
    });
    expect(halfOpenDefaultUndated.kind).toBe("items");
    if (halfOpenDefaultUndated.kind !== "items") return;
    expect(halfOpenDefaultUndated.items.map((item) => item.id)).toEqual([
      "at-from",
      "inside-offset",
    ]);

    const halfOpenExcludeUndated = readStoredItems({
      ...base,
      occurred: {
        from: "2026-11-03T00:00:00Z",
        through: "2026-11-06T00:00:00Z",
        undated: "exclude",
      },
    });
    expect(halfOpenExcludeUndated.kind).toBe("items");
    if (halfOpenExcludeUndated.kind !== "items") return;
    expect(halfOpenExcludeUndated.items.map((item) => item.id)).toEqual([
      "at-from",
      "inside-offset",
    ]);

    const halfOpenIncludeUndated = readStoredItems({
      ...base,
      occurred: {
        from: "2026-11-03T00:00:00Z",
        through: "2026-11-06T00:00:00Z",
        undated: "include",
      },
    });
    expect(halfOpenIncludeUndated.kind).toBe("items");
    if (halfOpenIncludeUndated.kind !== "items") return;
    expect(halfOpenIncludeUndated.items.map((item) => item.id)).toEqual([
      "at-from",
      "inside-offset",
      "undated-item",
    ]);

    const fromOnly = readStoredItems({
      ...base,
      occurred: { from: "2026-11-06T00:00:00Z" },
    });
    expect(fromOnly.kind).toBe("items");
    if (fromOnly.kind !== "items") return;
    expect(fromOnly.items.map((item) => item.id)).toEqual(["at-through"]);

    const throughOnly = readStoredItems({
      ...base,
      occurred: { through: "2026-11-03T00:00:00Z" },
    });
    expect(throughOnly.kind).toBe("items");
    if (throughOnly.kind !== "items") return;
    expect(throughOnly.items.map((item) => item.id)).toEqual(["before-from"]);
  });
});

import { describe, expect, test } from "bun:test";
import type { FamilyTable } from "agent-wiki-core/family";
import { peopleListMissingRecordFindings } from "../src/family/orphan-check.ts";
import { parsePartyKey } from "../src/ingestion/party-key/rules.ts";
import type { PartyKey } from "../src/ingestion/party-key/rules.ts";
import type { RecordListEntry } from "../src/note-surface/rules.ts";
import type { PeopleListRow } from "../src/shared/item-store/people-list.ts";
import type { StoredPartyKeyItem } from "../src/shared/item-store/read.ts";
import { expectNoLeak } from "./support/output-checks.ts";

const sampleTable: FamilyTable = {
  baseTag: "example-wiki",
  discoveryTags: ["general"],
  tagLimit: 2,
  summaryMaxLength: 200,
  unfiledFolder: "wiki/inbox/",
  familyFreeFolders: ["wiki/notes/"],
  reservedFamilies: { "wiki/areas/": "area" },
  renames: [],
  familyHeader: "required",
  undeclaredFolders: "finding",
  summaryRequired: true,
  createdRequired: true,
  uniqueNoteNames: true,
  noteNames: "any",
  families: [
    {
      family: "person",
      folder: "wiki/people/",
      familyFields: [],
      headings: [{ name: "Overview", optional: false }],
    },
    {
      family: "research",
      folder: "wiki/research/",
      familyFields: [],
      headings: [{ name: "Overview", optional: false }],
    },
    {
      family: "project",
      folder: "wiki/projects/",
      familyFields: [],
      headings: [{ name: "Overview", optional: false }],
    },
  ],
};

function makePartyKey(index: number): PartyKey {
  const hex = index.toString(16).padStart(64, "0");
  const parsed = parsePartyKey(`pk1_${hex}`);
  if (parsed === null) {
    throw new Error(`Invalid test party key index ${String(index)}`);
  }
  return parsed;
}

function listedRecord(recordId: string, family: string): RecordListEntry {
  return {
    kind: "record",
    recordId,
    family,
    location: { label: `wiki/${family}/${recordId}.md`, href: null },
  };
}

function ambiguousRecord(recordId: string): RecordListEntry {
  return {
    kind: "refused",
    recordId,
    fault: {
      kind: "ambiguous-record",
      repair: `Remove the duplicate record_id "${recordId}" so only one filed note carries it.`,
    },
  };
}

function partyItem(
  id: string,
  party: PartyKey,
  occurredMilliseconds: number,
): StoredPartyKeyItem {
  return {
    source: "chat",
    id,
    subject: { kind: "party", party },
    occurredMilliseconds,
  };
}

const missingClassSeed = 274_001;

function nextInteger(state: { value: number }): number {
  state.value = (Math.imul(state.value, 1_664_525) + 1_013_904_223) >>> 0;
  return state.value;
}

function independentMissingOracle(
  records: readonly RecordListEntry[],
  table: FamilyTable,
  enabledFamilies: readonly string[],
  items: readonly StoredPartyKeyItem[],
  rows: readonly PeopleListRow[],
): readonly { readonly record: string; readonly itemCount: number }[] {
  const declared = new Set(table.families.map((entry) => entry.family));
  const enabled = new Set(
    enabledFamilies.filter((family) => declared.has(family)),
  );
  const covered = new Set<string>();
  for (const entry of records) {
    if (entry.kind === "record") {
      if (enabled.has(entry.family)) covered.add(entry.recordId);
    } else if (entry.recordId !== null) {
      covered.add(entry.recordId);
    }
  }
  const counts = new Map<string, number>();
  for (const item of items) {
    const matched = rows.find(
      (row) =>
        row.party === item.subject.party &&
        (row.fromMilliseconds === null ||
          item.occurredMilliseconds >= row.fromMilliseconds) &&
        (row.throughMilliseconds === null ||
          item.occurredMilliseconds < row.throughMilliseconds),
    );
    if (matched === undefined || covered.has(matched.record)) continue;
    counts.set(matched.record, (counts.get(matched.record) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([record, itemCount]) => ({ record, itemCount }))
    .toSorted((left, right) =>
      left.record < right.record ? -1 : left.record > right.record ? 1 : 0,
    );
}

const candidateFamilies = ["person", "research", "project", "unknown"] as const;

function generateMissingWorld(
  rng: { value: number },
  round: number,
): {
  readonly enabledFamilies: readonly string[];
  readonly records: readonly RecordListEntry[];
  readonly rows: readonly PeopleListRow[];
  readonly items: readonly StoredPartyKeyItem[];
  readonly parties: readonly PartyKey[];
} {
  const enabledFamilies = candidateFamilies.filter(
    () => nextInteger(rng) % 2 === 0,
  );
  const recordCount = 2 + (nextInteger(rng) % 6);
  const recordIds: string[] = [];
  const records: RecordListEntry[] = [];
  for (let index = 0; index < recordCount; index += 1) {
    const recordId = `rec_${String(round)}_${String(recordCount - index)}`;
    recordIds.push(recordId);
    const state = nextInteger(rng) % 4;
    if (state === 0) {
      const family =
        candidateFamilies[nextInteger(rng) % candidateFamilies.length] ??
        "person";
      records.push(listedRecord(recordId, family));
    } else if (state === 1) {
      records.push(ambiguousRecord(recordId));
    }
  }

  const partyCount = 1 + (nextInteger(rng) % 5);
  const parties: PartyKey[] = [];
  const rows: PeopleListRow[] = [];
  const baseTime = 1_760_000_000_000;
  for (let pIndex = 0; pIndex < partyCount; pIndex += 1) {
    const party = makePartyKey(round * 100 + pIndex + 1);
    parties.push(party);
    const rowMode = nextInteger(rng) % 4;
    const firstRecord =
      recordIds[nextInteger(rng) % recordIds.length] ?? "rec_fallback";
    const secondRecord =
      recordIds[nextInteger(rng) % recordIds.length] ?? firstRecord;
    if (rowMode === 0) {
      rows.push({
        party,
        record: firstRecord,
        from: null,
        through: null,
        fromMilliseconds: null,
        throughMilliseconds: null,
      });
    } else if (rowMode === 1) {
      rows.push({
        party,
        record: firstRecord,
        from: "2025-10-10T00:00:00Z",
        through: "2025-10-20T00:00:00Z",
        fromMilliseconds: baseTime + 10_000,
        throughMilliseconds: baseTime + 20_000,
      });
    } else if (rowMode === 2) {
      rows.push(
        {
          party,
          record: firstRecord,
          from: null,
          through: "2025-10-15T00:00:00Z",
          fromMilliseconds: null,
          throughMilliseconds: baseTime + 15_000,
        },
        {
          party,
          record: secondRecord,
          from: "2025-10-15T00:00:00Z",
          through: null,
          fromMilliseconds: baseTime + 15_000,
          throughMilliseconds: null,
        },
      );
    }
  }

  const itemCount = nextInteger(rng) % 14;
  const items: StoredPartyKeyItem[] = [];
  for (let iIndex = 0; iIndex < itemCount; iIndex += 1) {
    const party = parties[nextInteger(rng) % parties.length] ?? makePartyKey(1);
    const timeOffset = (nextInteger(rng) % 6) * 5_000;
    items.push(partyItem(`m-${String(iIndex)}`, party, baseTime + timeOffset));
  }

  return { enabledFamilies, records, rows, items, parties };
}

describe("spec H check 7: pure peopleListMissingRecordFindings rules", () => {
  test("reports only missing or non-enabled records with resolving party-keyed items and never prints party keys", () => {
    const partyAlpha = makePartyKey(10);
    const partyBeta = makePartyKey(11);
    const partyGamma = makePartyKey(12);
    const partyDelta = makePartyKey(13);
    const partyZero = makePartyKey(14);
    const partyUnlinked = makePartyKey(15);

    const records: readonly RecordListEntry[] = [
      listedRecord("person_present", "person"),
      listedRecord("project_disabled", "project"),
      listedRecord("ghost_undeclared", "ghost"),
      ambiguousRecord("person_shared"),
    ];
    const rows: readonly PeopleListRow[] = [
      {
        party: partyAlpha,
        record: "person_deleted",
        from: null,
        through: null,
        fromMilliseconds: null,
        throughMilliseconds: null,
      },
      {
        party: partyBeta,
        record: "person_deleted",
        from: "2025-11-01T00:00:00Z",
        through: "2025-12-01T00:00:00Z",
        fromMilliseconds: 1_000,
        throughMilliseconds: 2_000,
      },
      {
        party: partyGamma,
        record: "project_disabled",
        from: null,
        through: null,
        fromMilliseconds: null,
        throughMilliseconds: null,
      },
      {
        party: partyDelta,
        record: "person_present",
        from: null,
        through: null,
        fromMilliseconds: null,
        throughMilliseconds: null,
      },
      {
        party: partyZero,
        record: "person_zero_items",
        from: null,
        through: null,
        fromMilliseconds: null,
        throughMilliseconds: null,
      },
      {
        party: partyUnlinked,
        record: "person_shared",
        from: null,
        through: null,
        fromMilliseconds: null,
        throughMilliseconds: null,
      },
    ];
    const items: readonly StoredPartyKeyItem[] = [
      partyItem("a1", partyAlpha, 500),
      partyItem("b-before", partyBeta, 999),
      partyItem("b-at-from", partyBeta, 1_000),
      partyItem("b-at-through", partyBeta, 2_000),
      partyItem("g1", partyGamma, 1_500),
      partyItem("d1", partyDelta, 1_500),
      partyItem("s1", partyUnlinked, 1_500),
      partyItem("u1", makePartyKey(99), 1_500),
    ];

    const findings = peopleListMissingRecordFindings(
      records,
      sampleTable,
      ["person", "research"],
      items,
      rows,
    );

    expect(findings).toEqual([
      {
        path: "wiki/",
        check: "item-store",
        kind: "people-list-record-missing",
        detail:
          'People list row points to record "person_deleted", which has 2 party-keyed items and no filed note of an enabled family. Repair: file a note with that record ID or update people-list.json.',
      },
      {
        path: "wiki/",
        check: "item-store",
        kind: "people-list-record-missing",
        detail:
          'People list row points to record "project_disabled", which has 1 party-keyed item and no filed note of an enabled family. Repair: file a note with that record ID or update people-list.json.',
      },
    ]);
    expectNoLeak(JSON.stringify(findings), [
      partyAlpha,
      partyBeta,
      partyGamma,
      partyDelta,
      partyZero,
      partyUnlinked,
    ]);
  });

  test(`generated multi-world class (seed ${String(missingClassSeed)}): matches independent oracle across 40 worlds of records, families, dated rows and party-keyed items`, () => {
    const rng = { value: missingClassSeed };
    for (let round = 0; round < 40; round += 1) {
      const world = generateMissingWorld(rng, round);
      const actual = peopleListMissingRecordFindings(
        world.records,
        sampleTable,
        world.enabledFamilies,
        world.items,
        world.rows,
      );
      const expected = independentMissingOracle(
        world.records,
        sampleTable,
        world.enabledFamilies,
        world.items,
        world.rows,
      );
      expect(actual.length, `round ${String(round)}`).toBe(expected.length);
      for (let index = 0; index < expected.length; index += 1) {
        const finding = actual[index];
        const expectedEntry = expected[index];
        expect(finding, `round ${String(round)}`).toBeDefined();
        expect(expectedEntry, `round ${String(round)}`).toBeDefined();
        if (finding === undefined || expectedEntry === undefined) continue;
        expect(finding.path).toBe("wiki/");
        expect(finding.check).toBe("item-store");
        expect(finding.kind).toBe("people-list-record-missing");
        expect(finding.detail).toContain(`"${expectedEntry.record}"`);
        expect(finding.detail).toContain(String(expectedEntry.itemCount));
        expect(finding.detail).toContain(
          "Repair: file a note with that record ID or update people-list.json.",
        );
      }
      if (world.parties.length > 0) {
        expectNoLeak(JSON.stringify(actual), world.parties, {
          context: `round ${String(round)}`,
        });
      }
    }
  });
});

import { describe, expect, test } from "bun:test";
import type { Check, FamilyTable } from "agent-wiki-core/family";
import { orphanedItemFindings } from "../src/family/orphan-check.ts";
import type { RecordListEntry } from "../src/note-surface/rules.ts";
import type { StoredRecordMark } from "../src/shared/item-store/read.ts";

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

const orphanClassSeed = 165_001;

function nextInteger(state: { value: number }): number {
  state.value = (Math.imul(state.value, 1_664_525) + 1_013_904_223) >>> 0;
  return state.value;
}

function independentOrphanOracle(
  records: readonly RecordListEntry[],
  table: FamilyTable,
  enabledFamilies: readonly string[],
  marks: readonly StoredRecordMark[],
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
  return marks
    .filter(
      (entry) =>
        entry.mark === "filed" &&
        entry.itemCount > 0 &&
        !covered.has(entry.record),
    )
    .toSorted((left, right) =>
      left.record < right.record ? -1 : left.record > right.record ? 1 : 0,
    )
    .map((entry) => ({ record: entry.record, itemCount: entry.itemCount }));
}

describe("spec F check 6: pure orphanedItemFindings rules", () => {
  test("reports only filed marks with items resolving to no enabled filed note", () => {
    const records: readonly RecordListEntry[] = [
      listedRecord("person_present", "person"),
      listedRecord("project_disabled_family", "project"),
      listedRecord("ghost_undeclared_family", "ghost"),
      ambiguousRecord("person_shared"),
    ];
    const marks: readonly StoredRecordMark[] = [
      { record: "person_zeta_deleted", mark: "filed", itemCount: 3 },
      { record: "person_alpha_deleted", mark: "filed", itemCount: 1 },
      { record: "person_present", mark: "filed", itemCount: 4 },
      { record: "person_waiting", mark: "unfiled", itemCount: 5 },
      { record: "person_coverage_only", mark: "filed", itemCount: 0 },
      { record: "project_disabled_family", mark: "filed", itemCount: 2 },
      { record: "ghost_undeclared_family", mark: "filed", itemCount: 1 },
      { record: "person_shared", mark: "filed", itemCount: 2 },
    ];

    const findings = orphanedItemFindings(
      records,
      sampleTable,
      ["person", "research"],
      marks,
    );

    expect(findings.map((finding) => finding.check)).toEqual([
      "item-store",
      "item-store",
      "item-store",
      "item-store",
    ]);
    expect(findings.map((finding) => finding.kind)).toEqual([
      "orphaned-items",
      "orphaned-items",
      "orphaned-items",
      "orphaned-items",
    ]);
    expect(findings.map((finding) => finding.path)).toEqual([
      "wiki/",
      "wiki/",
      "wiki/",
      "wiki/",
    ]);
    expect(findings.map((finding) => finding.detail)).toEqual([
      'Record "ghost_undeclared_family" has 1 orphaned item and no filed note of an enabled family. Repair: file a note with that record ID again, or erase the record\'s items with ingestion-batch push --wiki <root> --erase.',
      'Record "person_alpha_deleted" has 1 orphaned item and no filed note of an enabled family. Repair: file a note with that record ID again, or erase the record\'s items with ingestion-batch push --wiki <root> --erase.',
      'Record "person_zeta_deleted" has 3 orphaned items and no filed note of an enabled family. Repair: file a note with that record ID again, or erase the record\'s items with ingestion-batch push --wiki <root> --erase.',
      'Record "project_disabled_family" has 2 orphaned items and no filed note of an enabled family. Repair: file a note with that record ID again, or erase the record\'s items with ingestion-batch push --wiki <root> --erase.',
    ]);
    for (const finding of findings) {
      expect(finding.detail.toLowerCase()).not.toContain("accept");
      expect(finding.detail).toContain(
        "ingestion-batch push --wiki <root> --erase",
      );
    }
  });

  const candidateFamilies = [
    "person",
    "research",
    "project",
    "unknown",
  ] as const;

  function generateOrphanWorld(
    rng: { value: number },
    round: number,
  ): {
    readonly enabledFamilies: readonly string[];
    readonly records: readonly RecordListEntry[];
    readonly marks: readonly StoredRecordMark[];
  } {
    const enabledFamilies = candidateFamilies.filter(
      () => nextInteger(rng) % 2 === 0,
    );
    const recordCount = 1 + (nextInteger(rng) % 8);
    const records: RecordListEntry[] = [];
    const marks: StoredRecordMark[] = [];

    for (let index = 0; index < recordCount; index += 1) {
      const recordId = `rec_${String(round)}_${String(recordCount - index)}`;
      const state = nextInteger(rng) % 5;
      if (state === 0) {
        const family =
          candidateFamilies[nextInteger(rng) % candidateFamilies.length] ??
          "person";
        records.push(listedRecord(recordId, family));
      } else if (state === 1) {
        records.push(ambiguousRecord(recordId));
      }
      const mark = nextInteger(rng) % 2 === 0 ? "filed" : "unfiled";
      const itemCount = nextInteger(rng) % 5;
      marks.push({ record: recordId, mark, itemCount });
    }

    return { enabledFamilies, records, marks };
  }

  function assertGeneratedOrphansMatch(
    actual: ReturnType<typeof orphanedItemFindings>,
    expected: ReturnType<typeof independentOrphanOracle>,
    round: number,
  ): void {
    expect(actual.length, `round ${String(round)}`).toBe(expected.length);
    for (let index = 0; index < expected.length; index += 1) {
      const finding = actual[index];
      const expectedEntry = expected[index];
      expect(finding, `round ${String(round)}`).toBeDefined();
      expect(expectedEntry, `round ${String(round)}`).toBeDefined();
      if (finding === undefined || expectedEntry === undefined) continue;
      expect(finding.path).toBe("wiki/");
      expect(finding.check).toBe("item-store");
      expect(finding.kind).toBe("orphaned-items");
      expect(finding.detail).toContain(`"${expectedEntry.record}"`);
      expect(finding.detail).toContain(String(expectedEntry.itemCount));
      expect(finding.detail).toContain(
        "Repair: file a note with that record ID again, or erase the record's items with ingestion-batch push --wiki <root> --erase.",
      );
    }
  }

  test("matches independent oracle across generated worlds of records, families and marks", () => {
    const rng = { value: orphanClassSeed };
    for (let round = 0; round < 40; round += 1) {
      const world = generateOrphanWorld(rng, round);
      const actual = orphanedItemFindings(
        world.records,
        sampleTable,
        world.enabledFamilies,
        world.marks,
      );
      const expected = independentOrphanOracle(
        world.records,
        sampleTable,
        world.enabledFamilies,
        world.marks,
      );
      assertGeneratedOrphansMatch(actual, expected, round);
    }
  });
});

describe("spec F check 8: Check on ./family accepts item-store", () => {
  test("Check union includes item-store beside existing checks", () => {
    const itemStoreCheck: Check = "item-store";
    const allChecks: readonly Check[] = [
      "base-fields",
      "heading-rule",
      "item-store",
      "note-name",
      "relationship",
      "seal",
      "surface",
      "variant",
      "wiki-rule",
    ];

    expect(itemStoreCheck).toBe("item-store");
    expect(allChecks).toContain("item-store");
  });
});

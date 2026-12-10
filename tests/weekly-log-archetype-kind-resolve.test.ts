import { describe, expect, expectTypeOf, test } from "bun:test";
import {
  type ResolvedLogKind,
  resolveLogKind,
} from "../src/relationship/archetypes/log-kinds/rules.ts";
import { parseArchetypeTable } from "../src/relationship/archetypes/table/rules.ts";
import {
  type ArchetypeKindName,
  type ArchetypeName,
  parseArchetypeName,
} from "../src/relationship/archetypes/table/text/rules.ts";
import {
  type CoreLogKind,
  type LogKind,
  type LogRowArchetype,
  type LogRowPrivacyLevel,
  coreLogKindNames,
} from "../src/relationship/weekly-log/rules.ts";

function tableWithRetiredArchetype(): string {
  return JSON.stringify({
    formatVersion: 1,
    archetypes: {
      mentor: {
        version: 1,
        about: "Fictional mentor archetype.",
        privacyLevel: "high",
        sections: [],
        kinds: [
          {
            name: "guidance",
            means: "Advice or coaching shared in a session.",
          },
        ],
        questions: [],
      },
      neighbour: {
        version: 1,
        about: "Fictional neighbour archetype.",
        privacyLevel: "normal",
        sections: [],
        kinds: [{ name: "favour", means: "A small favour given or received." }],
        questions: [],
        retired: true,
      },
    },
  });
}

const coreRefRequiredKinds = new Set([
  "correction",
  "done",
  "fact-change",
  "pattern-confirmed",
  "pattern-dismissed",
]);
const coreKindSet = new Set<string>(coreLogKindNames);
const ownedArchetypeKinds = new Map<string, ReadonlySet<string>>([
  ["mentor", new Set(["guidance"])],
  ["neighbour", new Set(["favour"])],
]);
const allArchetypeKindNames = new Set(["guidance", "favour"]);

function expectedResolutionKey(
  archetype: LogRowArchetype,
  rawKind: string,
): string {
  if (archetype.kind === "core") {
    if (coreKindSet.has(rawKind)) {
      const refs = coreRefRequiredKinds.has(rawKind);
      return `ok:core:${rawKind}:${String(refs)}`;
    }
    return allArchetypeKindNames.has(rawKind)
      ? "err:archetype-kind-requires-archetype"
      : "err:unknown-kind";
  }
  const owned = ownedArchetypeKinds.get(archetype.name);
  if (owned === undefined) return "err:unknown-archetype";
  return owned.has(rawKind)
    ? `ok:archetype:${rawKind}:false`
    : "err:kind-not-defined-by-archetype";
}

function buildArchetypePool(): readonly LogRowArchetype[] {
  const mentorName = parseArchetypeName("mentor");
  const neighbourName = parseArchetypeName("neighbour");
  const unknownName = parseArchetypeName("ghost");
  if (mentorName === null || neighbourName === null || unknownName === null) {
    throw new Error("Expected valid archetype names.");
  }
  return [
    { kind: "core" },
    { kind: "named", name: mentorName },
    { kind: "named", name: neighbourName },
    { kind: "named", name: unknownName },
  ];
}

describe("spec L ticket 3: resolveLogKind exhaustive tests", () => {
  test("widened log-row types include archetype names, archetype kinds, and strictest level", () => {
    expectTypeOf<LogRowArchetype>().toEqualTypeOf<
      | { readonly kind: "core" }
      | { readonly kind: "named"; readonly name: ArchetypeName }
    >();
    expectTypeOf<LogKind>().toEqualTypeOf<
      | { readonly kind: "core"; readonly name: CoreLogKind }
      | { readonly kind: "archetype"; readonly name: ArchetypeKindName }
    >();
    expectTypeOf<LogRowPrivacyLevel>().toEqualTypeOf<
      "normal" | "high" | "strictest"
    >();
    expectTypeOf<
      Extract<
        ResolvedLogKind,
        { readonly ok: true; readonly kind: { readonly kind: "archetype" } }
      >["ownerKind"]
    >().toEqualTypeOf<false>();
    expect(coreLogKindNames.length).toBe(22);
  });

  test("exhaustive test verifies resolveLogKind across all 100 (archetype, kind) pairs against independent oracle", () => {
    const parsedTable = parseArchetypeTable({
      rawText: tableWithRetiredArchetype(),
    });
    expect(parsedTable.kind).toBe("valid");
    if (parsedTable.kind !== "valid") throw new Error("Expected valid table.");

    const archetypePool = buildArchetypePool();
    const kindPool: readonly string[] = [
      ...coreLogKindNames,
      "guidance",
      "favour",
      "not-declared",
    ];

    const mismatches: string[] = [];
    let checkedPairs = 0;
    for (const archetype of archetypePool) {
      for (const rawKind of kindPool) {
        checkedPairs += 1;
        const actual = resolveLogKind({
          rawKind,
          archetype,
          table: parsedTable.table,
        });
        const expectedKey = expectedResolutionKey(archetype, rawKind);
        const actualKey = actual.ok
          ? `ok:${actual.kind.kind}:${actual.kind.name}:${String(actual.requiresRefs)}`
          : `err:${actual.reason}`;
        if (actualKey !== expectedKey) {
          mismatches.push(
            `(${archetype.kind === "core" ? "-" : archetype.name}, ${rawKind}): got ${actualKey}, expected ${expectedKey}`,
          );
        }
      }
    }
    expect(checkedPairs).toBe(100);
    expect(mismatches).toEqual([]);
  });
});

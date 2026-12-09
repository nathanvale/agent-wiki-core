import type { FamilyField } from "../../../family-table/fields/rules.ts";
import type { PrivacyLevel } from "../../../note-surface/rules.ts";
import { sameArchetypeFieldDefinition } from "../table/check/rules.ts";
import {
  type ArchetypeField,
  type ArchetypePrivacyLevel,
  archetypeFieldToFamilyField,
} from "../table/rules.ts";

function stringListFrom(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  const items: string[] = [];
  for (const item of value) {
    if (typeof item === "string" && item.trim() !== "") {
      items.push(item);
    }
  }
  return items;
}

export function noteNamesArchetypes(
  headerFields: Readonly<Record<string, unknown>>,
): boolean {
  if (!Object.hasOwn(headerFields, "archetypes")) return false;
  const raw = headerFields["archetypes"];
  if (typeof raw === "string") return raw.trim() !== "";
  return stringListFrom(raw).length > 0;
}

export function composedArchetypesFor(
  headerFields: Readonly<Record<string, unknown>>,
  table: {
    readonly relationshipDefaults: ReadonlyMap<string, readonly string[]>;
  },
): string[] {
  const explicit = Object.hasOwn(headerFields, "archetypes")
    ? stringListFrom(headerFields["archetypes"])
    : [];
  if (explicit.length > 0) return [...explicit];
  const relationships = Object.hasOwn(headerFields, "relationship_types")
    ? stringListFrom(headerFields["relationship_types"])
    : [];
  const resolved: string[] = [];
  for (const relationship of relationships) {
    for (const archetype of table.relationshipDefaults.get(relationship) ??
      []) {
      if (!resolved.includes(archetype)) resolved.push(archetype);
    }
  }
  return resolved;
}

type ArchetypeFieldsOutcome =
  | {
      readonly ok: true;
      readonly fields: ReadonlyMap<string, FamilyField>;
    }
  | {
      readonly ok: false;
      readonly conflictingNames: readonly [string, ...string[]];
    };

export function archetypeFieldsFor(
  headerFields: Readonly<Record<string, unknown>>,
  table: {
    readonly relationshipDefaults: ReadonlyMap<string, readonly string[]>;
    readonly archetypes: ReadonlyMap<
      string,
      { readonly fields?: readonly ArchetypeField[] | undefined }
    >;
  },
): ArchetypeFieldsOutcome {
  const rawFields = new Map<string, ArchetypeField>();
  const conflicts = new Set<string>();
  for (const archetype of composedArchetypesFor(headerFields, table)) {
    for (const descriptor of table.archetypes.get(archetype)?.fields ?? []) {
      const existing = rawFields.get(descriptor.name);
      if (existing === undefined) {
        rawFields.set(descriptor.name, descriptor);
      } else if (!sameArchetypeFieldDefinition(existing, descriptor)) {
        conflicts.add(descriptor.name);
      }
    }
  }
  const conflictList = [...conflicts];
  const firstConflict = conflictList[0];
  if (firstConflict !== undefined) {
    return {
      ok: false,
      conflictingNames: [firstConflict, ...conflictList.slice(1)],
    };
  }
  const result = new Map<string, FamilyField>();
  for (const [name, field] of rawFields) {
    result.set(name, archetypeFieldToFamilyField(field));
  }
  return { ok: true, fields: result };
}

const privacyRank: Readonly<Record<ArchetypePrivacyLevel, number>> = {
  inherit: 0,
  normal: 1,
  high: 2,
  strictest: 3,
};

export function composedPrivacyLevelFor(
  headerFields: Readonly<Record<string, unknown>>,
  table: {
    readonly relationshipDefaults: ReadonlyMap<string, readonly string[]>;
    readonly archetypes: ReadonlyMap<
      string,
      { readonly privacyLevel: ArchetypePrivacyLevel }
    >;
  },
): PrivacyLevel {
  let highest = 1;
  for (const name of composedArchetypesFor(headerFields, table)) {
    const level = table.archetypes.get(name)?.privacyLevel;
    if (level !== undefined && privacyRank[level] > highest) {
      highest = privacyRank[level];
    }
  }
  if (highest >= 3) return "strictest";
  if (highest === 2) return "high";
  return "normal";
}

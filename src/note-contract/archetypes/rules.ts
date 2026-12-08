import type { PrivacyLevel } from "../../note-surface/rules.ts";
import {
  checkExtraFieldDescriptors,
  fail,
  ok,
  toRecord,
} from "../../family-table/fields/rules.ts";
import type { FamilyField } from "../../family-table/fields/rules.ts";
import type { Check } from "../../family-table/settings/rules.ts";

export type ArchetypeExtrasTable = {
  readonly relationshipDefaults: ReadonlyMap<string, readonly string[]>;
  readonly archetypes: ReadonlyMap<
    string,
    {
      readonly extras?: readonly FamilyField[];
      readonly privacyLevel?: PrivacyLevel;
    }
  >;
};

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

function checkRelationshipDefaults(
  value: unknown,
): Check<ReadonlyMap<string, readonly string[]>> {
  if (value === undefined) return ok(new Map());
  const record = toRecord(value);
  if (record === null) {
    return fail('Key "relationshipDefaults" must be an object.');
  }
  const result = new Map<string, readonly string[]>();
  for (const [key, entry] of Object.entries(record)) {
    if (!Array.isArray(entry)) {
      return fail(`Key "relationshipDefaults.${key}" must be an array.`);
    }
    const items: string[] = [];
    for (let index = 0; index < entry.length; index += 1) {
      const item: unknown = entry[index];
      if (typeof item !== "string" || item.trim() === "") {
        return fail(
          `Key "relationshipDefaults.${key}[${String(index)}]" must be a non-empty string.`,
        );
      }
      items.push(item);
    }
    result.set(key, items);
  }
  return ok(result);
}

function checkOptionalPrivacyLevel(
  value: unknown,
  path: string,
): Check<PrivacyLevel | undefined> {
  if (value === undefined) return ok(undefined);
  if (value === "normal" || value === "high" || value === "strictest") {
    return ok(value);
  }
  return fail(`Key "${path}" must be one of "normal", "high", or "strictest".`);
}

type ArchetypeEntryExtras = {
  readonly extras?: readonly FamilyField[];
  readonly privacyLevel?: PrivacyLevel;
};

function checkArchetypeEntry(
  name: string,
  entry: unknown,
): Check<ArchetypeEntryExtras> {
  const entryRecord = toRecord(entry);
  if (entryRecord === null) {
    return fail(`Key "archetypes.${name}" must be an object.`);
  }
  const checkedPrivacyLevel = checkOptionalPrivacyLevel(
    entryRecord["privacyLevel"],
    `archetypes.${name}.privacyLevel`,
  );
  if (!checkedPrivacyLevel.ok) return checkedPrivacyLevel;
  const privacyLevel = checkedPrivacyLevel.value;
  const rawExtras = entryRecord["extras"];
  if (rawExtras === undefined) {
    return ok(privacyLevel === undefined ? {} : { privacyLevel });
  }
  const checkedExtras = checkExtraFieldDescriptors(
    rawExtras,
    `archetypes.${name}.extras`,
  );
  if (!checkedExtras.ok) return checkedExtras;
  return ok({
    extras: checkedExtras.value,
    ...(privacyLevel === undefined ? {} : { privacyLevel }),
  });
}

function checkArchetypeEntries(
  value: unknown,
): Check<ReadonlyMap<string, ArchetypeEntryExtras>> {
  if (value === undefined) return ok(new Map());
  const record = toRecord(value);
  if (record === null) return fail('Key "archetypes" must be an object.');
  const result = new Map<string, ArchetypeEntryExtras>();
  for (const [name, entry] of Object.entries(record)) {
    const checked = checkArchetypeEntry(name, entry);
    if (!checked.ok) return checked;
    result.set(name, checked.value);
  }
  return ok(result);
}

export function archetypeExtrasTableFrom(
  value: unknown,
): Check<ArchetypeExtrasTable> {
  const root = toRecord(value);
  if (root === null) {
    return fail("Archetype table must be a JSON object.");
  }
  const relationshipDefaults = checkRelationshipDefaults(
    root["relationshipDefaults"],
  );
  if (!relationshipDefaults.ok) return relationshipDefaults;
  const archetypes = checkArchetypeEntries(root["archetypes"]);
  if (!archetypes.ok) return archetypes;
  return ok({
    relationshipDefaults: relationshipDefaults.value,
    archetypes: archetypes.value,
  });
}

export function composedArchetypesFor(
  headerFields: Readonly<Record<string, unknown>>,
  table: {
    readonly relationshipDefaults: ReadonlyMap<string, readonly string[]>;
  },
): string[] {
  const explicit = stringListFrom(headerFields["archetypes"]);
  if (explicit.length > 0) return [...explicit];
  const relationships = stringListFrom(headerFields["relationship_types"]);
  const resolved: string[] = [];
  for (const relationship of relationships) {
    for (const archetype of table.relationshipDefaults.get(relationship) ??
      []) {
      if (!resolved.includes(archetype)) resolved.push(archetype);
    }
  }
  return resolved;
}

export function declaredExtrasFor<T extends { readonly name: string }>(
  headerFields: Readonly<Record<string, unknown>>,
  table: {
    readonly relationshipDefaults: ReadonlyMap<string, readonly string[]>;
    readonly archetypes: ReadonlyMap<
      string,
      { readonly extras?: readonly T[] }
    >;
  },
): ReadonlyMap<string, T> {
  const extras = new Map<string, T>();
  for (const archetype of composedArchetypesFor(headerFields, table)) {
    for (const descriptor of table.archetypes.get(archetype)?.extras ?? []) {
      if (!extras.has(descriptor.name)) {
        extras.set(descriptor.name, descriptor);
      }
    }
  }
  return extras;
}

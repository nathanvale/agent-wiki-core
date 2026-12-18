import {
  type Family,
  type FamilyTable,
  placementOf,
} from "../../../family-table/rules.ts";
import { singleLineText } from "../../../note-contract/header/rules.ts";
import type {
  ArchetypeChapterLength,
  ArchetypeName,
  ArchetypeTable,
  ArchetypeTableRead,
} from "../table/rules.ts";
import { parseArchetypeName } from "../table/text/rules.ts";
import { refusalLine } from "../../../shared/refusal-line.ts";

export type ArchetypeSelectionSource = "note" | "relationship_types" | "none";

type ArchetypeSelectionFindingKind =
  | "header-field-invalid"
  | "archetype-unknown"
  | "archetype-retired";

export type ArchetypeSelectionFinding = {
  readonly path: string;
  readonly check: "base-fields" | "archetype";
  readonly kind: ArchetypeSelectionFindingKind;
  readonly detail: string;
};

export type ArchetypeSelection =
  | {
      readonly kind: "selected";
      readonly names: readonly [ArchetypeName, ...ArchetypeName[]];
      readonly from: "note" | "relationship_types";
    }
  | {
      readonly kind: "none";
      readonly names: readonly [];
      readonly from: "none";
    }
  | {
      readonly kind: "malformed";
      readonly findings: readonly [
        ArchetypeSelectionFinding,
        ...ArchetypeSelectionFinding[],
      ];
    };

type ChapterLengthSelection =
  | { readonly kind: "selected"; readonly value: ArchetypeChapterLength }
  | { readonly kind: "none" }
  | { readonly kind: "malformed"; readonly detail: string };

type EffectiveFamilyResolution =
  | { readonly kind: "resolved"; readonly family: Family | null }
  | {
      readonly kind: "unknown-family";
      readonly familyName: string;
      readonly detail: string;
    };

export function effectiveFamilyOf(
  table: FamilyTable | null,
  input: {
    readonly path: string;
    readonly headerFields: Readonly<Record<string, unknown>>;
    readonly listedFamily?: string;
  },
): EffectiveFamilyResolution {
  if (table === null) return { kind: "resolved", family: null };
  const rawFamily = input.headerFields["family"];
  const explicitFamily =
    typeof rawFamily === "string" && rawFamily.trim() !== ""
      ? rawFamily.trim()
      : null;
  if (explicitFamily !== null) {
    const declared =
      table.families.find((entry) => entry.family === explicitFamily) ?? null;
    if (declared !== null) return { kind: "resolved", family: declared };
    return {
      kind: "unknown-family",
      familyName: explicitFamily,
      detail: refusalLine({
        problem: `Unknown family "${explicitFamily}" in note header.`,
        repair: `fix the family header or declare "${explicitFamily}" in family-table.json.`,
      }),
    };
  }
  const placement = placementOf({ path: input.path, family: null }, table);
  if (placement.effectiveFamily !== null) {
    return { kind: "resolved", family: placement.effectiveFamily };
  }
  const headerAbsent =
    !Object.hasOwn(input.headerFields, "family") || rawFamily === undefined;
  const fallbackName =
    placement.expectedFamily ??
    (headerAbsent ? (input.listedFamily ?? null) : null);
  if (fallbackName === null) return { kind: "resolved", family: null };
  return {
    kind: "resolved",
    family:
      table.families.find((entry) => entry.family === fallbackName) ?? null,
  };
}

function hasFamilyField(family: Family | null, fieldName: string): boolean {
  if (family === null) return false;
  return family.familyFields.some((field) => field.name === fieldName);
}

export function archetypeFieldArchetypes(
  archetypeTable: ArchetypeTableRead | undefined,
): ReadonlyMap<string, readonly ArchetypeName[]> {
  const byField = new Map<string, ArchetypeName[]>();
  if (archetypeTable === undefined || archetypeTable.kind !== "valid") {
    return byField;
  }
  for (const [archetypeName, entry] of archetypeTable.table.archetypes) {
    for (const field of entry.fields ?? []) {
      const existing = byField.get(field.name);
      if (existing === undefined) {
        byField.set(field.name, [archetypeName]);
      } else if (!existing.includes(archetypeName)) {
        existing.push(archetypeName);
      }
    }
  }
  return byField;
}

function renderMalformedMember(item: unknown): string {
  if (typeof item === "string") return JSON.stringify(item);
  if (
    typeof item === "number" ||
    typeof item === "boolean" ||
    typeof item === "bigint"
  ) {
    return String(item);
  }
  if (item === null) return "null";
  if (item === undefined) return "undefined";
  return JSON.stringify(item) ?? typeof item;
}

type HeaderListSpec = {
  readonly fieldName: "archetypes" | "relationship_types";
  readonly memberLabel: string;
  readonly duplicateLabel: string;
  readonly invalidListDetail: string;
};

const archetypesListSpec: HeaderListSpec = {
  fieldName: "archetypes",
  memberLabel: "declared archetype name",
  duplicateLabel: "archetype name",
  invalidListDetail: refusalLine({
    problem:
      'Header field "archetypes" breaks rule valueType: expected non-empty list of unique single-line strings.',
    repair:
      'set "archetypes" to a non-empty list of declared archetype names or remove it from the note header.',
  }),
};

const relationshipTypesListSpec: HeaderListSpec = {
  fieldName: "relationship_types",
  memberLabel: "relationship type",
  duplicateLabel: "relationship type",
  invalidListDetail: refusalLine({
    problem:
      'Header field "relationship_types" breaks rule valueType: expected non-empty list of unique single-line strings.',
    repair:
      'set "relationship_types" to a non-empty list of single-line strings or remove it from the note header.',
  }),
};

function malformedMemberFinding(
  path: string,
  rendered: string,
  spec: HeaderListSpec,
): ArchetypeSelectionFinding {
  return {
    path,
    check: "base-fields",
    kind: "header-field-invalid",
    detail: refusalLine({
      problem: `Header field "${spec.fieldName}" breaks rule valueType: malformed member ${rendered}.`,
      repair: `replace ${rendered} with a ${spec.memberLabel} or remove it from the note's ${spec.fieldName} header.`,
    }),
  };
}

function parseRestHeaderListItems(
  restRaw: readonly unknown[],
  seen: Set<string>,
  path: string,
  spec: HeaderListSpec,
): {
  readonly items: readonly string[];
  readonly findings: readonly ArchetypeSelectionFinding[];
} {
  const items: string[] = [];
  const findings: ArchetypeSelectionFinding[] = [];
  for (const member of restRaw) {
    const text = singleLineText(member);
    if (text === null) {
      findings.push(
        malformedMemberFinding(path, renderMalformedMember(member), spec),
      );
      continue;
    }
    if (seen.has(text)) {
      findings.push({
        path,
        check: "base-fields",
        kind: "header-field-invalid",
        detail: refusalLine({
          problem: `Header field "${spec.fieldName}" breaks rule valueType: duplicate member "${text}".`,
          repair: `list each ${spec.duplicateLabel} once in the note's ${spec.fieldName} header.`,
        }),
      });
      continue;
    }
    seen.add(text);
    items.push(text);
  }
  return { items, findings };
}

function parseHeaderListItems(
  raw: unknown,
  path: string,
  spec: HeaderListSpec,
):
  | { readonly ok: true; readonly items: readonly [string, ...string[]] }
  | {
      readonly ok: false;
      readonly findings: readonly [
        ArchetypeSelectionFinding,
        ...ArchetypeSelectionFinding[],
      ];
    } {
  if (!Array.isArray(raw) || raw.length === 0) {
    return {
      ok: false,
      findings: [
        {
          path,
          check: "base-fields",
          kind: "header-field-invalid",
          detail: spec.invalidListDetail,
        },
      ],
    };
  }
  const rawItems: readonly unknown[] = raw;
  const [firstRaw, ...restRaw] = rawItems;
  const firstText = singleLineText(firstRaw);
  const seen = new Set<string>(firstText === null ? [] : [firstText]);
  const rest = parseRestHeaderListItems(restRaw, seen, path, spec);
  if (firstText === null) {
    return {
      ok: false,
      findings: [
        malformedMemberFinding(path, renderMalformedMember(firstRaw), spec),
        ...rest.findings,
      ],
    };
  }
  const firstRestFinding = rest.findings[0];
  if (firstRestFinding !== undefined) {
    return {
      ok: false,
      findings: [firstRestFinding, ...rest.findings.slice(1)],
    };
  }
  return { ok: true, items: [firstText, ...rest.items] };
}

function resolveExplicitArchetypes(
  items: readonly [string, ...string[]],
  table: ArchetypeTable | null,
  path: string,
): ArchetypeSelection {
  const findings: ArchetypeSelectionFinding[] = [];
  const names: ArchetypeName[] = [];
  for (const rawName of items) {
    const parsed = parseArchetypeName(rawName);
    const entry =
      parsed === null || table === null
        ? undefined
        : table.archetypes.get(parsed);
    if (parsed === null || entry === undefined) {
      findings.push({
        path,
        check: "archetype",
        kind: "archetype-unknown",
        detail: refusalLine({
          problem: `Archetype "${rawName}" is not declared in archetypes.json.`,
          repair: `declare "${rawName}" in archetypes.json or remove it from the note's archetypes header.`,
        }),
      });
    } else if (entry.retired === true) {
      findings.push({
        path,
        check: "archetype",
        kind: "archetype-retired",
        detail: refusalLine({
          problem: `Archetype "${rawName}" is retired and cannot be named on a note.`,
          repair: `replace "${rawName}" with an active archetype in the note's archetypes header.`,
        }),
      });
    } else {
      names.push(parsed);
    }
  }
  const firstFinding = findings[0];
  if (firstFinding !== undefined) {
    return {
      kind: "malformed",
      findings: [firstFinding, ...findings.slice(1)],
    };
  }
  const firstName = names[0];
  if (firstName === undefined) {
    return { kind: "none", names: [], from: "none" };
  }
  return {
    kind: "selected",
    names: [firstName, ...names.slice(1)],
    from: "note",
  };
}

function selectFromRelationshipTypes(
  headerFields: Readonly<Record<string, unknown>>,
  table: ArchetypeTable | null,
  path: string,
): ArchetypeSelection {
  if (!Object.hasOwn(headerFields, "relationship_types")) {
    return { kind: "none", names: [], from: "none" };
  }
  const parsedItems = parseHeaderListItems(
    headerFields["relationship_types"],
    path,
    relationshipTypesListSpec,
  );
  if (!parsedItems.ok) {
    return { kind: "malformed", findings: parsedItems.findings };
  }
  if (table === null) {
    return { kind: "none", names: [], from: "none" };
  }
  const seen = new Set<ArchetypeName>();
  const names: ArchetypeName[] = [];
  for (const item of parsedItems.items) {
    for (const archetype of table.relationshipDefaults.get(item) ?? []) {
      if (!seen.has(archetype)) {
        seen.add(archetype);
        names.push(archetype);
      }
    }
  }
  const first = names[0];
  if (first === undefined) {
    return { kind: "none", names: [], from: "none" };
  }
  return {
    kind: "selected",
    names: [first, ...names.slice(1)],
    from: "relationship_types",
  };
}

export function selectRecordArchetypes(input: {
  readonly headerFields: Readonly<Record<string, unknown>>;
  readonly family: Family | null;
  readonly table: ArchetypeTable | null;
  readonly path?: string;
}): ArchetypeSelection {
  const path = input.path ?? "";
  if (Object.hasOwn(input.headerFields, "archetypes")) {
    if (!hasFamilyField(input.family, "archetypes")) {
      const familyLabel =
        input.family === null ? "this note" : `family "${input.family.family}"`;
      return {
        kind: "malformed",
        findings: [
          {
            path,
            check: "base-fields",
            kind: "header-field-invalid",
            detail: refusalLine({
              problem: `Header field "archetypes" breaks rule undeclared: key is not declared for ${familyLabel}.`,
              repair: `remove "archetypes" from the note header or declare "archetypes" on ${familyLabel} in family-table.json.`,
            }),
          },
        ],
      };
    }
    const parsedItems = parseHeaderListItems(
      input.headerFields["archetypes"],
      path,
      archetypesListSpec,
    );
    if (!parsedItems.ok) {
      return { kind: "malformed", findings: parsedItems.findings };
    }
    return resolveExplicitArchetypes(parsedItems.items, input.table, path);
  }
  if (!hasFamilyField(input.family, "relationship_types")) {
    return { kind: "none", names: [], from: "none" };
  }
  return selectFromRelationshipTypes(input.headerFields, input.table, path);
}

export function selectRecordChapterLength(input: {
  readonly headerFields: Readonly<Record<string, unknown>>;
  readonly family: Family | null;
}): ChapterLengthSelection {
  if (!Object.hasOwn(input.headerFields, "chapter_length")) {
    return { kind: "none" };
  }
  if (!hasFamilyField(input.family, "chapter_length")) {
    const familyLabel =
      input.family === null ? "this note" : `family "${input.family.family}"`;
    return {
      kind: "malformed",
      detail: refusalLine({
        problem: `Header field "chapter_length" breaks rule undeclared: key is not declared for ${familyLabel}.`,
        repair: `remove "chapter_length" from the note header or declare "chapter_length" on ${familyLabel} in family-table.json.`,
      }),
    };
  }
  const raw = input.headerFields["chapter_length"];
  const text = singleLineText(raw);
  if (text === null) {
    return {
      kind: "malformed",
      detail: refusalLine({
        problem:
          'Header field "chapter_length" breaks rule valueType: expected non-empty single-line text.',
        repair:
          'set "chapter_length" to "monthly" or "quarterly" or remove it from the note header.',
      }),
    };
  }
  if (text === "monthly" || text === "quarterly") {
    return { kind: "selected", value: text };
  }
  return {
    kind: "malformed",
    detail: refusalLine({
      problem:
        'Header field "chapter_length" breaks rule values: expected one of monthly, quarterly.',
      repair:
        'set "chapter_length" to "monthly" or "quarterly" or remove it from the note header.',
    }),
  };
}

export function effectiveChapterLengthFor(input: {
  readonly noteChapterLength?: ArchetypeChapterLength | null | undefined;
  readonly composedChapterLength?: ArchetypeChapterLength | null | undefined;
  readonly settingsChapterLength?: ArchetypeChapterLength | null | undefined;
}): ArchetypeChapterLength {
  return (
    input.noteChapterLength ??
    input.composedChapterLength ??
    input.settingsChapterLength ??
    "quarterly"
  );
}

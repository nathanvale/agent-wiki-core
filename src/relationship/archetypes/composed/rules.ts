import type { FamilyField } from "../../../family-table/fields/rules.ts";
import type { Family } from "../../../family-table/rules.ts";
import type { PrivacyLevel } from "../../../note-surface/rules.ts";
import { notePrivacyRefusal } from "../../privacy/rules.ts";
import {
  type ArchetypeSelectionFinding,
  type ArchetypeSelectionSource,
  defaultCompositionFamily,
  familyDeclaresField,
  noteNamesArchetypes,
  selectRecordArchetypes,
} from "../selection/rules.ts";
import { sameArchetypeFieldDefinition } from "../table/check/rules.ts";
import {
  type ArchetypeChapterLength,
  type ArchetypeCue,
  type ArchetypeEntry,
  type ArchetypeField,
  type ArchetypeKind,
  type ArchetypeKindName,
  type ArchetypeLens,
  type ArchetypeName,
  type ArchetypePrivacyLevel,
  type ArchetypeSection,
  type ArchetypeTable,
  type ArchetypeVersion,
  archetypeFieldToFamilyField,
} from "../table/rules.ts";

export { noteNamesArchetypes };

export const sharedChapterQuestions = [
  "What changed?",
  "What held steady?",
  "What is sustaining the current pattern?",
  "What helps?",
  "What is coming?",
] as const;

const chapterQuestionLimit = 12;

type ArchetypeNoteFinding =
  | ArchetypeSelectionFinding
  | {
      readonly path: string;
      readonly check: "archetype";
      readonly kind: "no-own-level";
      readonly detail: string;
    };

type ComposedArchetypeVersion = {
  readonly name: ArchetypeName;
  readonly version: ArchetypeVersion;
};

export type ComposedArchetype = {
  readonly names: readonly ArchetypeName[];
  readonly versions: readonly ComposedArchetypeVersion[];
  readonly privacyLevel: PrivacyLevel;
  readonly chapterLength?: ArchetypeChapterLength;
  readonly sections: readonly ArchetypeSection[];
  readonly kinds: readonly ArchetypeKind[];
  readonly questions: readonly string[];
  readonly prompts: readonly string[];
  readonly lenses: readonly ArchetypeLens[];
  readonly fields: readonly ArchetypeField[];
  readonly cues: readonly ArchetypeCue[];
};

type ComposedArchetypeOutcome =
  | {
      readonly kind: "composed";
      readonly composed: ComposedArchetype;
      readonly from: ArchetypeSelectionSource;
    }
  | {
      readonly kind: "refused";
      readonly findings: readonly [
        ArchetypeNoteFinding,
        ...ArchetypeNoteFinding[],
      ];
    };

const emptyComposedArchetype: ComposedArchetype = {
  names: [],
  versions: [],
  privacyLevel: "normal",
  sections: [],
  kinds: [],
  questions: [],
  prompts: [],
  lenses: [],
  fields: [],
  cues: [],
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

export function composedArchetypesFor(
  headerFields: Readonly<Record<string, unknown>>,
  table: {
    readonly relationshipDefaults: ReadonlyMap<string, readonly string[]>;
  },
  family?: Family | null,
): string[] {
  const allowsArchetypes =
    family === undefined || familyDeclaresField(family, "archetypes");
  const explicit =
    allowsArchetypes && Object.hasOwn(headerFields, "archetypes")
      ? stringListFrom(headerFields["archetypes"])
      : [];
  if (explicit.length > 0) return [...explicit];
  const allowsRelationshipTypes =
    family === undefined || familyDeclaresField(family, "relationship_types");
  if (!allowsRelationshipTypes) return [];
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
  family?: Family | null,
): ArchetypeFieldsOutcome {
  const rawFields = new Map<string, ArchetypeField>();
  const conflicts = new Set<string>();
  for (const archetype of composedArchetypesFor(headerFields, table, family)) {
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

type ResolvedArchetypeEntry = {
  readonly name: ArchetypeName;
  readonly entry: ArchetypeEntry;
};

function dedupeStrings(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const value of values) {
    if (!seen.has(value)) {
      seen.add(value);
      unique.push(value);
    }
  }
  return unique;
}

function dedupeByKey<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
): readonly T[] {
  const seen = new Set<string>();
  const unique: T[] = [];
  for (const item of items) {
    const key = keyOf(item);
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(item);
    }
  }
  return unique;
}

function appendCueKinds(
  target: ArchetypeKindName[],
  kinds: readonly ArchetypeKindName[],
): void {
  for (const kind of kinds) {
    if (!target.includes(kind)) target.push(kind);
  }
}

function recordCueTurn(
  cue: ArchetypeCue,
  labelOrder: string[],
  kindsByLabel: Map<string, ArchetypeKindName[]>,
): void {
  const existing = kindsByLabel.get(cue.label);
  if (existing !== undefined) {
    appendCueKinds(existing, cue.kinds);
    return;
  }
  const initial: ArchetypeKindName[] = [];
  appendCueKinds(initial, cue.kinds);
  labelOrder.push(cue.label);
  kindsByLabel.set(cue.label, initial);
}

function composeCuesByTurn(
  resolved: readonly ResolvedArchetypeEntry[],
): readonly ArchetypeCue[] {
  const maxTurns = resolved.reduce(
    (limit, item) => Math.max(limit, item.entry.cues?.length ?? 0),
    0,
  );
  const labelOrder: string[] = [];
  const kindsByLabel = new Map<string, ArchetypeKindName[]>();
  for (let turn = 0; turn < maxTurns; turn += 1) {
    for (const { entry } of resolved) {
      const cue = entry.cues?.[turn];
      if (cue !== undefined) {
        recordCueTurn(cue, labelOrder, kindsByLabel);
      }
    }
  }
  return labelOrder.flatMap((label) => {
    const kinds = kindsByLabel.get(label);
    return kinds === undefined ? [] : [{ label, kinds }];
  });
}

function shortestChapterLengthOf(
  resolved: readonly ResolvedArchetypeEntry[],
): ArchetypeChapterLength | undefined {
  let shortest: ArchetypeChapterLength | undefined;
  for (const { entry } of resolved) {
    if (entry.chapterLength === "monthly") return "monthly";
    if (entry.chapterLength === "quarterly") shortest = "quarterly";
  }
  return shortest;
}

function privacyLevelFromRank(rank: number): PrivacyLevel {
  if (rank >= 3) return "strictest";
  if (rank === 2) return "high";
  return "normal";
}

function buildComposedArchetype(
  resolved: readonly ResolvedArchetypeEntry[],
  highestRank: number,
): ComposedArchetype {
  const chapterLength = shortestChapterLengthOf(resolved);
  const lenses: ArchetypeLens[] = [];
  for (const { entry } of resolved) {
    if (entry.lens !== undefined) lenses.push(entry.lens);
  }
  return {
    names: resolved.map((item) => item.name),
    versions: resolved.map((item) => ({
      name: item.name,
      version: item.entry.version,
    })),
    privacyLevel: privacyLevelFromRank(highestRank),
    ...(chapterLength === undefined ? {} : { chapterLength }),
    sections: dedupeByKey(
      resolved.flatMap((item) => item.entry.sections),
      (section) => section.id,
    ),
    kinds: dedupeByKey(
      resolved.flatMap((item) => item.entry.kinds),
      (kind) => kind.name,
    ),
    questions: dedupeStrings(resolved.flatMap((item) => item.entry.questions)),
    prompts: dedupeStrings(
      resolved.flatMap((item) => item.entry.prompts ?? []),
    ),
    lenses: dedupeByKey(lenses, (lens) =>
      JSON.stringify([lens.book, lens.author, lens.grounding ?? null]),
    ),
    fields: dedupeByKey(
      resolved.flatMap((item) => item.entry.fields ?? []),
      (field) => field.name,
    ),
    cues: composeCuesByTurn(resolved),
  };
}

function highestOwnPrivacyRank(resolved: readonly ResolvedArchetypeEntry[]): {
  readonly hasOwnLevel: boolean;
  readonly highestRank: number;
} {
  let hasOwnLevel = false;
  let highestRank = 0;
  for (const { entry } of resolved) {
    if (entry.privacyLevel === "inherit") continue;
    hasOwnLevel = true;
    highestRank = Math.max(highestRank, privacyRank[entry.privacyLevel]);
  }
  return { hasOwnLevel, highestRank };
}

export function composedArchetypeFor(input: {
  readonly headerFields: Readonly<Record<string, unknown>>;
  readonly table: ArchetypeTable;
  readonly family?: Family | null;
  readonly path?: string;
}): ComposedArchetypeOutcome {
  const path = input.path ?? "";
  const family =
    input.family === undefined ? defaultCompositionFamily : input.family;
  const selection = selectRecordArchetypes({
    headerFields: input.headerFields,
    family,
    table: input.table,
    path,
  });
  if (selection.kind === "malformed") {
    return { kind: "refused", findings: selection.findings };
  }
  if (selection.kind === "none") {
    return { kind: "composed", composed: emptyComposedArchetype, from: "none" };
  }
  const resolved: ResolvedArchetypeEntry[] = [];
  for (const name of selection.names) {
    const entry = input.table.archetypes.get(name);
    if (entry !== undefined) {
      resolved.push({ name, entry });
    }
  }
  const { hasOwnLevel, highestRank } = highestOwnPrivacyRank(resolved);
  if (!hasOwnLevel) {
    return {
      kind: "refused",
      findings: [
        {
          path,
          check: "archetype",
          kind: "no-own-level",
          detail:
            'Composed archetypes all use privacyLevel "inherit" and provide no own privacy level. Repair: add at least one archetype with privacyLevel "normal" or "high" to the note.',
        },
      ],
    };
  }
  return {
    kind: "composed",
    composed: buildComposedArchetype(resolved, highestRank),
    from: selection.from,
  };
}

export function composedArchetypeForPlan(input: {
  readonly headerFields: Readonly<Record<string, unknown>>;
  readonly family: Family | null;
  readonly table: ArchetypeTable | null;
  readonly path: string;
  readonly recordId?: string;
  readonly highestLevel?: PrivacyLevel;
}):
  | {
      readonly ok: true;
      readonly composedArchetype: ComposedArchetype | null;
      readonly archetypes: readonly ArchetypeName[];
      readonly archetypesFrom: ArchetypeSelectionSource;
      readonly noteLevel: PrivacyLevel;
    }
  | { readonly ok: false; readonly message: string } {
  if (input.table === null) {
    const selection = selectRecordArchetypes({
      headerFields: input.headerFields,
      family: input.family,
      table: null,
      path: input.path,
    });
    if (selection.kind === "malformed") {
      return { ok: false, message: selection.findings[0].detail };
    }
    return {
      ok: true,
      composedArchetype: null,
      archetypes: [],
      archetypesFrom: "none",
      noteLevel: "normal",
    };
  }
  const outcome = composedArchetypeFor({
    headerFields: input.headerFields,
    family: input.family,
    table: input.table,
    path: input.path,
  });
  if (outcome.kind === "refused") {
    return { ok: false, message: outcome.findings[0].detail };
  }
  if (outcome.composed.names.length === 0) {
    return {
      ok: true,
      composedArchetype: null,
      archetypes: [],
      archetypesFrom: "none",
      noteLevel: "normal",
    };
  }
  const refusal = notePrivacyRefusal({
    ...(input.recordId === undefined ? {} : { recordId: input.recordId }),
    path: input.path,
    noteLevel: outcome.composed.privacyLevel,
    ...(input.highestLevel === undefined
      ? {}
      : { highestLevel: input.highestLevel }),
  });
  if (refusal !== null) return { ok: false, message: refusal };
  return {
    ok: true,
    composedArchetype: outcome.composed,
    archetypes: outcome.composed.names,
    archetypesFrom: outcome.from,
    noteLevel: outcome.composed.privacyLevel,
  };
}

export function selectChapterQuestions(composedQuestions: readonly string[]): {
  readonly chapterQuestions: readonly string[];
  readonly chapterQuestionsOmitted: number;
} {
  const combined = dedupeStrings([
    ...sharedChapterQuestions,
    ...composedQuestions,
  ]);
  const chapterQuestions = combined.slice(0, chapterQuestionLimit);
  const chapterQuestionsOmitted = Math.max(
    0,
    combined.length - chapterQuestionLimit,
  );
  return { chapterQuestions, chapterQuestionsOmitted };
}

import type { FamilyField } from "../../../family-table/fields/rules.ts";
import type { PrivacyLevel } from "../../../note-surface/rules.ts";
import { notePrivacyRefusal } from "../../privacy/rules.ts";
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

export const sharedChapterQuestions = [
  "What changed?",
  "What held steady?",
  "What is sustaining the current pattern?",
  "What helps?",
  "What is coming?",
] as const;

const chapterQuestionLimit = 12;

type ArchetypeNoteFindingKind =
  | "archetype-unknown"
  | "archetype-retired"
  | "no-own-level";

type ArchetypeNoteFinding = {
  readonly path: string;
  readonly check: "archetype";
  readonly kind: ArchetypeNoteFindingKind;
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
  | { readonly kind: "composed"; readonly composed: ComposedArchetype }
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

function resolveNamedArchetypes(
  uniqueNames: readonly string[],
  table: ArchetypeTable,
  path: string,
): {
  readonly resolved: readonly ResolvedArchetypeEntry[];
  readonly findings: ArchetypeNoteFinding[];
} {
  const byName = new Map<string, ResolvedArchetypeEntry>();
  for (const [name, entry] of table.archetypes) {
    byName.set(name, { name, entry });
  }
  const findings: ArchetypeNoteFinding[] = [];
  const resolved: ResolvedArchetypeEntry[] = [];
  for (const rawName of uniqueNames) {
    const found = byName.get(rawName);
    if (found === undefined) {
      findings.push({
        path,
        check: "archetype",
        kind: "archetype-unknown",
        detail: `Archetype "${rawName}" is not declared in archetypes.json. Repair: declare "${rawName}" in archetypes.json or remove it from the note's archetypes header.`,
      });
    } else if (found.entry.retired === true) {
      findings.push({
        path,
        check: "archetype",
        kind: "archetype-retired",
        detail: `Archetype "${rawName}" is retired and cannot be named on a note. Repair: replace "${rawName}" with an active archetype in the note's archetypes header.`,
      });
    } else {
      resolved.push(found);
    }
  }
  return { resolved, findings };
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

function malformedArchetypeFindings(
  headerFields: Readonly<Record<string, unknown>>,
  path: string,
): ArchetypeNoteFinding[] {
  const raw = Object.hasOwn(headerFields, "archetypes")
    ? headerFields["archetypes"]
    : undefined;
  if (!Array.isArray(raw)) return [];
  const findings: ArchetypeNoteFinding[] = [];
  for (const item of raw) {
    if (typeof item === "string" && item.trim() !== "") continue;
    const rendered =
      item === undefined ? "undefined" : (JSON.stringify(item) ?? String(item));
    findings.push({
      path,
      check: "archetype",
      kind: "archetype-unknown",
      detail: `Archetypes header contains malformed member ${rendered}. Repair: replace ${rendered} with a declared archetype name or remove it from the note's archetypes header.`,
    });
  }
  return findings;
}

export function composedArchetypeFor(input: {
  readonly headerFields: Readonly<Record<string, unknown>>;
  readonly table: ArchetypeTable;
  readonly path?: string;
}): ComposedArchetypeOutcome {
  const path = input.path ?? "";
  const malformed = malformedArchetypeFindings(input.headerFields, path);
  if (malformed[0] !== undefined) {
    return { kind: "refused", findings: [malformed[0], ...malformed.slice(1)] };
  }
  const uniqueNames = dedupeStrings(
    composedArchetypesFor(input.headerFields, input.table),
  );
  if (uniqueNames.length === 0) {
    return { kind: "composed", composed: emptyComposedArchetype };
  }
  const { resolved, findings } = resolveNamedArchetypes(
    uniqueNames,
    input.table,
    path,
  );
  const { hasOwnLevel, highestRank } = highestOwnPrivacyRank(resolved);
  if (findings.length === 0 && !hasOwnLevel) {
    findings.push({
      path,
      check: "archetype",
      kind: "no-own-level",
      detail:
        'Composed archetypes all use privacyLevel "inherit" and provide no own privacy level. Repair: add at least one archetype with privacyLevel "normal" or "high" to the note.',
    });
  }
  const firstFinding = findings[0];
  if (firstFinding !== undefined) {
    return {
      kind: "refused",
      findings: [firstFinding, ...findings.slice(1)],
    };
  }
  return {
    kind: "composed",
    composed: buildComposedArchetype(resolved, highestRank),
  };
}

export function composedArchetypeForPlan(input: {
  readonly headerFields: Readonly<Record<string, unknown>>;
  readonly table: ArchetypeTable | null;
  readonly path: string;
  readonly recordId?: string;
  readonly highestLevel?: PrivacyLevel;
}):
  | {
      readonly ok: true;
      readonly composedArchetype: ComposedArchetype | null;
      readonly noteLevel: PrivacyLevel;
    }
  | { readonly ok: false; readonly message: string } {
  if (input.table === null) {
    return { ok: true, composedArchetype: null, noteLevel: "normal" };
  }
  const outcome = composedArchetypeFor({
    headerFields: input.headerFields,
    table: input.table,
    path: input.path,
  });
  if (outcome.kind === "refused") {
    return { ok: false, message: outcome.findings[0].detail };
  }
  if (outcome.composed.names.length === 0) {
    return { ok: true, composedArchetype: null, noteLevel: "normal" };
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

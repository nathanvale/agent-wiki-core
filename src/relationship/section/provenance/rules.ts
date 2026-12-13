import { hasControlCharacter } from "../../../shared/text/rules.ts";
import { parseClaimEvidence } from "../claim-evidence/rules.ts";
import type { ClaimEvidenceMap } from "../claim-evidence/rules.ts";
import {
  type ProvenanceRevision,
  isValidProvenanceReplacesValue,
  isValidProvenanceRevisedValue,
  parseProvenanceRevisionFields,
} from "../revision/rules.ts";
import type { CountedKindEntry } from "../summary-line/rules.ts";
import {
  type ArchetypeVersionEntry,
  type ChapterWindowSpan,
  type ParsedProvenanceWindow,
  type ProvenanceCoverageGap,
  formatArchetypeVersions,
  formatProvenanceCountedPart,
  formatProvenanceCoverageGap,
  isValidEvidenceBasis,
  isValidLinksProvenanceCount,
  isValidProvenanceCount,
  isValidRecalledIdeas,
  parseApprovedField,
  parseArchetypeVersions,
  parseCoverageGapCount,
  parseProvenanceCounted,
  parseProvenanceSkipped,
  parseProvenanceWindow,
} from "./fields/rules.ts";
import {
  formatLogRowsProvenance,
  parseLogRowsProvenance,
  type LogRowsProvenance,
} from "./log-rows/rules.ts";
import { parseReadField, type ReadThroughState } from "./read-through/rules.ts";

export type {
  ChapterWindowSpan,
  ParsedProvenanceWindow,
  ProvenanceCoverageGap,
};

type ProvenanceFault = {
  readonly kind:
    | "shape-provenance-malformed"
    | "shape-provenance-order"
    | "shape-provenance-unknown-field"
    | "shape-provenance-missing-field";
  readonly detail: string;
};

export type ParsedProvenance = {
  readonly faults: readonly ProvenanceFault[];
  readonly fields: ReadonlyMap<string, string>;
  readonly window: ParsedProvenanceWindow | null;
  readonly counted: readonly CountedKindEntry[] | null;
  readonly coverageGapCount: number | null;
  readonly readThrough: number | null;
  readonly readState: ReadThroughState | null;
  readonly attribution: string | null;
  readonly approvedDate: string | null;
  readonly claimEvidence: ClaimEvidenceMap | null;
  readonly approved: boolean;
  readonly revision: ProvenanceRevision;
};

export const provenanceStemFieldKeys = [
  "window",
  "skipped",
  "counted",
  "written episodes",
  "other episodes",
  "reflections",
  "remembered later",
  "log rows",
  "archetype versions",
  "coverage gaps",
  "read-through",
  "evidence basis",
] as const;

type ProvenanceFieldSpec = {
  readonly key: string;
  readonly order: number;
  readonly required: boolean;
  readonly disallowed?: boolean;
  readonly validate: (value: string) => boolean;
};

function fieldSpec(
  key: string,
  order: number,
  validate: (value: string) => boolean,
  mode: "optional" | "required" | "disallowed" = "optional",
): ProvenanceFieldSpec {
  return {
    key,
    order,
    required: mode === "required",
    disallowed: mode === "disallowed",
    validate,
  };
}

const alwaysValid = (): boolean => true;

function chapterFieldSpecs(isDraft: boolean): readonly ProvenanceFieldSpec[] {
  const approvedMode = isDraft ? "disallowed" : "required";
  const revisionMode = isDraft ? "disallowed" : "optional";
  return [
    fieldSpec("window", 0, alwaysValid, "required"),
    fieldSpec("skipped", 1, (v) => parseProvenanceSkipped(v) !== null),
    fieldSpec("counted", 2, alwaysValid, "required"),
    fieldSpec("written episodes", 3, isValidProvenanceCount, "required"),
    fieldSpec("other episodes", 4, isValidProvenanceCount, "required"),
    fieldSpec("reflections", 5, isValidProvenanceCount, "required"),
    fieldSpec("remembered later", 6, isValidProvenanceCount),
    fieldSpec("log rows", 7, (v) => parseLogRowsProvenance(v).kind === "ok"),
    fieldSpec(
      "archetype versions",
      8,
      (v) => parseArchetypeVersions(v).kind === "ok",
    ),
    fieldSpec("coverage gaps", 9, alwaysValid, "required"),
    fieldSpec("read-through", 10, isValidProvenanceCount, "required"),
    fieldSpec("evidence basis", 11, isValidEvidenceBasis, "required"),
    fieldSpec("claim evidence", 12, alwaysValid, "required"),
    fieldSpec("recalled ideas", 13, isValidRecalledIdeas),
    fieldSpec("approved", 14, alwaysValid, approvedMode),
    fieldSpec("revised", 15, isValidProvenanceRevisedValue, revisionMode),
    fieldSpec("replaces", 16, isValidProvenanceReplacesValue, revisionMode),
    fieldSpec("links", 17, isValidLinksProvenanceCount),
  ];
}

function generatedFieldSpecs(
  allowLegacyDate: boolean,
): readonly ProvenanceFieldSpec[] {
  return [
    { key: "claim evidence", order: 0, required: true, validate: () => true },
    {
      key: "read",
      order: 1,
      required: false,
      validate: (value) => {
        const parsed = parseReadField(value);
        return allowLegacyDate
          ? parsed.kind !== "malformed"
          : parsed.kind === "read-through";
      },
    },
  ];
}

function matchFieldSpec(
  segment: string,
  specs: readonly ProvenanceFieldSpec[],
): {
  readonly spec: ProvenanceFieldSpec;
  readonly value: string | null;
} | null {
  for (const spec of specs) {
    if (segment.startsWith(`${spec.key} `)) {
      return { spec, value: segment.slice(spec.key.length + 1) };
    }
    if (segment === spec.key) {
      return { spec, value: null };
    }
  }
  return null;
}

type ProvenanceScanState = {
  readonly faults: ProvenanceFault[];
  readonly fields: Map<string, string>;
  readonly seen: Set<string>;
  lastOrder: number;
  window: ParsedProvenanceWindow | null;
  counted: readonly CountedKindEntry[] | null;
  coverageGapCount: number | null;
  readThrough: number | null;
  readState: ReadThroughState | null;
  attribution: string | null;
  approvedDate: string | null;
  claimEvidence: ClaimEvidenceMap | null;
  approved: boolean;
  revision: ProvenanceRevision;
};

function recordFieldOrder(
  spec: ProvenanceFieldSpec,
  state: ProvenanceScanState,
): void {
  if (state.seen.has(spec.key)) {
    state.faults.push({
      kind: "shape-provenance-order",
      detail: `Provenance field "${spec.key}" appears more than once.`,
    });
  } else if (spec.order < state.lastOrder) {
    state.faults.push({
      kind: "shape-provenance-order",
      detail: `Provenance field "${spec.key}" is out of order.`,
    });
  }
  state.seen.add(spec.key);
  state.lastOrder = Math.max(state.lastOrder, spec.order);
}

const structuredFieldHandlers: Readonly<
  Record<string, (value: string, state: ProvenanceScanState) => boolean>
> = {
  window: (value, state) => {
    const parsed = parseProvenanceWindow(value);
    if (parsed !== null && state.window === null) state.window = parsed;
    return parsed !== null;
  },
  counted: (value, state) => {
    const parsed = parseProvenanceCounted(value);
    if (parsed !== null && state.counted === null) state.counted = parsed;
    return parsed !== null;
  },
  "coverage gaps": (value, state) => {
    const parsed = parseCoverageGapCount(value);
    if (parsed !== null && state.coverageGapCount === null) {
      state.coverageGapCount = parsed;
    }
    return parsed !== null;
  },
  "read-through": (value, state) => {
    if (!isValidProvenanceCount(value)) return false;
    if (state.readThrough === null) state.readThrough = Number(value);
    return true;
  },
  read: (value, state) => {
    const parsed = parseReadField(value);
    if (parsed.kind === "read-through" && state.readState === null) {
      state.readState = parsed.readThrough;
    }
    return parsed.kind !== "malformed";
  },
  approved: (value, state) => {
    const parsed = parseApprovedField(value);
    if (parsed !== null) {
      if (state.attribution === null) state.attribution = parsed.attribution;
      if (state.approvedDate === null) state.approvedDate = parsed.date;
    }
    return parsed !== null;
  },
};

function recordStructuredField(
  key: string,
  value: string,
  state: ProvenanceScanState,
): boolean {
  const handler = structuredFieldHandlers[key];
  return handler === undefined ? true : handler(value, state);
}

function recordFieldValue(
  spec: ProvenanceFieldSpec,
  value: string | null,
  state: ProvenanceScanState,
): void {
  if (value === null) {
    state.faults.push({
      kind: "shape-provenance-malformed",
      detail: `Provenance field "${spec.key}" is missing its value.`,
    });
    return;
  }
  if (!state.fields.has(spec.key)) {
    state.fields.set(spec.key, value);
  }
  if (spec.key === "claim evidence") {
    const parsedMap = parseClaimEvidence(value);
    if (parsedMap === null) {
      state.faults.push({
        kind: "shape-provenance-malformed",
        detail:
          'Provenance field "claim evidence" must be "none" or ascending "<n>: <entry>, <entry>" pairs joined by " | ".',
      });
    } else if (state.claimEvidence === null) {
      state.claimEvidence = parsedMap;
    }
    return;
  }
  if (!recordStructuredField(spec.key, value, state) || !spec.validate(value)) {
    state.faults.push({
      kind: "shape-provenance-malformed",
      detail: `Provenance field "${spec.key}" has a malformed value.`,
    });
  } else if (spec.key === "approved") {
    state.approved = true;
  }
}

function processProvenanceSegment(
  segment: string,
  specs: readonly ProvenanceFieldSpec[],
  state: ProvenanceScanState,
): void {
  if (
    segment.length === 0 ||
    segment.trim() !== segment ||
    segment.includes(";")
  ) {
    state.faults.push({
      kind: "shape-provenance-malformed",
      detail: 'Provenance fields must be "<key> <value>" pairs joined by "; ".',
    });
    return;
  }
  const matched = matchFieldSpec(segment, specs);
  if (matched === null) {
    state.faults.push({
      kind: "shape-provenance-unknown-field",
      detail: `Provenance field "${segment}" is not a known field for this block.`,
    });
    return;
  }
  if (matched.spec.disallowed === true) {
    state.faults.push({
      kind: "shape-provenance-unknown-field",
      detail: `Provenance field "${matched.spec.key}" is not allowed on a draft chapter.`,
    });
    return;
  }
  recordFieldOrder(matched.spec, state);
  recordFieldValue(matched.spec, matched.value, state);
}

function parseProvenanceWithSpecs(
  raw: string,
  specs: readonly ProvenanceFieldSpec[],
): ParsedProvenance {
  const state: ProvenanceScanState = {
    faults: [],
    fields: new Map<string, string>(),
    seen: new Set<string>(),
    lastOrder: -1,
    window: null,
    counted: null,
    coverageGapCount: null,
    readThrough: null,
    readState: null,
    attribution: null,
    approvedDate: null,
    claimEvidence: null,
    approved: false,
    revision: { kind: "none" },
  };
  if (raw.length === 0 || raw.trim() !== raw || hasControlCharacter(raw)) {
    state.faults.push({
      kind: "shape-provenance-malformed",
      detail:
        "Provenance fields must be a non-empty single line with no surrounding whitespace or control characters.",
    });
    return state;
  }

  for (const segment of raw.split("; ")) {
    processProvenanceSegment(segment, specs, state);
  }

  for (const spec of specs) {
    if (spec.required && !state.seen.has(spec.key)) {
      state.faults.push({
        kind: "shape-provenance-missing-field",
        detail: `Required provenance field "${spec.key}" is missing.`,
      });
    }
  }

  const parsedRevision = parseProvenanceRevisionFields({
    revisedRaw: state.fields.get("revised"),
    replacesRaw: state.fields.get("replaces"),
  });
  state.revision = parsedRevision.revision;
  state.faults.push(...parsedRevision.faults);

  return state;
}

export function parseProvenanceStemFields(
  stem: string,
): ReadonlyMap<string, string> {
  const specs = chapterFieldSpecs(false);
  const fields = new Map<string, string>();
  for (const segment of stem.split("; ")) {
    const matched = matchFieldSpec(segment, specs);
    if (matched !== null && matched.value !== null) {
      fields.set(matched.spec.key, matched.value);
    }
  }
  return fields;
}

export function parseChapterProvenance(
  raw: string,
  isDraft: boolean,
): ParsedProvenance {
  return parseProvenanceWithSpecs(raw, chapterFieldSpecs(isDraft));
}

export function parseBriefProvenance(raw: string): ParsedProvenance {
  return parseProvenanceWithSpecs(raw, generatedFieldSpecs(true));
}

export function parseComingUpProvenance(raw: string): ParsedProvenance {
  return parseProvenanceWithSpecs(raw, generatedFieldSpecs(false));
}

export function formatProvenanceStem(input: {
  readonly window: ParsedProvenanceWindow;
  readonly skippedSpan: ChapterWindowSpan | null;
  readonly counted: readonly CountedKindEntry[];
  readonly writtenEpisodes: number;
  readonly otherEpisodes: number;
  readonly reflections: number;
  readonly rememberedLater: number;
  readonly logRows?: LogRowsProvenance;
  readonly archetypeVersions?: readonly ArchetypeVersionEntry[];
  readonly coverageGaps: readonly ProvenanceCoverageGap[];
  readonly readThrough: number;
  readonly evidenceBasis: string;
}): string {
  const logRowsPart =
    input.logRows === undefined ? null : formatLogRowsProvenance(input.logRows);
  const archetypeVersionsPart =
    input.archetypeVersions === undefined
      ? null
      : formatArchetypeVersions(input.archetypeVersions);
  const parts = [
    `window ${input.window.firstLocalDate} to ${input.window.lastLocalDate} ${input.window.timeZone}`,
    ...(input.skippedSpan === null
      ? []
      : [
          `skipped ${input.skippedSpan.firstLocalDate} to ${input.skippedSpan.lastLocalDate}`,
        ]),
    `counted ${formatProvenanceCountedPart(input.counted)}`,
    `written episodes ${String(input.writtenEpisodes)}`,
    `other episodes ${String(input.otherEpisodes)}`,
    `reflections ${String(input.reflections)}`,
    ...(input.rememberedLater > 0
      ? [`remembered later ${String(input.rememberedLater)}`]
      : []),
    ...(logRowsPart === null ? [] : [logRowsPart]),
    ...(archetypeVersionsPart === null ? [] : [archetypeVersionsPart]),
    `coverage gaps ${
      input.coverageGaps.length === 0
        ? "none"
        : input.coverageGaps.map(formatProvenanceCoverageGap).join(", ")
    }`,
    `read-through ${String(input.readThrough)}`,
    `evidence basis ${input.evidenceBasis}`,
  ];
  return parts.join("; ");
}

import { ingestionStringShapes } from "../../../ingestion/rules.ts";
import { isRealIsoDay } from "../../../shared/rules.ts";
import {
  hasControlCharacter,
  parseClaimEvidence,
} from "../claim-evidence/rules.ts";
import type { ClaimEvidenceMap } from "../claim-evidence/rules.ts";
import {
  isValidAttribution,
  kindsInOrder,
  parseCountedEntry,
} from "../summary-line/rules.ts";
import type { CountedKindEntry } from "../summary-line/rules.ts";

type ProvenanceFault = {
  readonly kind:
    | "shape-provenance-malformed"
    | "shape-provenance-order"
    | "shape-provenance-unknown-field"
    | "shape-provenance-missing-field";
  readonly detail: string;
};

export type ChapterWindowSpan = {
  readonly firstLocalDate: string;
  readonly lastLocalDate: string;
};

export type ParsedProvenance = {
  readonly faults: readonly ProvenanceFault[];
  readonly claimEvidence: ClaimEvidenceMap | null;
  readonly window: ChapterWindowSpan | null;
  readonly approved: boolean;
};

type ProvenanceFieldSpec = {
  readonly key: string;
  readonly order: number;
  readonly required: boolean;
  readonly disallowed?: boolean;
  readonly validate: (value: string) => boolean;
};

const sourceNamePattern = new RegExp(ingestionStringShapes.name);
const nonNegativeIntegerPattern = /^(?:0|[1-9]\d*)$/;
const windowPattern = /^(\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2}) (\S+)$/;
const ianaTimeZonePattern = /^[A-Za-z_][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/;
const offsetTimeZonePattern = /^(?:GMT|UTC)[+-]/i;
const coverageGapRangePattern =
  /^([a-z][a-z0-9-]*) (\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})$/;
const coverageGapSingleDayPattern = /^([a-z][a-z0-9-]*) (\d{4}-\d{2}-\d{2})$/;
const evidenceBasisPattern = /^v1:sha256:[0-9a-f]{64}$/;
const recalledIdeasItemPattern = /^([^:]+): ([^/]+) \/ ([^/]+) \/ ([^/]+)$/;
const approvedPattern = /^(\d{4}-\d{2}-\d{2}) by (.+)$/;

function isNonNegativeInteger(value: string): boolean {
  if (!nonNegativeIntegerPattern.test(value)) return false;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && String(parsed) === value;
}

function isValidTimeZone(value: string): boolean {
  if (
    !ianaTimeZonePattern.test(value) ||
    offsetTimeZonePattern.test(value) ||
    hasControlCharacter(value)
  ) {
    return false;
  }
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function parseWindowValue(value: string): ChapterWindowSpan | null {
  const matched = windowPattern.exec(value);
  if (matched === null) return null;
  const first = matched[1] ?? "";
  const last = matched[2] ?? "";
  const timeZone = matched[3] ?? "";
  if (
    !isRealIsoDay(first) ||
    !isRealIsoDay(last) ||
    first > last ||
    !isValidTimeZone(timeZone)
  ) {
    return null;
  }
  return { firstLocalDate: first, lastLocalDate: last };
}

function isValidCounted(value: string): boolean {
  if (value === "none") return true;
  const parts = value.split(", ");
  const entries: CountedKindEntry[] = [];
  for (const part of parts) {
    const entry = parseCountedEntry(part);
    if (entry === null) return false;
    entries.push(entry);
  }
  return entries.length > 0 && kindsInOrder(entries);
}

function isValidCoverageGapEntry(item: string): boolean {
  const rangeMatch = coverageGapRangePattern.exec(item);
  if (rangeMatch !== null) {
    const source = rangeMatch[1] ?? "";
    const first = rangeMatch[2] ?? "";
    const last = rangeMatch[3] ?? "";
    return (
      sourceNamePattern.test(source) &&
      isRealIsoDay(first) &&
      isRealIsoDay(last) &&
      first < last
    );
  }
  const singleMatch = coverageGapSingleDayPattern.exec(item);
  if (singleMatch !== null) {
    const source = singleMatch[1] ?? "";
    const day = singleMatch[2] ?? "";
    return sourceNamePattern.test(source) && isRealIsoDay(day);
  }
  return false;
}

function isValidCoverageGaps(value: string): boolean {
  if (value === "none") return true;
  const parts = value.split(", ");
  return (
    parts.length > 0 && parts.every((part) => isValidCoverageGapEntry(part))
  );
}

function isValidEvidenceBasis(value: string): boolean {
  return evidenceBasisPattern.test(value);
}

function isValidRecalledIdeas(value: string): boolean {
  if (value.includes(";") || hasControlCharacter(value)) return false;
  const items = value.split(" | ");
  if (items.length === 0) return false;
  for (const item of items) {
    if (item.includes("|")) return false;
    const matched = recalledIdeasItemPattern.exec(item);
    if (matched === null) return false;
    const parts = [matched[1], matched[2], matched[3], matched[4]];
    if (parts.some((part) => part === undefined || part.trim().length === 0)) {
      return false;
    }
  }
  return true;
}

function isValidApproved(value: string): boolean {
  const matched = approvedPattern.exec(value);
  if (matched === null) return false;
  const date = matched[1] ?? "";
  const attribution = matched[2] ?? "";
  return isRealIsoDay(date) && isValidAttribution(attribution);
}

function isValidReservedValue(value: string): boolean {
  return (
    value.length > 0 &&
    value.trim() === value &&
    !value.includes(";") &&
    !hasControlCharacter(value)
  );
}

function chapterFieldSpecs(isDraft: boolean): readonly ProvenanceFieldSpec[] {
  return [
    { key: "window", order: 0, required: true, validate: () => true },
    {
      key: "skipped",
      order: 1,
      required: false,
      validate: isValidReservedValue,
    },
    { key: "counted", order: 2, required: true, validate: isValidCounted },
    {
      key: "written episodes",
      order: 3,
      required: true,
      validate: isNonNegativeInteger,
    },
    {
      key: "other episodes",
      order: 4,
      required: true,
      validate: isNonNegativeInteger,
    },
    {
      key: "reflections",
      order: 5,
      required: true,
      validate: isNonNegativeInteger,
    },
    {
      key: "remembered later",
      order: 6,
      required: false,
      validate: isValidReservedValue,
    },
    {
      key: "log rows",
      order: 7,
      required: false,
      validate: isValidReservedValue,
    },
    {
      key: "archetype versions",
      order: 8,
      required: false,
      validate: isValidReservedValue,
    },
    {
      key: "coverage gaps",
      order: 9,
      required: true,
      validate: isValidCoverageGaps,
    },
    {
      key: "read-through",
      order: 10,
      required: true,
      validate: isNonNegativeInteger,
    },
    {
      key: "evidence basis",
      order: 11,
      required: true,
      validate: isValidEvidenceBasis,
    },
    { key: "claim evidence", order: 12, required: true, validate: () => true },
    {
      key: "recalled ideas",
      order: 13,
      required: false,
      validate: isValidRecalledIdeas,
    },
    {
      key: "approved",
      order: 14,
      required: !isDraft,
      disallowed: isDraft,
      validate: isValidApproved,
    },
    {
      key: "revised",
      order: 15,
      required: false,
      validate: isValidReservedValue,
    },
    {
      key: "replaces",
      order: 16,
      required: false,
      validate: isValidReservedValue,
    },
    {
      key: "links",
      order: 17,
      required: false,
      validate: isValidReservedValue,
    },
  ];
}

const briefFieldSpecs: readonly ProvenanceFieldSpec[] = [
  { key: "claim evidence", order: 0, required: true, validate: () => true },
  { key: "read", order: 1, required: false, validate: isValidReservedValue },
];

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
  readonly seen: Set<string>;
  lastOrder: number;
  claimEvidence: ClaimEvidenceMap | null;
  window: ChapterWindowSpan | null;
  approved: boolean;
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
  if (spec.key === "window") {
    const parsedWindow = parseWindowValue(value);
    if (parsedWindow === null) {
      state.faults.push({
        kind: "shape-provenance-malformed",
        detail: `Provenance field "${spec.key}" has a malformed value.`,
      });
    } else {
      state.window = parsedWindow;
    }
    return;
  }
  if (spec.key === "claim evidence") {
    const parsedMap = parseClaimEvidence(value);
    if (parsedMap === null) {
      state.faults.push({
        kind: "shape-provenance-malformed",
        detail:
          'Provenance field "claim evidence" must be "none" or ascending "<n>: <entry>, <entry>" pairs joined by " | ".',
      });
    } else {
      state.claimEvidence = parsedMap;
    }
    return;
  }
  if (!spec.validate(value)) {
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
  if (raw.length === 0 || raw.trim() !== raw || hasControlCharacter(raw)) {
    return {
      faults: [
        {
          kind: "shape-provenance-malformed",
          detail:
            "Provenance fields must be a non-empty single line with no surrounding whitespace or control characters.",
        },
      ],
      claimEvidence: null,
      window: null,
      approved: false,
    };
  }

  const state: ProvenanceScanState = {
    faults: [],
    seen: new Set<string>(),
    lastOrder: -1,
    claimEvidence: null,
    window: null,
    approved: false,
  };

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

  return {
    faults: state.faults,
    claimEvidence: state.claimEvidence,
    window: state.window,
    approved: state.approved,
  };
}

export function parseChapterProvenance(
  raw: string,
  isDraft: boolean,
): ParsedProvenance {
  return parseProvenanceWithSpecs(raw, chapterFieldSpecs(isDraft));
}

export function parseBriefProvenance(raw: string): ParsedProvenance {
  return parseProvenanceWithSpecs(raw, briefFieldSpecs);
}

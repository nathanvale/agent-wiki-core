import { contactValues } from "../../src/contact-values/rules.ts";
import type { PrivacyLevel } from "../../src/note-surface/rules.ts";
import type { ApprovedChapterWindow } from "../../src/relationship/chapter-plan/rules.ts";
import {
  addLocalDays,
  isoWeekOfLocalDay,
  parseLocalDay,
} from "../../src/shared/local-day/rules.ts";

type OracleSpan =
  | {
      readonly kind: "before-first";
      readonly spanId: string;
      readonly lastLocalDate: string;
    }
  | {
      readonly kind: "approved-chapter" | "open-window";
      readonly spanId: string;
      readonly firstLocalDate: string;
      readonly lastLocalDate: string;
    };

export type OracleRow = {
  readonly id: string;
  readonly rowNumber: number;
  readonly date: string;
  readonly record: string;
  readonly kind: string;
  readonly what: string;
  readonly evidence: readonly string[];
  readonly refs: readonly string[];
  readonly level: PrivacyLevel;
};

type OracleDecisionEntry = {
  readonly decision: "confirmed" | "dismissed";
  readonly row: OracleRow;
};

type OracleBucket = {
  readonly spans: Map<string, OracleSpan>;
  readonly sightings: {
    readonly id: string;
    readonly date: string;
    readonly week: string;
    readonly spanId: string;
    readonly what: string;
    readonly evidence: readonly string[];
  }[];
};

export const oracleExcludedKinds = new Set([
  "interaction",
  "correction",
  "fact-new",
  "fact-change",
  "pattern-confirmed",
  "pattern-dismissed",
]);

const privacyRank: Readonly<Record<PrivacyLevel, number>> = {
  normal: 0,
  high: 1,
  strictest: 2,
};

function codePointOrder(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function oracleRedact(text: string): string {
  let out = text;
  for (const match of contactValues(text, { mode: "note-body" })) {
    out = out.replaceAll(match.value, `[redacted-${match.kind}]`);
  }
  return out;
}

export function oracleBuildSpans(
  approvedChapters: readonly ApprovedChapterWindow[],
  openWindow: {
    readonly firstLocalDate: string;
    readonly lastLocalDate: string;
  } | null,
): readonly OracleSpan[] {
  const bounded: Extract<OracleSpan, { readonly firstLocalDate: string }>[] =
    approvedChapters.map((ch) => ({
      kind: "approved-chapter",
      spanId: `chapter:${ch.chapterKey}:${ch.window.firstLocalDate}..${ch.window.lastLocalDate}`,
      firstLocalDate: ch.window.firstLocalDate,
      lastLocalDate: ch.window.lastLocalDate,
    }));
  if (openWindow !== null) {
    bounded.push({
      kind: "open-window",
      spanId: `open-window:${openWindow.firstLocalDate}..${openWindow.lastLocalDate}`,
      firstLocalDate: openWindow.firstLocalDate,
      lastLocalDate: openWindow.lastLocalDate,
    });
  }
  bounded.sort(
    (left, right) =>
      codePointOrder(left.firstLocalDate, right.firstLocalDate) ||
      codePointOrder(left.lastLocalDate, right.lastLocalDate) ||
      (left.kind !== right.kind
        ? left.kind === "approved-chapter"
          ? -1
          : 1
        : 0) ||
      codePointOrder(left.spanId, right.spanId),
  );
  const earliest = bounded[0];
  if (earliest === undefined) return [];
  return [
    {
      kind: "before-first",
      spanId: "before-first",
      lastLocalDate: addLocalDays(earliest.firstLocalDate, -1),
    },
    ...bounded,
  ];
}

function oracleSpanForDate(
  date: string,
  spans: readonly OracleSpan[],
): OracleSpan | null {
  for (const span of spans) {
    if (span.kind === "before-first") {
      if (date <= span.lastLocalDate) return span;
    } else if (date >= span.firstLocalDate && date <= span.lastLocalDate) {
      return span;
    }
  }
  return null;
}

function oracleSpansDisjoint(left: OracleSpan, right: OracleSpan): boolean {
  if (left.kind === "before-first") {
    return (
      right.kind !== "before-first" && left.lastLocalDate < right.firstLocalDate
    );
  }
  if (right.kind === "before-first") {
    return right.lastLocalDate < left.firstLocalDate;
  }
  return (
    left.lastLocalDate < right.firstLocalDate ||
    right.lastLocalDate < left.firstLocalDate
  );
}

function oracleHasDisjointPair(spans: readonly OracleSpan[]): boolean {
  for (let i = 0; i < spans.length; i += 1) {
    const left = spans[i];
    if (left === undefined) continue;
    for (let j = i + 1; j < spans.length; j += 1) {
      const right = spans[j];
      if (right !== undefined && oracleSpansDisjoint(left, right)) return true;
    }
  }
  return false;
}

function oracleValidateDecisionKind(input: {
  readonly row: OracleRow;
  readonly byId: ReadonlyMap<string, OracleRow>;
  readonly withdrawn: ReadonlySet<string>;
  readonly spans: readonly OracleSpan[];
}): string | null {
  let sharedKind: string | null = null;
  const citedSpans = new Map<string, OracleSpan>();
  for (const ref of input.row.refs) {
    const cited = input.byId.get(ref);
    if (
      cited === undefined ||
      input.withdrawn.has(cited.id) ||
      privacyRank[cited.level] > privacyRank[input.row.level] ||
      oracleExcludedKinds.has(cited.kind)
    ) {
      return null;
    }
    if (sharedKind !== null && cited.kind !== sharedKind) return null;
    sharedKind = cited.kind;
    const span = oracleSpanForDate(cited.date, input.spans);
    if (span === null) return null;
    citedSpans.set(span.spanId, span);
  }
  if (sharedKind === null) return null;
  return oracleHasDisjointPair([...citedSpans.values()]) ? sharedKind : null;
}

function oracleDecisionKind(kind: string): "confirmed" | "dismissed" | null {
  if (kind === "pattern-confirmed") return "confirmed";
  if (kind === "pattern-dismissed") return "dismissed";
  return null;
}

function oracleCollectDecisions(input: {
  readonly recordRows: readonly OracleRow[];
  readonly byId: ReadonlyMap<string, OracleRow>;
  readonly withdrawn: ReadonlySet<string>;
  readonly spans: readonly OracleSpan[];
}): ReadonlyMap<string, OracleDecisionEntry> {
  const decisions = new Map<string, OracleDecisionEntry>();
  for (const row of input.recordRows) {
    const decision = oracleDecisionKind(row.kind);
    if (
      decision === null ||
      input.withdrawn.has(row.id) ||
      row.refs.length === 0
    ) {
      continue;
    }
    const sharedKind = oracleValidateDecisionKind({
      row,
      byId: input.byId,
      withdrawn: input.withdrawn,
      spans: input.spans,
    });
    if (sharedKind === null) continue;
    const prev = decisions.get(sharedKind);
    if (prev === undefined || row.rowNumber > prev.row.rowNumber) {
      decisions.set(sharedKind, { decision, row });
    }
  }
  return decisions;
}

function oracleCollectBuckets(input: {
  readonly recordRows: readonly OracleRow[];
  readonly withdrawn: ReadonlySet<string>;
  readonly noteLevel: PrivacyLevel;
  readonly decisions: ReadonlyMap<string, OracleDecisionEntry>;
  readonly spans: readonly OracleSpan[];
}): ReadonlyMap<string, OracleBucket> {
  const buckets = new Map<string, OracleBucket>();
  for (const row of input.recordRows) {
    if (
      input.withdrawn.has(row.id) ||
      privacyRank[row.level] > privacyRank[input.noteLevel] ||
      oracleExcludedKinds.has(row.kind) ||
      input.decisions.has(row.kind)
    ) {
      continue;
    }
    const span = oracleSpanForDate(row.date, input.spans);
    if (span === null) continue;
    const bucket = buckets.get(row.kind) ?? {
      spans: new Map<string, OracleSpan>(),
      sightings: [],
    };
    const day = parseLocalDay(row.date);
    if (day === null) throw new Error(`Invalid local day: ${row.date}`);
    bucket.spans.set(span.spanId, span);
    bucket.sightings.push({
      id: row.id,
      date: row.date,
      week: isoWeekOfLocalDay(day).week,
      spanId: span.spanId,
      what: oracleRedact(row.what),
      evidence: row.evidence,
    });
    buckets.set(row.kind, bucket);
  }
  return buckets;
}

export function oracleDetect(input: {
  readonly recordId: string;
  readonly rows: readonly OracleRow[];
  readonly noteLevel: PrivacyLevel;
  readonly spans: readonly OracleSpan[];
}) {
  const recordRows = input.rows.filter((row) => row.record === input.recordId);
  const byId = new Map(recordRows.map((row) => [row.id, row]));
  const withdrawn = new Set<string>();
  for (const row of recordRows) {
    if (row.kind === "correction") {
      for (const ref of row.refs) withdrawn.add(ref);
    }
  }
  const decisions = oracleCollectDecisions({
    recordRows,
    byId,
    withdrawn,
    spans: input.spans,
  });
  const buckets = oracleCollectBuckets({
    recordRows,
    withdrawn,
    noteLevel: input.noteLevel,
    decisions,
    spans: input.spans,
  });
  const patternCandidates = [...buckets.entries()]
    .filter(([, bucket]) => oracleHasDisjointPair([...bucket.spans.values()]))
    .map(([kind, bucket]) => ({
      kind,
      spanCount: bucket.spans.size,
      sightings: bucket.sightings.toSorted(
        (left, right) =>
          codePointOrder(left.date, right.date) ||
          codePointOrder(left.id, right.id),
      ),
    }))
    .toSorted((left, right) => codePointOrder(left.kind, right.kind));

  const confirmedPatterns = [...decisions.entries()]
    .filter(([, entry]) => entry.decision === "confirmed")
    .map(([kind, entry]) =>
      privacyRank[entry.row.level] > privacyRank[input.noteLevel]
        ? { id: entry.row.id, date: entry.row.date, kind }
        : {
            id: entry.row.id,
            date: entry.row.date,
            kind,
            what: oracleRedact(entry.row.what),
            evidence: entry.row.evidence,
            refs: entry.row.refs,
          },
    )
    .toSorted((left, right) => codePointOrder(left.kind, right.kind));

  return { patternCandidates, confirmedPatterns };
}

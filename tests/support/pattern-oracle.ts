type OraclePrivacyLevel = "normal" | "high" | "strictest";

type OracleChapterWindow = {
  readonly chapterKey: string;
  readonly window: {
    readonly firstLocalDate: string;
    readonly lastLocalDate: string;
  };
};

const oracleIsoWeekByLocalDay: ReadonlyMap<string, string> = new Map([
  ["2025-12-30", "2026-W01"],
  ["2025-12-31", "2026-W01"],
  ["2026-01-01", "2026-W01"],
  ["2026-01-15", "2026-W03"],
  ["2026-01-20", "2026-W04"],
  ["2026-01-31", "2026-W05"],
  ["2026-02-01", "2026-W05"],
  ["2026-02-10", "2026-W07"],
  ["2026-02-15", "2026-W07"],
  ["2026-02-28", "2026-W09"],
  ["2026-03-01", "2026-W09"],
  ["2026-03-31", "2026-W14"],
  ["2026-04-01", "2026-W14"],
  ["2026-04-20", "2026-W17"],
  ["2026-04-21", "2026-W17"],
]);

const oracleEmailPattern = /\b[a-z]+\d+@example\.org\b/g;

function oracleIsoWeek(localDay: string): string {
  const week = oracleIsoWeekByLocalDay.get(localDay);
  if (week === undefined) {
    throw new Error(
      `Oracle has no ISO week for ${localDay}. Repair: add it to oracleIsoWeekByLocalDay in tests/support/pattern-oracle.ts, read from a calendar.`,
    );
  }
  return week;
}

function oracleDayBefore(localDay: string): string {
  const shifted = new Date(`${localDay}T00:00:00Z`);
  shifted.setUTCDate(shifted.getUTCDate() - 1);
  return shifted.toISOString().slice(0, 10);
}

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
  readonly level: OraclePrivacyLevel;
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

const privacyRank: Readonly<Record<OraclePrivacyLevel, number>> = {
  normal: 0,
  high: 1,
  strictest: 2,
};

function codePointOrder(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function oracleRedact(text: string): string {
  return text.replace(oracleEmailPattern, "[redacted-email]");
}

export function oracleBuildSpans(
  approvedChapters: readonly OracleChapterWindow[],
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
      lastLocalDate: oracleDayBefore(earliest.firstLocalDate),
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
  readonly noteLevel: OraclePrivacyLevel;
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
    bucket.spans.set(span.spanId, span);
    bucket.sightings.push({
      id: row.id,
      date: row.date,
      week: oracleIsoWeek(row.date),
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
  readonly noteLevel: OraclePrivacyLevel;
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

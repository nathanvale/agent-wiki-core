export type LeakValue =
  | string
  | {
      readonly label: string;
      readonly value: string;
    };

type NoLeakOptions = {
  readonly context?: string;
};

type PlainValueFormatter = (value: unknown) => string | readonly string[];

export type PlainCoverageOptions = {
  readonly omit?: readonly string[];
  readonly format?: Readonly<Record<string, PlainValueFormatter>>;
  readonly allowPlainLines?: readonly (string | RegExp)[];
  readonly allowPlainValues?: readonly string[];
  readonly context?: string;
};

type ExpectedPlainValue = {
  readonly path: string;
  readonly text: string;
  readonly isNumber: boolean;
};

type ExpectedMatchKind =
  | "number"
  | "year-month"
  | "iso-date"
  | "identifier"
  | "text";

type CollectionState = {
  readonly omitSet: ReadonlySet<string>;
  readonly formatters: Readonly<Record<string, PlainValueFormatter>>;
  readonly target: ExpectedPlainValue[];
  readonly unhandled: string[];
  readonly nonFinite: string[];
};

type MatchSpan = { readonly start: number; readonly end: number };
type ConsumedSpan = MatchSpan & { readonly path: string };
type ExpectedCandidate = {
  readonly entry: ExpectedPlainValue;
  readonly kind: ExpectedMatchKind;
  readonly spans: readonly MatchSpan[];
};

const kindPriority: Readonly<Record<ExpectedMatchKind, number>> = {
  number: 0,
  "iso-date": 1,
  "year-month": 2,
  identifier: 3,
  text: 4,
};

const numericTokenPattern = /^\d+(?:\.\d+)?$/;
const yearMonthTokenPattern = /^\d{4}-\d{2}$/;
const isoDateTokenPattern = /^\d{4}-\d{2}-\d{2}$/;
const identifierTokenPattern = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/;
const dataTokenPattern =
  /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}| UTC)|\d{4}-\d{2}-\d{2}|\d{4}-\d{2}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\b[a-z][a-z0-9-]*:[A-Za-z0-9._/@+-]+|\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b|(?<![0-9A-Za-z_:-]|\.(?=\d))\d+(?:\.\d+)?(?![0-9A-Za-z_:-]|\.\d)/g;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function redactLeakValue(value: string): string {
  const n = value.length;
  if (n <= 2) return `[redacted ${String(n)} chars]`;
  if (n <= 7) return `${value.slice(0, 1)}[redacted ${String(n - 1)} chars]`;
  return `${value.slice(0, 2)}[redacted ${String(n - 4)} chars]${value.slice(-2)}`;
}

function normalizeLeakEntry(
  entry: LeakValue,
  index: number,
): { readonly label: string; readonly value: string } {
  return typeof entry === "string"
    ? { label: `values[${String(index)}]`, value: entry }
    : entry;
}

export function expectNoLeak(
  output: string,
  values: readonly LeakValue[],
  options: NoLeakOptions = {},
): void {
  const prefix = options.context ? `${options.context}: ` : "";
  if (values.length === 0) {
    throw new Error(
      `${prefix}expectNoLeak requires at least one private value to check.`,
    );
  }
  const normalized = values.map(normalizeLeakEntry);
  for (const entry of normalized) {
    if (entry.value.length === 0) {
      throw new Error(
        `${prefix}expectNoLeak received an empty value for ${entry.label}.`,
      );
    }
  }
  const leaks = normalized.flatMap((entry) => {
    const offset = output.indexOf(entry.value);
    return offset === -1
      ? []
      : [
          `${entry.label} (${redactLeakValue(entry.value)}) at offset ${String(offset)} of ${String(output.length)} chars`,
        ];
  });
  if (leaks.length > 0) {
    throw new Error(
      `${prefix}Private value leaked into output:\n- ${leaks.join("\n- ")}`,
    );
  }
}

function numericBoundarySource(escaped: string): string {
  return `(?<![0-9A-Za-z_:-]|\\.(?=\\d))${escaped}(?![0-9A-Za-z_:-]|\\.\\d)`;
}

function findPatternSpans(
  haystack: string,
  source: string,
): readonly MatchSpan[] {
  const spans: MatchSpan[] = [];
  for (const match of haystack.matchAll(new RegExp(source, "g"))) {
    if (match[0].length > 0) {
      spans.push({ start: match.index, end: match.index + match[0].length });
    }
  }
  return spans;
}

function findTextSpans(haystack: string, needle: string): readonly MatchSpan[] {
  if (needle.length === 0) return [];
  const spans: MatchSpan[] = [];
  for (let offset = 0; offset <= haystack.length - needle.length; ) {
    const found = haystack.indexOf(needle, offset);
    if (found === -1) break;
    spans.push({ start: found, end: found + needle.length });
    offset = found + 1;
  }
  return spans;
}

function expectedMatchKind(entry: ExpectedPlainValue): ExpectedMatchKind {
  if (entry.isNumber) return "number";
  if (yearMonthTokenPattern.test(entry.text)) return "year-month";
  if (isoDateTokenPattern.test(entry.text)) return "iso-date";
  if (identifierTokenPattern.test(entry.text)) return "identifier";
  return "text";
}

function findPlainSpans(
  plain: string,
  entry: ExpectedPlainValue,
): readonly MatchSpan[] {
  const escaped = escapeRegExp(entry.text);
  const kind = expectedMatchKind(entry);
  switch (kind) {
    case "number":
      return findPatternSpans(plain, numericBoundarySource(escaped));
    case "year-month":
      return findPatternSpans(
        plain,
        `(?<![0-9A-Za-z_-])${escaped}(?![0-9A-Za-z_-])`,
      );
    case "iso-date":
      return findPatternSpans(
        plain,
        `(?<![0-9A-Za-z_-])${escaped}(?![0-9A-Za-z_T-])`,
      );
    case "identifier":
      return findPatternSpans(
        plain,
        `(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`,
      );
    case "text":
      return findTextSpans(plain, entry.text);
    default: {
      const unhandled: never = kind;
      return unhandled;
    }
  }
}

function appendFormattedValues(
  formatter: PlainValueFormatter,
  value: unknown,
  path: string,
  target: ExpectedPlainValue[],
): void {
  const formatted = formatter(value);
  for (const text of typeof formatted === "string" ? [formatted] : formatted) {
    if (text.length > 0) target.push({ path, text, isNumber: false });
  }
}

function appendScalarValue(
  value: unknown,
  path: string,
  state: CollectionState,
): boolean {
  const displayPath = path === "" ? "(root)" : path;
  if (typeof value === "string") {
    if (value.length > 0)
      state.target.push({ path, text: value, isNumber: false });
    else state.unhandled.push(`${displayPath} (empty string)`);
    return true;
  }
  if (typeof value === "number") {
    if (Number.isFinite(value))
      state.target.push({ path, text: String(value), isNumber: true });
    else state.nonFinite.push(`${displayPath} (${String(value)})`);
    return true;
  }
  if (value === null || typeof value === "boolean") {
    state.unhandled.push(
      `${displayPath} (${value === null ? "null" : "boolean"})`,
    );
    return true;
  }
  return value === undefined;
}

function collectContainerValues(
  value: unknown,
  path: string,
  state: CollectionState,
): void {
  if (Array.isArray(value)) {
    const itemPath = path === "" ? "[]" : `${path}[]`;
    if (state.omitSet.has(itemPath)) return;
    for (const item of value) collectExpectedValues(item, itemPath, state);
    return;
  }

  if (typeof value !== "object" || value === null) return;
  for (const [key, child] of Object.entries(value)) {
    const childPath = path === "" ? key : `${path}.${key}`;
    collectExpectedValues(child, childPath, state);
  }
}

function collectExpectedValues(
  value: unknown,
  path: string,
  state: CollectionState,
): void {
  if (path !== "" && state.omitSet.has(path)) return;

  const formatter = state.formatters[path];
  if (formatter !== undefined) {
    appendFormattedValues(formatter, value, path, state.target);
    return;
  }

  if (appendScalarValue(value, path, state)) return;
  collectContainerValues(value, path, state);
}

function isTokenGrounded(
  token: string,
  knownValues: readonly string[],
): boolean {
  if (numericTokenPattern.test(token)) {
    const source = numericBoundarySource(escapeRegExp(token));
    return knownValues.some(
      (known) => findPatternSpans(known, source).length > 0,
    );
  }
  if (identifierTokenPattern.test(token)) {
    const source = `(?<![A-Za-z0-9_])${escapeRegExp(token)}(?![A-Za-z0-9_])`;
    return knownValues.some(
      (known) => findPatternSpans(known, source).length > 0,
    );
  }
  return knownValues.some((known) => known === token || known.includes(token));
}

function findUngroundedLineIssues(
  line: string,
  expected: readonly ExpectedPlainValue[],
  allowedValues: readonly string[],
  knownValues: readonly string[],
): readonly string[] {
  const lineGrounded =
    expected.some((entry) => findPlainSpans(line, entry).length > 0) ||
    allowedValues.some((allowed) => line.includes(allowed));
  if (!lineGrounded) return [`ungrounded plain line "${line}"`];

  const tokens = line.match(dataTokenPattern) ?? [];
  return tokens
    .filter((token) => !isTokenGrounded(token, knownValues))
    .map(
      (token) => `plain value "${token}" is absent from JSON (in "${line}")`,
    );
}

function findUngroundedPlainIssues(
  plain: string,
  expected: readonly ExpectedPlainValue[],
  options: PlainCoverageOptions,
): readonly string[] {
  const allowedLines = options.allowPlainLines ?? [];
  const allowedValues = options.allowPlainValues ?? [];
  const knownValues = [
    ...expected.map((entry) => entry.text),
    ...allowedValues,
  ];
  const lines = plain
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const issues: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (
      line === undefined ||
      allowedLines.some((m) =>
        typeof m === "string" ? line === m : m.test(line),
      )
    ) {
      continue;
    }

    if (line.endsWith(":")) {
      const next = lines[index + 1];
      if (next === undefined || next.endsWith(":")) {
        issues.push(`orphan section header "${line}"`);
      }
      continue;
    }

    issues.push(
      ...findUngroundedLineIssues(line, expected, allowedValues, knownValues),
    );
  }
  return issues;
}

function spansOverlap(left: MatchSpan, right: MatchSpan): boolean {
  return left.start < right.end && right.start < left.end;
}

function compareCandidates(
  left: ExpectedCandidate,
  right: ExpectedCandidate,
): number {
  return (
    left.spans.length - right.spans.length ||
    right.entry.text.length - left.entry.text.length ||
    kindPriority[left.kind] - kindPriority[right.kind]
  );
}

function overlappingPaths(
  spans: readonly MatchSpan[],
  consumed: readonly ConsumedSpan[],
): readonly string[] {
  const paths = new Set<string>();
  for (const span of spans) {
    for (const taken of consumed) {
      if (spansOverlap(span, taken)) paths.add(taken.path);
    }
  }
  return [...paths];
}

type OverlapMiss = {
  readonly entry: ExpectedPlainValue;
  readonly blockers: readonly string[];
};

function formatOverlapMisses(
  misses: readonly OverlapMiss[],
  entriesByText: ReadonlyMap<string, readonly ExpectedPlainValue[]>,
  allocatedByText: ReadonlyMap<string, number>,
): readonly string[] {
  const reportedTexts = new Set<string>();
  const issues: string[] = [];
  for (const { entry, blockers } of misses) {
    const sameText = entriesByText.get(entry.text) ?? [entry];
    if (sameText.length <= 1) {
      issues.push(
        `${entry.path}=${JSON.stringify(entry.text)} had no unconsumed occurrence (overlapped by: ${blockers.join(", ")})`,
      );
      continue;
    }
    if (reportedTexts.has(entry.text)) continue;
    reportedTexts.add(entry.text);
    const found = allocatedByText.get(entry.text) ?? 0;
    const paths = sameText.map((item) => item.path).join(", ");
    issues.push(
      `${JSON.stringify(entry.text)} appeared ${String(found)} of ${String(sameText.length)} expected distinct times for: ${paths}`,
    );
  }
  return issues;
}

function findMissingExpectedIssues(
  plain: string,
  expected: readonly ExpectedPlainValue[],
): readonly string[] {
  const candidates: ExpectedCandidate[] = expected
    .map((entry) => ({
      entry,
      kind: expectedMatchKind(entry),
      spans: findPlainSpans(plain, entry),
    }))
    .sort(compareCandidates);

  const consumed: ConsumedSpan[] = [];
  const entriesByText = new Map<string, ExpectedPlainValue[]>();
  const allocatedByText = new Map<string, number>();
  const missing: string[] = [];
  const overlapMisses: OverlapMiss[] = [];

  for (const { entry, spans } of candidates) {
    const sameText = entriesByText.get(entry.text);
    if (sameText === undefined) entriesByText.set(entry.text, [entry]);
    else sameText.push(entry);

    if (spans.length === 0) {
      missing.push(`${entry.path}=${JSON.stringify(entry.text)}`);
      continue;
    }
    const freeSpan = spans.find(
      (span) => !consumed.some((taken) => spansOverlap(span, taken)),
    );
    if (freeSpan !== undefined) {
      consumed.push({ ...freeSpan, path: entry.path });
      allocatedByText.set(
        entry.text,
        (allocatedByText.get(entry.text) ?? 0) + 1,
      );
      continue;
    }
    overlapMisses.push({ entry, blockers: overlappingPaths(spans, consumed) });
  }
  return [
    ...missing,
    ...formatOverlapMisses(overlapMisses, entriesByText, allocatedByText),
  ];
}

export function expectPlainCovers(
  json: unknown,
  plain: string,
  options: PlainCoverageOptions = {},
): void {
  const prefix = options.context ? `${options.context}: ` : "";
  const expected: ExpectedPlainValue[] = [];
  const unhandled: string[] = [];
  const nonFinite: string[] = [];
  collectExpectedValues(json, "", {
    omitSet: new Set(options.omit ?? []),
    formatters: options.format ?? {},
    target: expected,
    unhandled,
    nonFinite,
  });

  if (nonFinite.length > 0) {
    throw new Error(
      `${prefix}expectPlainCovers refuses non-finite number fields:\n- ${nonFinite.join("\n- ")}\nRepair: pass finite JSON numbers, or handle the field with format or omit.`,
    );
  }

  if (unhandled.length > 0) {
    throw new Error(
      `${prefix}expectPlainCovers refuses unformatted boolean, null, or empty string fields:\n- ${unhandled.join("\n- ")}\nRepair: pass a format entry for each rendered field or add it to omit.`,
    );
  }

  if (expected.length === 0) {
    throw new Error(
      `${prefix}expectPlainCovers found no checkable JSON values.`,
    );
  }

  const missing = findMissingExpectedIssues(plain, expected);
  const extra = findUngroundedPlainIssues(plain, expected, options);
  if (missing.length === 0 && extra.length === 0) return;

  const sections = [
    ...(missing.length > 0
      ? [`Missing JSON fields in plain output:\n- ${missing.join("\n- ")}`]
      : []),
    ...(extra.length > 0
      ? [`Plain output shows values absent from JSON:\n- ${extra.join("\n- ")}`]
      : []),
  ];
  throw new Error(`${prefix}${sections.join("\n")}`);
}

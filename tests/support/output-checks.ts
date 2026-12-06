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
};

const numericTokenPattern = /^\d+(?:\.\d+)?$/;
const yearMonthTokenPattern = /^\d{4}-\d{2}$/;
const isoDateTokenPattern = /^\d{4}-\d{2}-\d{2}$/;
const identifierTokenPattern = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/;
const dataTokenPattern =
  /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}| UTC)|\d{4}-\d{2}-\d{2}|\d{4}-\d{2}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\b[a-z][a-z0-9-]*:[A-Za-z0-9._/@+-]+|\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b|(?<![0-9A-Za-z_:-])\d+(?:\.\d+)?(?![0-9A-Za-z_:-])/g;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function redactLeakValue(value: string): string {
  const length = value.length;
  if (length <= 2) return `[redacted ${String(length)} chars]`;
  if (length <= 7) {
    return `${value.slice(0, 1)}[redacted ${String(length - 1)} chars]`;
  }
  return `${value.slice(0, 2)}[redacted ${String(length - 4)} chars]${value.slice(-2)}`;
}

function normalizeLeakEntry(
  entry: LeakValue,
  index: number,
): { readonly label: string; readonly value: string } {
  if (typeof entry === "string") {
    return { label: `values[${String(index)}]`, value: entry };
  }
  return entry;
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

  const leaks: string[] = [];
  for (const entry of normalized) {
    const offset = output.indexOf(entry.value);
    if (offset !== -1) {
      leaks.push(
        `${entry.label} (${redactLeakValue(entry.value)}) at offset ${String(offset)} of ${String(output.length)} chars`,
      );
    }
  }

  if (leaks.length > 0) {
    throw new Error(
      `${prefix}Private value leaked into output:\n- ${leaks.join("\n- ")}`,
    );
  }
}

function countPatternOccurrences(haystack: string, source: string): number {
  const pattern = new RegExp(source, "g");
  return (haystack.match(pattern) ?? []).length;
}

function countTextOccurrences(haystack: string, needle: string): number {
  if (needle.length === 0) return 0;
  let count = 0;
  let offset = 0;
  while (offset <= haystack.length - needle.length) {
    const found = haystack.indexOf(needle, offset);
    if (found === -1) break;
    count += 1;
    offset = found + needle.length;
  }
  return count;
}

function textContainsNumericToken(haystack: string, token: string): boolean {
  return (
    countPatternOccurrences(
      haystack,
      `(?<![0-9A-Za-z_:-])${escapeRegExp(token)}(?![0-9A-Za-z_:-])`,
    ) > 0
  );
}

function textContainsIdentifier(haystack: string, token: string): boolean {
  return (
    countPatternOccurrences(
      haystack,
      `(?<![A-Za-z0-9_])${escapeRegExp(token)}(?![A-Za-z0-9_])`,
    ) > 0
  );
}

function expectedMatchKind(entry: ExpectedPlainValue): ExpectedMatchKind {
  if (entry.isNumber) return "number";
  if (yearMonthTokenPattern.test(entry.text)) return "year-month";
  if (isoDateTokenPattern.test(entry.text)) return "iso-date";
  if (identifierTokenPattern.test(entry.text)) return "identifier";
  return "text";
}

function countPlainOccurrences(
  plain: string,
  entry: ExpectedPlainValue,
): number {
  const escaped = escapeRegExp(entry.text);
  const kind = expectedMatchKind(entry);
  switch (kind) {
    case "number":
      return countPatternOccurrences(
        plain,
        `(?<![0-9A-Za-z_:-])${escaped}(?![0-9A-Za-z_:-])`,
      );
    case "year-month":
      return countPatternOccurrences(
        plain,
        `(?<![0-9A-Za-z_-])${escaped}(?![0-9A-Za-z_-])`,
      );
    case "iso-date":
      return countPatternOccurrences(
        plain,
        `(?<![0-9A-Za-z_-])${escaped}(?![0-9A-Za-z_T-])`,
      );
    case "identifier":
      return countPatternOccurrences(
        plain,
        `(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`,
      );
    case "text":
      return countTextOccurrences(plain, entry.text);
    default: {
      const unhandled: never = kind;
      return unhandled;
    }
  }
}

function plainContainsExpected(
  plain: string,
  entry: ExpectedPlainValue,
): boolean {
  return countPlainOccurrences(plain, entry) > 0;
}

function appendFormattedValues(
  formatter: PlainValueFormatter,
  value: unknown,
  path: string,
  target: ExpectedPlainValue[],
): void {
  const formatted = formatter(value);
  const items = typeof formatted === "string" ? [formatted] : formatted;
  for (const text of items) {
    if (text.length > 0) {
      target.push({ path, text, isNumber: false });
    }
  }
}

function appendScalarValue(
  value: unknown,
  path: string,
  state: CollectionState,
): boolean {
  if (typeof value === "string") {
    if (value.length > 0) {
      state.target.push({ path, text: value, isNumber: false });
    }
    return true;
  }
  if (typeof value === "number") {
    if (Number.isFinite(value)) {
      state.target.push({ path, text: String(value), isNumber: true });
    }
    return true;
  }
  if (value === null || typeof value === "boolean") {
    const displayPath = path === "" ? "(root)" : path;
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

function isAllowedPlainLine(
  line: string,
  allowed: readonly (string | RegExp)[],
): boolean {
  return allowed.some((matcher) =>
    typeof matcher === "string" ? line === matcher : matcher.test(line),
  );
}

function isTokenGrounded(
  token: string,
  knownValues: readonly string[],
): boolean {
  if (numericTokenPattern.test(token)) {
    return knownValues.some((known) => textContainsNumericToken(known, token));
  }
  if (identifierTokenPattern.test(token)) {
    return knownValues.some((known) => textContainsIdentifier(known, token));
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
    expected.some((entry) => plainContainsExpected(line, entry)) ||
    allowedValues.some((allowed) => line.includes(allowed));
  if (!lineGrounded) {
    return [`ungrounded plain line "${line}"`];
  }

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
    if (line === undefined || isAllowedPlainLine(line, allowedLines)) continue;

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

function findMissingExpectedIssues(
  plain: string,
  expected: readonly ExpectedPlainValue[],
): readonly string[] {
  const groups = new Map<string, ExpectedPlainValue[]>();
  for (const entry of expected) {
    const key = `${expectedMatchKind(entry)}\0${entry.text}`;
    const existing = groups.get(key);
    if (existing === undefined) {
      groups.set(key, [entry]);
    } else {
      existing.push(entry);
    }
  }

  const missing: string[] = [];
  for (const entries of groups.values()) {
    const first = entries[0];
    if (first === undefined) continue;
    const found = countPlainOccurrences(plain, first);
    if (found >= entries.length) continue;
    if (found === 0) {
      for (const entry of entries) {
        missing.push(`${entry.path}=${JSON.stringify(entry.text)}`);
      }
      continue;
    }
    const paths = entries.map((entry) => entry.path).join(", ");
    missing.push(
      `${JSON.stringify(first.text)} appeared ${String(found)} of ${String(entries.length)} expected times for: ${paths}`,
    );
  }
  return missing;
}

export function expectPlainCovers(
  json: unknown,
  plain: string,
  options: PlainCoverageOptions = {},
): void {
  const prefix = options.context ? `${options.context}: ` : "";
  const expected: ExpectedPlainValue[] = [];
  const unhandled: string[] = [];
  collectExpectedValues(json, "", {
    omitSet: new Set(options.omit ?? []),
    formatters: options.format ?? {},
    target: expected,
    unhandled,
  });

  if (unhandled.length > 0) {
    throw new Error(
      `${prefix}expectPlainCovers refuses unformatted boolean or null fields:\n- ${unhandled.join("\n- ")}\nRepair: pass a format entry for each rendered field or add it to omit.`,
    );
  }

  if (expected.length === 0) {
    throw new Error(
      `${prefix}expectPlainCovers found no checkable JSON values.`,
    );
  }

  const missing = findMissingExpectedIssues(plain, expected);

  const extra = findUngroundedPlainIssues(plain, expected, options);

  if (missing.length > 0 || extra.length > 0) {
    const sections: string[] = [];
    if (missing.length > 0) {
      sections.push(
        `Missing JSON fields in plain output:\n- ${missing.join("\n- ")}`,
      );
    }
    if (extra.length > 0) {
      sections.push(
        `Plain output shows values absent from JSON:\n- ${extra.join("\n- ")}`,
      );
    }
    throw new Error(`${prefix}${sections.join("\n")}`);
  }
}

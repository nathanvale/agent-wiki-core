import { textOrder } from "../../../shared/text/rules.ts";
import { localDayOf } from "../../../shared/local-day/rules.ts";

const yamlReservedWords: ReadonlySet<string> = new Set([
  "yes",
  "no",
  "on",
  "off",
  "y",
  "n",
  "true",
  "false",
  "null",
]);

function isPlainToken(value: string): boolean {
  return (
    /^[a-z][a-z0-9_-]*$/i.test(value) &&
    !yamlReservedWords.has(value.toLowerCase())
  );
}

export function formatFlowItem(value: string): string {
  return isPlainToken(value) ? value : JSON.stringify(value);
}

export function formatHeaderKey(key: string): string {
  return isPlainToken(key) ? key : JSON.stringify(key);
}

function formatNumberValue(value: number): string {
  if (Number.isNaN(value)) return ".nan";
  if (value === Number.POSITIVE_INFINITY) return ".inf";
  if (value === Number.NEGATIVE_INFINITY) return "-.inf";
  return String(value);
}

function formatCollectionValue(
  value: object,
  seen: ReadonlySet<object>,
): string {
  if (seen.has(value)) return "null";
  const nextSeen = new Set<object>(seen);
  nextSeen.add(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => formatHeaderValueWithSeen(item, nextSeen)).join(", ")}]`;
  }
  const pairs = Object.entries(value).flatMap(([key, entryValue]) =>
    entryValue === undefined
      ? []
      : [
          `${formatHeaderKey(key)}: ${formatHeaderValueWithSeen(entryValue, nextSeen)}`,
        ],
  );
  return `{${pairs.join(", ")}}`;
}

function formatHeaderValueWithSeen(
  value: unknown,
  seen: ReadonlySet<object>,
): string {
  if (typeof value === "string") {
    return isPlainToken(value) ? value : JSON.stringify(value);
  }
  if (value instanceof Date) {
    return JSON.stringify(localDayOf(value, "UTC"));
  }
  if (typeof value === "number") {
    return formatNumberValue(value);
  }
  if (typeof value === "boolean") {
    return String(value);
  }
  if (value === null) {
    return "null";
  }
  if (typeof value === "object") {
    return formatCollectionValue(value, seen);
  }
  return JSON.stringify(value);
}

export function formatHeaderValue(value: unknown): string {
  return formatHeaderValueWithSeen(value, new Set<object>());
}

export function otherHeaderKeys(
  rendered: Map<string, string>,
  headerFields: Readonly<Record<string, unknown>>,
  fixedSet: ReadonlySet<string>,
  omitTitle: boolean,
): readonly string[] {
  const extraKeys: string[] = [];
  for (const [key, value] of Object.entries(headerFields)) {
    if (
      (key === "title" && omitTitle) ||
      (key === "variant" && !fixedSet.has("variant")) ||
      rendered.has(key)
    ) {
      continue;
    }
    if (value === null || value === undefined) continue;
    rendered.set(key, formatHeaderValue(value));
    if (!fixedSet.has(key)) extraKeys.push(key);
  }
  return extraKeys.toSorted(textOrder);
}

export function hasHeaderValue(
  headerFields: Readonly<Record<string, unknown>>,
  key: string,
): boolean {
  return (
    Object.hasOwn(headerFields, key) &&
    headerFields[key] !== null &&
    headerFields[key] !== undefined
  );
}

export function renderFiledContent(
  headerLines: readonly string[],
  body: string,
): string {
  const cleanedBody = body.replace(/^\n+/, "").replace(/\n+$/, "");
  if (cleanedBody === "") {
    return `${headerLines.join("\n")}\n`;
  }
  return `${headerLines.join("\n")}\n\n${cleanedBody}\n`;
}

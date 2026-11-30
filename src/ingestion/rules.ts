const nameShape = "[a-z][a-z0-9-]*";
const visibleCharacter = "[^\\x00-\\x20\\x7f-\\x9f]";
const visibleOrSpace = "[^\\x00-\\x1f\\x7f-\\x9f]";
const referenceShape = `${visibleCharacter}+`;
const idShape = `^${visibleCharacter}(?:${visibleOrSpace}*${visibleCharacter})?$`;
const leapDay =
  "(?:[0-9]{2}(?:0[48]|[2468][048]|[13579][26])|(?:[02468][048]|[13579][26])00)-02-29";
const regularDay =
  "[0-9]{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12][0-9]|3[01])|(?:0[469]|11)-(?:0[1-9]|[12][0-9]|30)|02-(?:0[1-9]|1[0-9]|2[0-8]))";
const localDate = `(?:${leapDay}|${regularDay})`;
const timeWithSeconds =
  "(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](?:[.][0-9]{1,3})?";
const offset = "(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])";

export const ingestionStringShapes = {
  name: `^${nameShape}$`,
  reference: `^${referenceShape}$`,
  locator: `^${nameShape}:${referenceShape}$`,
  recordId: idShape,
  itemId: idShape,
  instant: `^${localDate}T${timeWithSeconds}${offset}$`,
  localDate: `^${localDate}$`,
} as const;

export const ingestionLimits = {
  items: 5000,
  textCharacters: 2000,
} as const;

type TextRule = false | { readonly maxCharacters: number };

export type IngestionDeclarations = {
  readonly sources: Readonly<
    Record<string, { readonly channels: readonly string[] }>
  >;
  readonly kinds: Readonly<Record<string, { readonly text: TextRule }>>;
  readonly families: readonly string[];
};

const namePattern = new RegExp(ingestionStringShapes.name);

function namedEntries(value: unknown): readonly [string, unknown][] {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.entries(value)
    : [];
}

function isName(value: unknown): boolean {
  return typeof value === "string" && namePattern.test(value);
}

function fieldOf(value: unknown, key: string): unknown {
  return new Map(namedEntries(value)).get(key) ?? null;
}

function isFamilyName(value: unknown): boolean {
  return typeof value === "string" && value !== "" && value.trim() === value;
}

function isSourceDeclaration(value: unknown): boolean {
  const channels = fieldOf(value, "channels");
  return (
    Array.isArray(channels) && channels.every((channel) => isName(channel))
  );
}

function isTextRule(value: unknown): boolean {
  const text = fieldOf(value, "text");
  if (text === false) return true;
  const limit = fieldOf(text, "maxCharacters");
  return (
    typeof limit === "number" &&
    Number.isInteger(limit) &&
    limit >= 1 &&
    limit <= ingestionLimits.textCharacters
  );
}

function sourcesFault(sources: unknown): string | null {
  const entries = namedEntries(sources);
  if (entries.length === 0) return "no source is declared";
  if (entries.some(([name]) => !isName(name)))
    return "a source name is outside the name shape";
  if (entries.some(([, source]) => !isSourceDeclaration(source)))
    return "a source's channel list is missing or holds a name outside the name shape";
  return null;
}

function kindsFault(kinds: unknown): string | null {
  const entries = namedEntries(kinds);
  if (entries.length === 0) return "no item kind is declared";
  if (entries.some(([name]) => !isName(name)))
    return "an item kind name is outside the name shape";
  if (entries.some(([, kind]) => !isTextRule(kind)))
    return `an item kind's text rule is not false or a whole-number limit from 1 to ${String(ingestionLimits.textCharacters)}`;
  return null;
}

function familiesFault(families: unknown): string | null {
  if (!Array.isArray(families) || families.length === 0)
    return "no family is enabled";
  if (!families.every((family) => isFamilyName(family)))
    return "an enabled family name is blank or has a space at either end";
  return null;
}

export function assertIngestionDeclarations(declarations: unknown): void {
  const fault =
    sourcesFault(fieldOf(declarations, "sources")) ??
    kindsFault(fieldOf(declarations, "kinds")) ??
    familiesFault(fieldOf(declarations, "families"));
  if (fault !== null)
    throw new Error(
      `Invalid ingestion declarations: ${fault}. Repair: declare at least one source, item kind and enabled family, with names of lower-case letters, digits and hyphens that start with a letter.`,
    );
}

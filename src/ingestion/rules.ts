import { refusalLine } from "../shared/refusal-line.ts";
const nameShape = "[a-z][a-z0-9-]*";
const surrogatePair = "[\\ud800-\\udbff][\\udc00-\\udfff]";
const visibleCharacter = `(?:[^\\x00-\\x20\\x7f-\\x9f\\ud800-\\udfff]|${surrogatePair})`;
const visibleOrSpace = `(?:[^\\x00-\\x1f\\x7f-\\x9f\\ud800-\\udfff]|${surrogatePair})`;
const scalarCharacter = `(?:[^\\ud800-\\udfff]|${surrogatePair})`;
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
  partyKey: "^pk1_[0-9a-f]{64}$",
  originKey: "^ok1_[0-9a-f]{64}$",
  itemId: idShape,
  family: idShape,
  text: `^${scalarCharacter}*$`,
  instant: `^${localDate}T${timeWithSeconds}${offset}$`,
  localDate: `^${localDate}$`,
} as const;

export const ingestionLimits = {
  items: 5000,
  textCharacters: 2000,
} as const;

type TextRule = false | { readonly maxCharacters: number };

type KindDeclaration = {
  readonly text: TextRule;
  readonly consent?: "required";
  readonly holds?: "strictest";
  readonly undated?: true;
};

type SourceCountName = {
  readonly one: string;
  readonly many: string;
};

type SourceLocatorDeclaration = {
  readonly identity: "source-id" | "content";
  readonly versions: readonly [number, ...number[]];
};

type SourceDeclaration = {
  readonly channels: readonly string[];
  readonly countName?: SourceCountName;
  readonly locator?: SourceLocatorDeclaration;
  readonly scheduled?: true;
};

export type IngestionDeclarations = {
  readonly sources: Readonly<Record<string, SourceDeclaration>>;
  readonly kinds: Readonly<Record<string, KindDeclaration>>;
  readonly families: readonly string[];
  readonly ownWordsSource?: string;
};

const namePattern = new RegExp(ingestionStringShapes.name);
const countNameWordPattern = /^[a-z]+(?: [a-z]+){0,2}$/;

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

export function isCountNameWord(value: unknown): boolean {
  return typeof value === "string" && countNameWordPattern.test(value);
}

function isCountName(value: unknown): boolean {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const entries = Object.entries(value);
  if (entries.length !== 2) return false;
  const fields = new Map(entries);
  return (
    fields.has("one") &&
    fields.has("many") &&
    isCountNameWord(fields.get("one")) &&
    isCountNameWord(fields.get("many"))
  );
}

function isSourceLocator(value: unknown): boolean {
  const entries = namedEntries(value);
  if (entries.length !== 2) return false;
  const fields = new Map(entries);
  const identity = fields.get("identity");
  if (identity !== "source-id" && identity !== "content") return false;
  const versions = fields.get("versions");
  if (!Array.isArray(versions) || versions.length === 0) return false;
  const seen = new Set<number>();
  for (const version of versions) {
    if (
      typeof version !== "number" ||
      !Number.isSafeInteger(version) ||
      version < 1 ||
      seen.has(version)
    ) {
      return false;
    }
    seen.add(version);
  }
  return true;
}

function sourceFault(value: unknown): string | null {
  const entries = new Map(namedEntries(value));
  const channels = entries.get("channels");
  if (
    !Array.isArray(channels) ||
    !channels.every((channel) => isName(channel))
  ) {
    return "a source's channel list is missing or holds a name outside the name shape";
  }
  if (entries.has("countName")) {
    const countName = entries.get("countName");
    if (countName !== undefined && !isCountName(countName)) {
      return "a source's countName must be { one, many } with one to three lower-case words each";
    }
  }
  if (entries.has("locator")) {
    const locator = entries.get("locator");
    if (locator !== undefined && !isSourceLocator(locator)) {
      return 'a source\'s locator must be { identity, versions } with identity "source-id" or "content" and a non-empty list of unique positive whole-number versions';
    }
  }
  if (entries.has("scheduled")) {
    const scheduled = entries.get("scheduled");
    if (scheduled !== undefined && scheduled !== true) {
      return "a source's scheduled flag must be true when set";
    }
  }
  return null;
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
  for (const [, source] of entries) {
    const fault = sourceFault(source);
    if (fault !== null) return fault;
  }
  return null;
}

function isKindConsentRule(value: unknown): boolean {
  const entries = new Map(namedEntries(value));
  if (!entries.has("consent")) return true;
  const consent = entries.get("consent");
  return consent === undefined || consent === "required";
}

function isKindHoldsRule(value: unknown): boolean {
  const entries = new Map(namedEntries(value));
  if (!entries.has("holds")) return true;
  const holds = entries.get("holds");
  return holds === undefined || holds === "strictest";
}

function isKindUndatedRule(value: unknown): boolean {
  const entries = new Map(namedEntries(value));
  if (!entries.has("undated")) return true;
  const undated = entries.get("undated");
  return undated === undefined || undated === true;
}

function kindsFault(kinds: unknown): string | null {
  const entries = namedEntries(kinds);
  if (entries.length === 0) return "no item kind is declared";
  if (entries.some(([name]) => !isName(name)))
    return "an item kind name is outside the name shape";
  if (entries.some(([, kind]) => !isTextRule(kind)))
    return `an item kind's text rule is not false or a whole-number limit from 1 to ${String(ingestionLimits.textCharacters)}`;
  if (entries.some(([, kind]) => !isKindConsentRule(kind)))
    return 'an item kind\'s consent rule must be "required" when set';
  if (entries.some(([, kind]) => !isKindHoldsRule(kind)))
    return 'an item kind\'s holds rule must be "strictest" when set';
  if (entries.some(([, kind]) => !isKindUndatedRule(kind)))
    return "an item kind's undated flag must be true when set";
  return null;
}

function familiesFault(families: unknown): string | null {
  if (!Array.isArray(families) || families.length === 0)
    return "no family is enabled";
  if (!families.every((family) => isFamilyName(family)))
    return "an enabled family name is blank or has a space at either end";
  return null;
}

function ownWordsSourceFault(
  declarations: unknown,
  sources: unknown,
): string | null {
  const entries = new Map(namedEntries(declarations));
  if (!entries.has("ownWordsSource")) return null;
  const ownWordsSource = entries.get("ownWordsSource");
  if (ownWordsSource === undefined) return null;
  if (typeof ownWordsSource !== "string" || !isName(ownWordsSource)) {
    return "ownWordsSource is outside the name shape";
  }
  const declaredSources = new Map(namedEntries(sources));
  if (!declaredSources.has(ownWordsSource)) {
    return `ownWordsSource "${ownWordsSource}" is not declared in sources`;
  }
  if (fieldOf(declaredSources.get(ownWordsSource), "scheduled") === true) {
    return "ownWordsSource cannot name a scheduled source";
  }
  return null;
}

export function assertIngestionDeclarations(declarations: unknown): void {
  const sources = fieldOf(declarations, "sources");
  const fault =
    sourcesFault(sources) ??
    kindsFault(fieldOf(declarations, "kinds")) ??
    familiesFault(fieldOf(declarations, "families")) ??
    ownWordsSourceFault(declarations, sources);
  if (fault !== null)
    throw new Error(
      refusalLine({
        problem: `Invalid ingestion declarations: ${fault}.`,
        repair:
          'declare at least one source, item kind and enabled family, with names of lower-case letters, digits and hyphens that start with a letter, any countName as { one, many } of one to three lower-case words, any locator as { identity, versions } with unique positive whole numbers, any source scheduled as true, any kind consent as "required", any kind holds as "strictest", any kind undated as true, and any ownWordsSource naming a declared non-scheduled source.',
      }),
    );
}

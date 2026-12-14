import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type {
  BatchFinding,
  IngestionDeclarations,
} from "agent-wiki-core/ingestion";
import { compareCodeUnits } from "./files.ts";
import { parseJson } from "./json.ts";
import { root } from "./wiki.ts";

export const ingestionExamplesFolder = join(root, "examples/ingestion");
export const releasedSchemasFolder = join(
  root,
  "tests/fixtures/ingestion/released-schemas",
);
export const validFixtureFingerprintsFile = join(
  root,
  "tests/fixtures/ingestion/valid-fixture-fingerprints.json",
);

export const exampleDeclarationsOracle: IngestionDeclarations = {
  sources: {
    chat: {
      channels: ["direct", "group"],
      countName: { one: "text", many: "texts" },
    },
    mail: {
      channels: ["inbox"],
      countName: { one: "email", many: "emails" },
    },
    reflection: { channels: [] },
  },
  kinds: {
    interaction: { text: false },
    "own-words": { text: { maxCharacters: 2000 } },
  },
  families: ["person", "research"],
  ownWordsSource: "reflection",
};

export const fictionalPhone = "0491 570 110";
export const fictionalEmail = "ada@example.com";

type Draft = Readonly<Record<string, unknown>>;

export function chatItem(id: string, overrides: Draft = {}): Draft {
  return {
    id,
    kind: "interaction",
    record: "person_ada_example",
    locator: `chat:${id}`,
    occurred: "2026-11-02T09:00:00+11:00",
    channel: "direct",
    ...overrides,
  };
}

export function chatBatch(
  items: readonly Draft[] = [chatItem("message-1")],
  overrides: Draft = {},
): Draft {
  return {
    version: 1,
    source: "chat",
    window: {
      from: "2026-11-01T00:00:00+11:00",
      through: "2026-11-08T00:00:00+11:00",
    },
    records: ["person_ada_example"],
    items,
    ...overrides,
  };
}

export function ownWordsBatch(text: string, overrides: Draft = {}): Draft {
  return {
    version: 1,
    source: "reflection",
    window: { from: "2026-11-01T00:00:00Z", through: "2026-11-02T00:00:00Z" },
    records: ["person_ada_example"],
    items: [
      {
        id: "reflection-c3",
        kind: "own-words",
        record: "person_ada_example",
        locator: "reflection:reflection-c3",
        occurred: "2026-11-01T10:00:00Z",
        text,
        ...overrides,
      },
    ],
  };
}

type FixtureGroup = "valid" | "invalid";

export function fixtureNames(group: FixtureGroup): string[] {
  return readdirSync(join(ingestionExamplesFolder, group)).sort(
    compareCodeUnits,
  );
}

export function readFixture(group: FixtureGroup, name: string): unknown {
  return parseJson(
    readFileSync(join(ingestionExamplesFolder, group, name), "utf8"),
    name,
  );
}

export function positionsAndKinds(findings: readonly BatchFinding[]): string[] {
  return findings
    .map((finding) => `${finding.position} ${finding.kind}`)
    .sort(compareCodeUnits);
}

function plainFields(value: object): [string, unknown][] {
  return Object.entries(value);
}

function canonicalJson(value: unknown): string {
  if (typeof value === "number" && !Number.isFinite(value))
    throw new Error("RFC 8785 canonical JSON has no form for this number.");
  if (
    value === null ||
    typeof value === "boolean" ||
    typeof value === "number" ||
    typeof value === "string"
  )
    return JSON.stringify(value);
  if (Array.isArray(value)) {
    const members: unknown[] = value;
    return `[${members.map((member) => canonicalJson(member)).join(",")}]`;
  }
  if (typeof value !== "object")
    throw new Error("RFC 8785 canonical JSON holds only JSON values.");
  const fields = plainFields(value).sort(([left], [right]) =>
    compareCodeUnits(left, right),
  );
  return `{${fields.map(([key, field]) => `${JSON.stringify(key)}:${canonicalJson(field)}`).join(",")}}`;
}

export function fixturesIn(folder: string): [string, unknown][] {
  return readdirSync(folder)
    .sort(compareCodeUnits)
    .map((name) => [
      name,
      parseJson(readFileSync(join(folder, name), "utf8"), name),
    ]);
}

export function fixtureFingerprints(folder: string): Record<string, string> {
  return Object.fromEntries(
    fixturesIn(folder).map(([name, fixture]) => [
      name,
      createHash("sha256").update(canonicalJson(fixture)).digest("hex"),
    ]),
  );
}

export function fingerprintFindings(
  recorded: Readonly<Record<string, unknown>>,
  live: Readonly<Record<string, string>>,
): string[] {
  return Object.entries(recorded).flatMap(([name, fingerprint]) => {
    if (!Object.hasOwn(live, name)) return [`${name}: removed`];
    return live[name] === fingerprint ? [] : [`${name}: changed`];
  });
}

function schemaFields(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};
}

function stringList(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

const exactKeywords = ["type", "const", "enum", "pattern", "format"] as const;
const ceilingKeywords = ["maxLength", "maxItems", "maximum"] as const;
const floorKeywords = ["minLength", "minItems", "minimum"] as const;

function keywordNarrowings(
  kept: Readonly<Record<string, unknown>>,
  current: Readonly<Record<string, unknown>>,
  at: string,
): string[] {
  const changed = exactKeywords.filter(
    (keyword) =>
      Object.hasOwn(current, keyword) &&
      !isDeepStrictEqual(kept[keyword], current[keyword]),
  );
  const lowered = ceilingKeywords.filter((keyword) => {
    const now = current[keyword];
    if (typeof now !== "number") return false;
    const before = kept[keyword];
    return typeof before !== "number" || now < before;
  });
  const raised = floorKeywords.filter((keyword) => {
    const now = current[keyword];
    if (typeof now !== "number") return false;
    const before = kept[keyword];
    return typeof before !== "number" || now > before;
  });
  return [...changed, ...lowered, ...raised].map(
    (keyword) => `${at}: ${keyword} narrowed`,
  );
}

function propertyNarrowings(
  kept: Readonly<Record<string, unknown>>,
  current: Readonly<Record<string, unknown>>,
  at: string,
): string[] {
  const keptProperties = schemaFields(kept["properties"]);
  const currentProperties = schemaFields(current["properties"]);
  const keptRequired = stringList(kept["required"]);
  const added = stringList(current["required"])
    .filter((name) => !keptRequired.includes(name))
    .map((name) => `${at}: requires ${String(name)}`);
  const properties = Object.keys(keptProperties).flatMap((name) =>
    Object.hasOwn(currentProperties, name)
      ? schemaNarrowings(
          keptProperties[name],
          currentProperties[name],
          `${at}.${name}`,
        )
      : [`${at}.${name}: removed`],
  );
  return [...added, ...properties];
}

const unionBranchKeywords = ["oneOf", "anyOf"] as const;

function branchDiscriminatorOf(branch: unknown): string | number | undefined {
  const properties = schemaFields(schemaFields(branch)["properties"]);
  const kindSchema = schemaFields(properties["kind"]);
  const value = Object.hasOwn(kindSchema, "const")
    ? kindSchema["const"]
    : undefined;
  return typeof value === "string" || typeof value === "number"
    ? value
    : undefined;
}

function unionNarrowings(
  kept: Readonly<Record<string, unknown>>,
  current: Readonly<Record<string, unknown>>,
  at: string,
): string[] {
  return unionBranchKeywords.flatMap((keyword) => {
    if (!Object.hasOwn(kept, keyword)) return [];
    const keptBranches = stringList(kept[keyword]);
    const currentBranches: readonly unknown[] | null = Array.isArray(
      current[keyword],
    )
      ? stringList(current[keyword])
      : null;
    return keptBranches.flatMap((keptBranch, index) => {
      const discriminator = branchDiscriminatorOf(keptBranch);
      const label =
        discriminator === undefined ? String(index) : String(discriminator);
      const branchAt = `${at}.${keyword}[${label}]`;
      if (currentBranches === null) return [`${branchAt}: removed`];
      if (discriminator !== undefined) {
        const matched = currentBranches.find((candidate) =>
          isDeepStrictEqual(branchDiscriminatorOf(candidate), discriminator),
        );
        return matched === undefined
          ? [`${branchAt}: removed`]
          : schemaNarrowings(keptBranch, matched, branchAt);
      }
      if (
        currentBranches.some(
          (candidate) =>
            schemaNarrowings(keptBranch, candidate, branchAt).length === 0,
        )
      ) {
        return [];
      }
      const fallback = currentBranches[index];
      return fallback === undefined
        ? [`${branchAt}: removed`]
        : schemaNarrowings(keptBranch, fallback, branchAt);
    });
  });
}

export function schemaNarrowings(
  kept: unknown,
  current: unknown,
  at = "$",
): string[] {
  const keptFields = schemaFields(kept);
  const currentFields = schemaFields(current);
  const items = Object.hasOwn(keptFields, "items")
    ? schemaNarrowings(keptFields["items"], currentFields["items"], `${at}[]`)
    : [];
  return [
    ...keywordNarrowings(keptFields, currentFields, at),
    ...propertyNarrowings(keptFields, currentFields, at),
    ...items,
    ...unionNarrowings(keptFields, currentFields, at),
  ];
}

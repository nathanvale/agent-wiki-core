import { describe, expect, expectTypeOf, test } from "bun:test";
import {
  cpSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020";
import { checkBatch } from "agent-wiki-core/ingestion";
import type {
  BatchV1,
  IngestedItemV1,
  IngestionDeclarations,
} from "agent-wiki-core/ingestion";
import type { z } from "zod";
import {
  batchJsonSchemaFile,
  generatedBatchJsonSchema,
} from "../scripts/generate-batch-json-schema.ts";
import type { batchV1Schema } from "../src/ingestion/batch/rules.ts";
import { compareCodeUnits } from "./support/files.ts";
import { parserOnlyCases } from "./support/ingestion-cases.ts";
import {
  chatBatch,
  chatItem,
  exampleDeclarationsOracle,
  fictionalPhone,
  fingerprintFindings,
  fixtureFingerprints,
  fixtureNames,
  fixturesIn,
  ingestionExamplesFolder,
  positionsAndKinds,
  readFixture,
  releasedSchemasFolder,
  schemaNarrowings,
  validFixtureFingerprintsFile,
} from "./support/ingestion.ts";
import { parseJson, parseJsonRecord } from "./support/json.ts";
import { testFolder } from "./support/test-folder.ts";
import { root } from "./support/wiki.ts";

type InferredBatch = z.infer<typeof batchV1Schema>;

const batchJsonSchemaIdOracle =
  "urn:agent-wiki-core:ingestion-batch:version-1:addition-5";

const committedSchemaText = readFileSync(
  join(root, batchJsonSchemaFile),
  "utf8",
);
const committedSchema = parseJsonRecord(
  committedSchemaText,
  batchJsonSchemaFile,
);
const schemaAccepts = new Ajv2020({ strict: true }).compile(committedSchema);

function passesCheckBatch(
  raw: unknown,
  declarations: IngestionDeclarations = exampleDeclarationsOracle,
): boolean {
  return checkBatch(raw, declarations).ok;
}

const validFixturesFolder = join(ingestionExamplesFolder, "valid");
const recordedValidFixtures = parseJsonRecord(
  readFileSync(validFixtureFingerprintsFile, "utf8"),
  "valid-fixture-fingerprints.json",
);

function validFixtureFindings(folder: string): string[] {
  return [
    ...fingerprintFindings(recordedValidFixtures, fixtureFingerprints(folder)),
    ...fixturesIn(folder).flatMap(([name, fixture]) => [
      ...(passesCheckBatch(fixture) ? [] : [`${name}: refused by checkBatch`]),
      ...(schemaAccepts(fixture)
        ? []
        : [`${name}: refused by the JSON Schema`]),
    ]),
  ];
}

function objectNodes(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.flatMap((item) => objectNodes(item));
  if (typeof value !== "object" || value === null) return [];
  const node = Object.fromEntries(Object.entries(value));
  const nested = Object.values(node).flatMap((child) => objectNodes(child));
  return node["type"] === "object" ? [node, ...nested] : nested;
}

describe("spec A check 2: valid fixtures and the inferred types", () => {
  test("BatchV1 and IngestedItemV1 are exactly z.infer of the base schema", () => {
    expectTypeOf<BatchV1>().toEqualTypeOf<InferredBatch>();
    expectTypeOf<IngestedItemV1>().toEqualTypeOf<
      InferredBatch["items"][number]
    >();
  });

  test("every shipped valid fixture passes checkBatch with the example declarations", () => {
    for (const name of fixtureNames("valid"))
      expect([name, passesCheckBatch(readFixture("valid", name))]).toEqual([
        name,
        true,
      ]);
    expect(
      JSON.stringify(readFixture("valid", "reflection-own-words.json")),
    ).toContain('"refersTo":');
  });

  test("a batch with an empty items list is valid", () => {
    expect(passesCheckBatch(chatBatch([]))).toBe(true);
  });

  test("the shipped declarations file holds the example declarations", () => {
    expect(
      parseJson(
        readFileSync(
          join(ingestionExamplesFolder, "declarations.json"),
          "utf8",
        ),
        "declarations.json",
      ),
    ).toEqual(exampleDeclarationsOracle);
  });
});

describe("spec A one fault, one finding: a contact value hides no other finding", () => {
  const unspacedPhone = fictionalPhone.replaceAll(" ", "");

  const cases: readonly (readonly [string, unknown, readonly string[]])[] = [
    [
      "two items with that ID",
      chatBatch([
        chatItem(unspacedPhone, { locator: "chat:message-1" }),
        chatItem(unspacedPhone, { locator: "chat:message-2" }),
      ]),
      [
        "items.0.id contact-value",
        "items.1.id contact-value",
        "items.1.id duplicate-id",
      ],
    ],
    [
      "records holding it twice",
      chatBatch([], { records: [unspacedPhone, unspacedPhone] }),
      [
        "records.0 contact-value",
        "records.1 contact-value",
        "records.1 duplicate-record",
      ],
    ],
    [
      "a mail locator in a chat batch",
      chatBatch([chatItem("message-1", { locator: `mail:${unspacedPhone}` })]),
      ["items.0.locator contact-value", "items.0.locator locator-prefix"],
    ],
    [
      "an unlisted record",
      chatBatch([chatItem("message-1", { record: unspacedPhone })]),
      ["items.0.record contact-value", "items.0.record record-not-listed"],
    ],
  ];

  test.each(cases)(
    "%s gives the contact-value finding beside its other finding, with no value or unsafe ID",
    (_title, batch, expected) => {
      const checked = checkBatch(batch, exampleDeclarationsOracle);
      expect(checked.ok ? [] : positionsAndKinds(checked.findings)).toEqual([
        ...expected,
      ]);
      expect(JSON.stringify(checked).includes(unspacedPhone)).toBe(false);
    },
  );
});

describe("spec A check 4: the generated JSON Schema agrees with checkBatch", () => {
  test("the committed JSON Schema is the generated one", () => {
    expect(committedSchema).toEqual(generatedBatchJsonSchema());
  });

  test("the JSON Schema holds no example name, closes every object and names its contract in $id", () => {
    for (const name of [
      "chat",
      "mail",
      "reflection",
      "direct",
      "group",
      "inbox",
      "interaction",
      "own-words",
      "person",
      "research",
    ])
      expect([
        name,
        new RegExp(`(?<![a-z-])${name}(?![a-z-])`, "i").test(
          committedSchemaText,
        ),
      ]).toEqual([name, false]);
    const objects = objectNodes(committedSchema);
    expect(objects.length).toBe(11);
    for (const node of objects)
      expect(node["additionalProperties"]).toBe(false);
    expect(committedSchema["$id"]).toBe(batchJsonSchemaIdOracle);
    expect(committedSchema["$schema"]).toBe(
      "https://json-schema.org/draft/2020-12/schema",
    );
  });

  test("valid fixtures pass both, structurally invalid fixtures fail both", () => {
    for (const name of fixtureNames("valid"))
      expect([name, schemaAccepts(readFixture("valid", name))]).toEqual([
        name,
        true,
      ]);
    expect(fixtureNames("invalid").length).toBe(7);
    for (const name of fixtureNames("invalid")) {
      const fixture = readFixture("invalid", name);
      expect([name, schemaAccepts(fixture), passesCheckBatch(fixture)]).toEqual(
        [name, false, false],
      );
    }
  });

  test("every parser-only case fails checkBatch and passes the JSON Schema", () => {
    expect(parserOnlyCases.length).toBe(15);
    for (const row of parserOnlyCases)
      expect([
        row.title,
        passesCheckBatch(row.batch, row.declarations),
        schemaAccepts(row.batch),
      ]).toEqual([row.title, false, true]);
  });

  test("a valid batch under declarations that share no example name passes both", () => {
    const other: IngestionDeclarations = {
      sources: { ledger: { channels: ["bank"] } },
      kinds: { receipt: { text: { maxCharacters: 40 } } },
      families: ["holiday"],
      ownWordsSource: "ledger",
    };
    const batch = {
      version: 1,
      source: "ledger",
      window: { from: "2026-03-01T00:00:00Z", through: "2026-04-01T00:00:00Z" },
      records: ["holiday_coast_example"],
      items: [
        {
          id: "receipt-q7",
          kind: "receipt",
          record: "holiday_coast_example",
          locator: "ledger:receipt-q7",
          occurred: "2026-03-09T12:00:00Z",
          channel: "bank",
          text: "Ferry booking",
        },
      ],
    };
    expect([passesCheckBatch(batch, other), schemaAccepts(batch)]).toEqual([
      true,
      true,
    ]);
  });
});

describe("spec A check 6: the recorded valid fixture list", () => {
  test("every recorded valid fixture is present and unchanged, and every valid fixture passes both checks", () => {
    expect(validFixtureFindings(validFixturesFolder)).toEqual([]);
  });

  function rewriteFixture(
    folder: string,
    name: string,
    change: (fixture: Record<string, unknown>) => unknown,
  ): void {
    const fixture = parseJsonRecord(
      readFileSync(join(folder, name), "utf8"),
      name,
    );
    writeFileSync(join(folder, name), JSON.stringify(change(fixture)));
  }

  const trials: readonly (readonly [
    string,
    (folder: string) => void,
    readonly string[],
  ])[] = [
    [
      "adding a new valid fixture passes",
      (folder) => {
        cpSync(
          join(folder, "mail-empty-items.json"),
          join(folder, "mail-empty-items-copy.json"),
        );
      },
      [],
    ],
    [
      "removing a recorded fixture fails",
      (folder) => {
        rmSync(join(folder, "reflection-own-words.json"));
      },
      ["reflection-own-words.json: removed"],
    ],
    [
      "changing a recorded fixture fails",
      (folder) => {
        rewriteFixture(folder, "chat-interactions.json", (fixture) => ({
          ...fixture,
          records: ["person_ada_example"],
          items: [],
        }));
      },
      ["chat-interactions.json: changed"],
    ],
    [
      "re-ordering a recorded fixture's keys and whitespace passes",
      (folder) => {
        rewriteFixture(folder, "chat-interactions.json", (fixture) =>
          Object.fromEntries(Object.entries(fixture).reverse()),
        );
      },
      [],
    ],
  ];

  test.each(trials)(
    "in a scratch copy of the examples folder, %s",
    (_title, change, expected) => {
      const copy = join(testFolder("ingestion-examples-"), "ingestion");
      cpSync(ingestionExamplesFolder, copy, { recursive: true });
      const validCopy = join(copy, "valid");
      change(validCopy);
      expect(validFixtureFindings(validCopy)).toEqual([...expected]);
    },
  );
});

describe("spec A check 7: compatibility with released copies and invalid declarations", () => {
  const releasedNames = readdirSync(releasedSchemasFolder).sort(
    compareCodeUnits,
  );

  function released(name: string): Record<string, unknown> {
    return parseJsonRecord(
      readFileSync(join(releasedSchemasFolder, name), "utf8"),
      name,
    );
  }

  const itemSchemaPath = ["properties", "items", "items"];

  function nodeAt(value: unknown, keys: readonly string[]): object {
    let current: unknown = value;
    for (const key of keys) {
      if (typeof current !== "object" || current === null) break;
      current = Reflect.get(current, key);
    }
    if (typeof current !== "object" || current === null)
      throw new Error(`The trial schema has no object at ${keys.join(".")}.`);
    return current;
  }

  function trialSchema(change: (itemSchema: object) => void): unknown {
    const schema: unknown = JSON.parse(committedSchemaText);
    change(nodeAt(schema, itemSchemaPath));
    return schema;
  }

  function changeProperty(
    itemSchema: object,
    property: string,
    keyword: string,
    value: unknown,
  ): void {
    Reflect.set(nodeAt(itemSchema, ["properties", property]), keyword, value);
  }

  test("the current JSON Schema narrows no released copy", () => {
    expect(releasedNames).toEqual([
      "batch-v1-addition-0.schema.json",
      "batch-v1-addition-2.json",
      "batch-v1-addition-3.json",
      "batch-v1-addition-4.json",
      "batch-v1-addition-one.json",
    ]);
    for (const name of releasedNames)
      expect([name, schemaNarrowings(released(name), committedSchema)]).toEqual(
        [name, []],
      );
  });

  test("a trial schema that removes a property, adds a required one or narrows a pattern fails", () => {
    const kept = released("batch-v1-addition-0.schema.json");
    const removed = trialSchema((itemSchema) => {
      Reflect.deleteProperty(nodeAt(itemSchema, ["properties"]), "refersTo");
    });
    const required = trialSchema((itemSchema) => {
      Reflect.set(itemSchema, "required", [
        "id",
        "kind",
        "record",
        "locator",
        "occurred",
        "channel",
      ]);
    });
    const narrowed = trialSchema((itemSchema) => {
      changeProperty(itemSchema, "locator", "pattern", "^[a-z]+:[a-z]+$");
    });
    const shortened = trialSchema((itemSchema) => {
      changeProperty(itemSchema, "text", "maxLength", 1000);
    });
    expect(schemaNarrowings(kept, removed)).toEqual([
      "$.items[].refersTo: removed",
    ]);
    expect(schemaNarrowings(kept, required)).toEqual([
      "$.items[]: requires channel",
    ]);
    expect(schemaNarrowings(kept, narrowed)).toEqual([
      "$.items[].locator: pattern narrowed",
    ]);
    expect(schemaNarrowings(kept, shortened)).toEqual([
      "$.items[].text: maxLength narrowed",
    ]);
  });

  test("invalid declarations make checkBatch throw without echoing a name", () => {
    const hiddenName = "Hidden Name";
    const invalid: readonly [string, IngestionDeclarations][] = [
      ["empty source list", { ...exampleDeclarationsOracle, sources: {} }],
      ["empty kind list", { ...exampleDeclarationsOracle, kinds: {} }],
      ["empty family list", { ...exampleDeclarationsOracle, families: [] }],
      ["blank family name", { ...exampleDeclarationsOracle, families: ["  "] }],
      [
        "family name with a trailing space",
        { ...exampleDeclarationsOracle, families: [`${hiddenName} `] },
      ],
      [
        "source name outside the name shape",
        {
          ...exampleDeclarationsOracle,
          sources: { [hiddenName]: { channels: [] } },
        },
      ],
      [
        "channel name outside the name shape",
        {
          ...exampleDeclarationsOracle,
          sources: { chat: { channels: [hiddenName] } },
        },
      ],
      [
        "kind name outside the name shape",
        {
          ...exampleDeclarationsOracle,
          kinds: { [hiddenName]: { text: false } },
        },
      ],
      [
        "text limit of 0",
        {
          ...exampleDeclarationsOracle,
          kinds: { "own-words": { text: { maxCharacters: 0 } } },
        },
      ],
      [
        "text limit of 2,001",
        {
          ...exampleDeclarationsOracle,
          kinds: { "own-words": { text: { maxCharacters: 2001 } } },
        },
      ],
    ];
    for (const [title, declarations] of invalid) {
      let message = "no throw";
      try {
        checkBatch(chatBatch([]), declarations);
      } catch (error) {
        message = error instanceof Error ? error.message : String(error);
      }
      expect([
        title,
        message.startsWith("Invalid ingestion declarations"),
      ]).toEqual([title, true]);
      expect([title, message.includes("Hidden")]).toEqual([title, false]);
    }
  });
});

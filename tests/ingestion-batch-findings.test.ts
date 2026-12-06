import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020";
import { batchContract, checkBatch } from "agent-wiki-core/ingestion";
import type {
  BatchFinding,
  IngestionDeclarations,
} from "agent-wiki-core/ingestion";
import { batchJsonSchemaFile } from "../scripts/generate-batch-json-schema.ts";
import {
  chatBatch,
  chatItem,
  exampleDeclarationsOracle,
  fictionalEmail,
  fictionalPhone,
  fixtureNames,
  ownWordsBatch,
  positionsAndKinds,
  readFixture,
} from "./support/ingestion.ts";
import { parserOnlyCases } from "./support/ingestion-cases.ts";
import { parseJsonRecord } from "./support/json.ts";
import { root } from "./support/wiki.ts";

const acceptsOracle = { version: 1, addition: 2 };
const publishedSchema = parseJsonRecord(
  readFileSync(join(root, batchJsonSchemaFile), "utf8"),
  batchJsonSchemaFile,
);
const publishedSchemaAccepts = new Ajv2020({ strict: true }).compile(
  publishedSchema,
);

function findingsOf(
  raw: unknown,
  declarations: IngestionDeclarations = exampleDeclarationsOracle,
): readonly BatchFinding[] {
  const checked = checkBatch(raw, declarations);
  if (checked.ok) return [];
  expect<unknown>(checked.accepts).toEqual(acceptsOracle);
  return checked.findings;
}

const invalidFixtureFindingsOracle: Readonly<
  Record<string, readonly string[]>
> = {
  "instant-with-microseconds.json": ["items.0.occurred instant"],
  "instant-without-seconds.json": ["window.from instant"],
  "name-shape.json": [
    "items.0.channel shape",
    "items.0.kind shape",
    "items.0.locator shape",
    "source shape",
  ],
  "record-control-character.json": ["records.0 shape"],
  "refers-to-date-shape.json": ["items.0.refersTo.from shape"],
  "unknown-keys.json": ["$ unknown-key"],
  "version-2.json": ["version version"],
};

describe("spec A check 3: each invalid batch gives exactly its expected findings", () => {
  test("each shipped invalid fixture gives exactly its findings", () => {
    expect(fixtureNames("invalid")).toEqual(
      Object.keys(invalidFixtureFindingsOracle),
    );
    for (const [name, expected] of Object.entries(invalidFixtureFindingsOracle))
      expect([
        name,
        positionsAndKinds(findingsOf(readFixture("invalid", name))),
      ]).toEqual([name, [...expected]]);
  });

  for (const row of parserOnlyCases)
    test(`parser-only finding: ${row.title}`, () => {
      expect(
        positionsAndKinds(findingsOf(row.batch, row.declarations)),
      ).toEqual([...row.expected]);
    });

  test("text over the 2,000 ceiling gives one text-too-long finding", () => {
    expect(
      positionsAndKinds(findingsOf(ownWordsBatch("x".repeat(2001)))),
    ).toEqual(["items.0.text text-too-long"]);
  });

  test("over-long text on a no-text kind gives text-not-allowed only", () => {
    expect(
      positionsAndKinds(
        findingsOf(
          chatBatch([chatItem("message-1", { text: "x".repeat(2001) })]),
        ),
      ),
    ).toEqual(["items.0.text text-not-allowed"]);
  });

  test("5,001 items give one too-many-items finding and the items are not examined", () => {
    const items = Array.from({ length: 5001 }, () =>
      chatItem("message-1", { occurred: "2026-12-25T00:00:00Z" }),
    );
    expect(positionsAndKinds(findingsOf(chatBatch(items)))).toEqual([
      "items too-many-items",
    ]);
  });

  test("a reversed window gives window-order and no outside-window finding", () => {
    expect(
      positionsAndKinds(
        findingsOf(
          chatBatch([chatItem("message-1")], {
            window: {
              from: "2026-11-08T00:00:00+11:00",
              through: "2026-11-01T00:00:00+11:00",
            },
          }),
        ),
      ),
    ).toEqual(["window window-order"]);
  });

  test("a bad-shape record ID beside an unlisted one gives both findings", () => {
    expect(
      positionsAndKinds(
        findingsOf(
          chatBatch(
            [chatItem("message-1", { record: "person_grace_example" })],
            { records: ["person_ada_example", "person_ada\nexample"] },
          ),
        ),
      ),
    ).toEqual(["items.0.record record-not-listed", "records.1 shape"]);
  });

  test("records that are not a usable list skip the listed-record finding", () => {
    expect(
      positionsAndKinds(
        findingsOf(
          chatBatch([chatItem("message-1")], { records: "not-a-list" }),
        ),
      ),
    ).toEqual(["records shape"]);
  });

  test("empty records with no parties gives no-subject and no shape finding", () => {
    expect(
      positionsAndKinds(
        findingsOf(chatBatch([chatItem("message-1")], { records: [] })),
      ),
    ).toEqual(["records no-subject"]);
  });

  test("a contact value in a string that also fails its shape gives both findings", () => {
    expect(
      positionsAndKinds(
        findingsOf(chatBatch([], { records: [` ${fictionalEmail}`] })),
      ),
    ).toEqual(["records.0 contact-value", "records.0 shape"]);
  });

  test("a contact value finding carries only a clean item ID and the result never holds a value", () => {
    const checked = checkBatch(
      chatBatch([
        chatItem(`thread ${fictionalPhone}`, { locator: "chat:message-1" }),
        chatItem("message-2", { locator: `chat:${fictionalEmail}` }),
      ]),
      exampleDeclarationsOracle,
    );
    expect<unknown>(checked).toEqual({
      ok: false,
      findings: [
        { position: "items.0.id", kind: "contact-value" },
        { position: "items.1.locator", kind: "contact-value", id: "message-2" },
      ],
      accepts: acceptsOracle,
    });
    const printed = JSON.stringify(checked);
    for (const fragment of ["0491", "570", "ada@", "example.com", "thread"])
      expect([fragment, printed.includes(fragment)]).toEqual([fragment, false]);
  });

  test("findings never echo item text, a locator, an unknown key or an input value", () => {
    const checked = checkBatch(
      {
        ...chatBatch([
          chatItem("message-1", {
            text: "private words",
            locator: "chat:private-place",
            secretKey: "private value",
          }),
        ]),
        version: 7,
        otherSecret: true,
      },
      exampleDeclarationsOracle,
    );
    const printed = JSON.stringify(checked);
    for (const fragment of ["private", "secretKey", "otherSecret", "7"])
      expect([fragment, printed.includes(fragment)]).toEqual([fragment, false]);
    expect(positionsAndKinds(checked.ok ? [] : checked.findings)).toEqual([
      "$ unknown-key",
      "items.0 unknown-key",
      "items.0.text text-not-allowed",
      "version version",
    ]);
  });

  test("every fault in one batch is reported together", () => {
    expect(
      positionsAndKinds(
        findingsOf({
          ...chatBatch([
            chatItem("message-1", { kind: "voice-note", extra: true }),
            chatItem("message-1", { occurred: "2026-12-01T00:00:00+11:00" }),
          ]),
          version: 3,
        }),
      ),
    ).toEqual([
      "items.0 unknown-key",
      "items.0.kind undeclared-kind",
      "items.1.id duplicate-id",
      "items.1.occurred outside-window",
      "version version",
    ]);
  });

  test("the exported contract names version 1, addition 1", () => {
    expect<unknown>(batchContract).toEqual(acceptsOracle);
  });
});

type StringFieldPlacement = {
  readonly position: string;
  readonly expectedFindings: readonly string[];
  readonly build: (value: string) => unknown;
  readonly buildValid?: (value: string) => unknown;
};

const stringFieldPlacements: readonly StringFieldPlacement[] = [
  {
    position: "records.0",
    expectedFindings: ["records.0 shape"],
    build: (value) => chatBatch([], { records: [value] }),
  },
  {
    position: "items.0.id",
    expectedFindings: ["items.0.id shape"],
    build: (value) =>
      chatBatch([chatItem(value, { locator: "chat:message-1" })]),
  },
  {
    position: "items.0.record",
    expectedFindings: ["items.0.record shape"],
    build: (value) => chatBatch([chatItem("message-1", { record: value })]),
    buildValid: (value) =>
      chatBatch([chatItem("message-1", { record: value })], {
        records: [value],
      }),
  },
  {
    position: "items.0.locator",
    expectedFindings: ["items.0.locator shape"],
    build: (value) =>
      chatBatch([chatItem("message-1", { locator: `chat:${value}` })]),
  },
  {
    position: "items.0.text",
    expectedFindings: ["items.0.text shape"],
    build: (value) => ownWordsBatch(value),
  },
];

const validSurrogatePair = "\ud83d\ude00";

const loneSurrogateSamples: readonly (readonly [string, string])[] = [
  ["lone high surrogate at start", "\ud800a"],
  ["lone high surrogate in middle", "a\ud83db"],
  ["lone high surrogate at end", "a\udbff"],
  ["lone low surrogate at start", "\udc00a"],
  ["lone low surrogate in middle", "a\ude00b"],
  ["lone low surrogate at end", "a\udfff"],
  ["solo high surrogate", "\ud800"],
  ["solo low surrogate", "\udfff"],
  ["reversed surrogate pair", "\udc00\ud800"],
  ["lone high before valid pair", `\ud800${validSurrogatePair}`],
  ["valid pair before lone low", `${validSurrogatePair}\udc00`],
];

function generatedLoneSurrogateValues(): readonly string[] {
  const highCodes = [0xd800, 0xd801, 0xd83d, 0xd9ab, 0xdbfe, 0xdbff];
  const lowCodes = [0xdc00, 0xdc01, 0xdd12, 0xde00, 0xdffe, 0xdfff];
  const values: string[] = [];
  for (const code of [...highCodes, ...lowCodes]) {
    const unit = String.fromCharCode(code);
    values.push(unit, `${unit}x`, `x${unit}`, `x${unit}y`);
  }
  for (let index = 0; index < highCodes.length; index += 1) {
    const high = String.fromCharCode(highCodes[index] ?? 0xd800);
    const low = String.fromCharCode(lowCodes[index] ?? 0xdc00);
    values.push(`${low}${high}`, `${high}${high}`, `${low}${low}`);
  }
  return values;
}

const validScalarSamples: readonly string[] = [
  "\ud7ff",
  "\ue000",
  "a\ud7ffb",
  "a\ue000b",
  "\ud800\udc00",
  validSurrogatePair,
  "\ud840\udc00",
  "\udbff\udfff",
  `a${validSurrogatePair}b`,
  `${validSurrogatePair}tail`,
  `head${validSurrogatePair}`,
];

describe("spec A check 3b: lone surrogates are refused by checkBatch and the JSON Schema", () => {
  test("reproduction: two item IDs differing only in a lone surrogate are refused without echoing either value", () => {
    const batch = chatBatch([
      chatItem("a\ud800", { locator: "chat:item-1" }),
      chatItem("a\ud801", { locator: "chat:item-2" }),
    ]);
    const checked = checkBatch(batch, exampleDeclarationsOracle);
    expect<unknown>(checked).toEqual({
      ok: false,
      findings: [
        { position: "items.0.id", kind: "shape" },
        { position: "items.1.id", kind: "shape" },
      ],
      accepts: acceptsOracle,
    });
    const printed = JSON.stringify(checked);
    expect(printed.includes("\\ud800")).toBe(false);
    expect(printed.includes("\\ud801")).toBe(false);
    expect(publishedSchemaAccepts(batch)).toBe(false);
  });

  test.each(loneSurrogateSamples)(
    "%s is refused across every batch string field by both checkBatch and the JSON Schema",
    (_label, value) => {
      for (const placement of stringFieldPlacements) {
        const batch = placement.build(value);
        const checked = checkBatch(batch, exampleDeclarationsOracle);
        expect([
          placement.position,
          checked.ok ? [] : positionsAndKinds(checked.findings),
        ]).toEqual([placement.position, [...placement.expectedFindings]]);
        expect([placement.position, publishedSchemaAccepts(batch)]).toEqual([
          placement.position,
          false,
        ]);
        const printed = JSON.stringify(checked);
        expect(/\\ud[89a-f][0-9a-f]{2}/i.test(printed)).toBe(false);
      }
    },
  );

  test("generated lone-surrogate class is refused across every batch string field by both checkBatch and the JSON Schema", () => {
    const values = generatedLoneSurrogateValues();
    expect(values.length).toBeGreaterThanOrEqual(60);
    for (const placement of stringFieldPlacements) {
      for (const value of values) {
        const batch = placement.build(value);
        const checked = checkBatch(batch, exampleDeclarationsOracle);
        expect([
          placement.position,
          checked.ok ? [] : positionsAndKinds(checked.findings),
        ]).toEqual([placement.position, [...placement.expectedFindings]]);
        expect([placement.position, publishedSchemaAccepts(batch)]).toEqual([
          placement.position,
          false,
        ]);
      }
    }
  });

  test("positive control: valid BMP boundary characters and astral surrogate pairs pass both checkBatch and the JSON Schema", () => {
    for (const placement of stringFieldPlacements) {
      const build = placement.buildValid ?? placement.build;
      for (const value of validScalarSamples) {
        const batch = build(value);
        const checked = checkBatch(batch, exampleDeclarationsOracle);
        expect([placement.position, checked.ok]).toEqual([
          placement.position,
          true,
        ]);
        expect([placement.position, publishedSchemaAccepts(batch)]).toEqual([
          placement.position,
          true,
        ]);
      }
    }
  });
});

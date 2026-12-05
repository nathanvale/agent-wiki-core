import { describe, expect, expectTypeOf, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020";
import { batchContract, checkBatch } from "agent-wiki-core/ingestion";
import type {
  BatchFinding,
  BatchV1,
  IngestionDeclarations,
} from "agent-wiki-core/ingestion";
import {
  batchJsonSchemaFile,
  generatedBatchJsonSchema,
} from "../scripts/generate-batch-json-schema.ts";
import { batchFingerprint } from "../src/shared/item-store/fingerprints.ts";
import {
  chatBatch,
  chatItem,
  exampleDeclarationsOracle,
  fictionalEmail,
  fictionalPhone,
  fixtureNames,
  positionsAndKinds,
  readFixture,
  releasedSchemasFolder,
  schemaNarrowings,
} from "./support/ingestion.ts";
import { parseJsonRecord } from "./support/json.ts";
import { root } from "./support/wiki.ts";

const acceptsOracle = { version: 1, addition: 1 } as const;
const batchJsonSchemaIdOracle =
  "urn:agent-wiki-core:ingestion-batch:version-1:addition-1";

const committedSchemaText = readFileSync(
  join(root, batchJsonSchemaFile),
  "utf8",
);
const committedSchema = parseJsonRecord(
  committedSchemaText,
  batchJsonSchemaFile,
);
const schemaAccepts = new Ajv2020({ strict: true }).compile(committedSchema);

type KnownBatchFindingKindFromPublic = BatchFinding["kind"] extends infer Kind
  ? Kind extends string
    ? string extends Kind
      ? never
      : Kind
    : never
  : never;

function findingsOf(
  raw: unknown,
  declarations: IngestionDeclarations = exampleDeclarationsOracle,
): readonly BatchFinding[] {
  const checked = checkBatch(raw, declarations);
  if (checked.ok) return [];
  expect<unknown>(checked.accepts).toEqual(acceptsOracle);
  return checked.findings;
}

function assertCleanFindings(
  findings: readonly BatchFinding[],
  secretFragments: readonly string[],
): void {
  for (const finding of findings) {
    expect(finding.id).toBeUndefined();
  }
  const printed = JSON.stringify(findings);
  for (const fragment of secretFragments) {
    expect([fragment, printed.includes(fragment)]).toEqual([fragment, false]);
  }
}

describe("spec F check 2: checkBatch rules for the unfiled list", () => {
  test("valid unfiled annotations, empty unfiled list and omitted unfiled list all pass checkBatch", () => {
    const withAnnotations = chatBatch(
      [chatItem("m1", { record: "research_topic_example" })],
      {
        records: ["person_ada_example", "research_topic_example"],
        unfiled: [{ record: "research_topic_example", family: "research" }],
      },
    );
    const withEmpty = chatBatch([chatItem("m1")], { unfiled: [] });
    const withoutField = chatBatch([chatItem("m1")]);

    expect(checkBatch(withAnnotations, exampleDeclarationsOracle).ok).toBe(
      true,
    );
    expect(checkBatch(withEmpty, exampleDeclarationsOracle).ok).toBe(true);
    expect(checkBatch(withoutField, exampleDeclarationsOracle).ok).toBe(true);
  });

  const malformedCases: readonly (readonly [
    string,
    unknown,
    readonly string[],
  ])[] = [
    [
      "non-array unfiled field",
      chatBatch([], { unfiled: "person_ada_example" }),
      ["unfiled shape"],
    ],
    [
      "non-object unfiled entry",
      chatBatch([], { unfiled: ["person_ada_example"] }),
      ["unfiled.0 shape"],
    ],
    [
      "missing record and family fields",
      chatBatch([], { unfiled: [{}] }),
      ["unfiled.0.family shape", "unfiled.0.record shape"],
    ],
    [
      "unknown key on an unfiled entry",
      chatBatch([], {
        unfiled: [{ record: "person_ada_example", family: "person", extra: 1 }],
      }),
      ["unfiled.0 unknown-key"],
    ],
    [
      "blank record ID in unfiled",
      chatBatch([], { unfiled: [{ record: "   ", family: "person" }] }),
      ["unfiled.0.record shape"],
    ],
    [
      "blank family in unfiled",
      chatBatch([], {
        unfiled: [{ record: "person_ada_example", family: "   " }],
      }),
      ["unfiled.0.family shape"],
    ],
    [
      "lone surrogate in unfiled record",
      chatBatch([], {
        unfiled: [{ record: "person_\ud800", family: "person" }],
      }),
      ["unfiled.0.record shape"],
    ],
    [
      "lone surrogate in unfiled family",
      chatBatch([], {
        unfiled: [{ record: "person_ada_example", family: "fam\ud800" }],
      }),
      ["unfiled.0.family shape"],
    ],
  ];

  test.each(malformedCases)(
    "malformed unfiled entry (%s) gives exact findings with no echoed value",
    (_label, batch, expected) => {
      const findings = findingsOf(batch);
      expect(positionsAndKinds(findings)).toEqual([...expected]);
      assertCleanFindings(findings, ["extra", "\\ud800"]);
    },
  );

  test("duplicate annotation gives duplicate-record at unfiled.1.record", () => {
    const batch = chatBatch([], {
      records: ["person_ada_example"],
      unfiled: [
        { record: "person_ada_example", family: "person" },
        { record: "person_ada_example", family: "research" },
      ],
    });
    const findings = findingsOf(batch);
    expect(positionsAndKinds(findings)).toEqual([
      "unfiled.1.record duplicate-record",
    ]);
    assertCleanFindings(findings, ["person_ada_example", "research"]);
  });

  test("annotation outside records gives record-not-listed at unfiled.0.record", () => {
    const batch = chatBatch([], {
      records: ["person_ada_example"],
      unfiled: [{ record: "person_grace_example", family: "person" }],
    });
    const findings = findingsOf(batch);
    expect(positionsAndKinds(findings)).toEqual([
      "unfiled.0.record record-not-listed",
    ]);
    assertCleanFindings(findings, ["person_grace_example"]);
  });

  test("undeclared family gives undeclared-family at unfiled.0.family without echoing the family name", () => {
    const batch = chatBatch([], {
      records: ["person_ada_example"],
      unfiled: [{ record: "person_ada_example", family: "secret-family" }],
    });
    const findings = findingsOf(batch);
    expect(positionsAndKinds(findings)).toEqual([
      "unfiled.0.family undeclared-family",
    ]);
    assertCleanFindings(findings, ["secret-family", "person_ada_example"]);
  });

  test("strict contact check runs on unfiled.N.record and hides no other finding", () => {
    const unspacedPhone = fictionalPhone.replaceAll(" ", "");
    const batch = chatBatch([], {
      records: ["person_ada_example"],
      unfiled: [
        { record: unspacedPhone, family: "person" },
        { record: unspacedPhone, family: "undeclared-x" },
        { record: ` ${fictionalEmail}`, family: "person" },
      ],
    });
    const findings = findingsOf(batch);
    expect(positionsAndKinds(findings)).toEqual([
      "unfiled.0.record contact-value",
      "unfiled.0.record record-not-listed",
      "unfiled.1.family undeclared-family",
      "unfiled.1.record contact-value",
      "unfiled.1.record duplicate-record",
      "unfiled.1.record record-not-listed",
      "unfiled.2.record contact-value",
      "unfiled.2.record shape",
    ]);
    assertCleanFindings(findings, [
      unspacedPhone,
      "0491",
      "ada@",
      "example.com",
      "undeclared-x",
    ]);
  });

  test("generated class of unfiled annotations matches the independent oracle across all four rules", () => {
    const enabledFamilies = exampleDeclarationsOracle.families;
    const records = [
      "person_alpha_example",
      "research_beta_example",
      "person_gamma_example",
    ];
    const unspacedPhone = fictionalPhone.replaceAll(" ", "");
    const scenarios: readonly {
      readonly record: string;
      readonly family: string;
      readonly listed: boolean;
      readonly contact: boolean;
      readonly enabled: boolean;
    }[] = [
      {
        record: "person_alpha_example",
        family: "person",
        listed: true,
        contact: false,
        enabled: true,
      },
      {
        record: "research_beta_example",
        family: "research",
        listed: true,
        contact: false,
        enabled: true,
      },
      {
        record: "person_unlisted_example",
        family: "person",
        listed: false,
        contact: false,
        enabled: true,
      },
      {
        record: "person_gamma_example",
        family: "project",
        listed: true,
        contact: false,
        enabled: false,
      },
      {
        record: unspacedPhone,
        family: "person",
        listed: false,
        contact: true,
        enabled: true,
      },
      {
        record: fictionalEmail,
        family: "holiday",
        listed: false,
        contact: true,
        enabled: false,
      },
    ];

    for (let first = 0; first < scenarios.length; first += 1) {
      for (let second = 0; second < scenarios.length; second += 1) {
        const pair = [scenarios[first], scenarios[second]];
        const entries = pair.flatMap((item) =>
          item === undefined
            ? []
            : [{ record: item.record, family: item.family }],
        );
        const expected: string[] = [];
        const seen = new Set<string>();
        for (const [index, entry] of entries.entries()) {
          const item = pair[index];
          if (item === undefined) continue;
          if (item.contact)
            expected.push(`unfiled.${index}.record contact-value`);
          if (seen.has(entry.record))
            expected.push(`unfiled.${index}.record duplicate-record`);
          seen.add(entry.record);
          if (!item.listed)
            expected.push(`unfiled.${index}.record record-not-listed`);
          if (!enabledFamilies.includes(entry.family))
            expected.push(`unfiled.${index}.family undeclared-family`);
        }
        const batch = chatBatch([], { records, unfiled: entries });
        const checked = checkBatch(batch, exampleDeclarationsOracle);
        const actual = checked.ok ? [] : positionsAndKinds(checked.findings);
        expect(actual).toEqual(expected.toSorted());
        if (!checked.ok) {
          assertCleanFindings(checked.findings, [
            unspacedPhone,
            fictionalEmail,
            "project",
            "holiday",
            "person_unlisted_example",
          ]);
        }
      }
    }
  });
});

describe("spec F check 4: JSON Schema, compatibility and empty-unfiled fingerprint", () => {
  test("committed JSON Schema matches generatedBatchJsonSchema, names addition 1 and lists 15 checkBatch rules", () => {
    expect<unknown>(batchContract).toEqual(acceptsOracle);
    expect(committedSchema).toEqual(generatedBatchJsonSchema());
    expect(committedSchema["$id"]).toBe(batchJsonSchemaIdOracle);
    expect(committedSchema["title"]).toBe(
      "Ingestion batch, contract version 1, addition 1",
    );
    const description =
      typeof committedSchema["description"] === "string"
        ? committedSchema["description"]
        : "";
    expect(description).toContain("these 15 rules:");
    expect(description).toContain("unfiled");
  });

  test("JSON Schema accepts valid unfiled lists and refuses structurally invalid ones; parser-only rules pass schema and fail checkBatch", () => {
    const validWithUnfiled = chatBatch([], {
      records: ["person_ada_example"],
      unfiled: [{ record: "person_ada_example", family: "person" }],
    });
    const validEmptyUnfiled = chatBatch([], { unfiled: [] });
    const invalidUnknownKey = chatBatch([], {
      unfiled: [{ record: "person_ada_example", family: "person", extra: 1 }],
    });
    const invalidBlankFamily = chatBatch([], {
      unfiled: [{ record: "person_ada_example", family: " " }],
    });
    const invalidLoneSurrogate = chatBatch([], {
      unfiled: [{ record: "person_\ud800", family: "person" }],
    });

    expect(schemaAccepts(validWithUnfiled)).toBe(true);
    expect(schemaAccepts(validEmptyUnfiled)).toBe(true);
    expect(schemaAccepts(invalidUnknownKey)).toBe(false);
    expect(schemaAccepts(invalidBlankFamily)).toBe(false);
    expect(schemaAccepts(invalidLoneSurrogate)).toBe(false);

    const parserOnlyUnfiledCases: readonly (readonly [string, unknown])[] = [
      [
        "contact value in unfiled record",
        chatBatch([], {
          records: ["person_ada_example"],
          unfiled: [{ record: fictionalEmail, family: "person" }],
        }),
      ],
      [
        "duplicate annotation in unfiled",
        chatBatch([], {
          records: ["person_ada_example"],
          unfiled: [
            { record: "person_ada_example", family: "person" },
            { record: "person_ada_example", family: "person" },
          ],
        }),
      ],
      [
        "annotation outside records",
        chatBatch([], {
          records: ["person_ada_example"],
          unfiled: [{ record: "person_grace_example", family: "person" }],
        }),
      ],
      [
        "undeclared family in unfiled",
        chatBatch([], {
          records: ["person_ada_example"],
          unfiled: [{ record: "person_ada_example", family: "project" }],
        }),
      ],
    ];

    for (const [label, batch] of parserOnlyUnfiledCases) {
      expect([
        label,
        schemaAccepts(batch),
        checkBatch(batch, exampleDeclarationsOracle).ok,
      ]).toEqual([label, true, false]);
    }
  });

  test("older version 1 fixtures stay valid and addition-0 kept schema passes compatibility", () => {
    for (const name of fixtureNames("valid")) {
      const fixture = readFixture("valid", name);
      expect([
        name,
        schemaAccepts(fixture),
        checkBatch(fixture, exampleDeclarationsOracle).ok,
      ]).toEqual([name, true, true]);
    }
    const kept = parseJsonRecord(
      readFileSync(
        join(releasedSchemasFolder, "batch-v1-addition-0.schema.json"),
        "utf8",
      ),
      "batch-v1-addition-0.schema.json",
    );
    expect(schemaNarrowings(kept, committedSchema)).toEqual([]);
  });

  test("an empty unfiled list has the same batch fingerprint as omitting unfiled, and reordering unfiled keeps its fingerprint", () => {
    for (const name of fixtureNames("valid")) {
      const raw = readFixture("valid", name);
      const checkedWithout = checkBatch(raw, exampleDeclarationsOracle);
      expect(checkedWithout.ok).toBe(true);
      if (!checkedWithout.ok) continue;

      const withEmpty: BatchV1 = { ...checkedWithout.value, unfiled: [] };
      expect([name, batchFingerprint(withEmpty)]).toEqual([
        name,
        batchFingerprint(checkedWithout.value),
      ]);
    }

    const first = checkBatch(
      chatBatch([], {
        records: ["person_ada_example", "research_topic_example"],
        unfiled: [
          { record: "person_ada_example", family: "person" },
          { record: "research_topic_example", family: "research" },
        ],
      }),
      exampleDeclarationsOracle,
    );
    const reversed = checkBatch(
      chatBatch([], {
        records: ["research_topic_example", "person_ada_example"],
        unfiled: [
          { record: "research_topic_example", family: "research" },
          { record: "person_ada_example", family: "person" },
        ],
      }),
      exampleDeclarationsOracle,
    );
    expect(first.ok && reversed.ok).toBe(true);
    if (first.ok && reversed.ok) {
      expect(batchFingerprint(first.value)).toBe(
        batchFingerprint(reversed.value),
      );
    }
  });
});

describe("spec F check 8: BatchFinding kind accepts undeclared-family", () => {
  test("BatchFinding kind includes undeclared-family in its known union", () => {
    expectTypeOf<"undeclared-family">().toExtend<BatchFinding["kind"]>();
    expectTypeOf<"undeclared-family">().toExtend<KnownBatchFindingKindFromPublic>();
  });
});

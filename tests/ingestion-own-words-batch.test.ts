import { describe, expect, expectTypeOf, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020";
import { stateAddon } from "agent-cli-kernel/addons/state";
import { stateReportIdentity, wikiCoreFor } from "agent-wiki-core/commands";
import { checkBatch } from "agent-wiki-core/ingestion";
import type {
  BatchFinding,
  IngestionDeclarations,
} from "agent-wiki-core/ingestion";
import type { BatchFindingKind } from "../src/ingestion/batch/findings/rules.ts";
import { assertIngestionDeclarations } from "../src/ingestion/rules.ts";
import {
  chatBatch,
  chatItem,
  exampleDeclarationsOracle,
  ownWordsBatch,
  positionsAndKinds,
  releasedSchemasFolder,
} from "./support/ingestion.ts";
import { parseJsonRecord } from "./support/json.ts";
import { defaultRelationshipSettings } from "./support/relationship.ts";
import { testFolder } from "./support/test-folder.ts";
import { root } from "./support/wiki.ts";

const additionThreeSchema = parseJsonRecord(
  readFileSync(join(releasedSchemasFolder, "batch-v1-addition-3.json"), "utf8"),
  "batch-v1-addition-3.json",
);
const additionThreeAccepts = new Ajv2020({ strict: true }).compile(
  additionThreeSchema,
);

function validIngestionOption(
  overrides: Partial<IngestionDeclarations> = {},
): IngestionDeclarations & {
  readonly state: ReturnType<typeof stateAddon>;
} {
  return {
    ...exampleDeclarationsOracle,
    ...overrides,
    state: stateAddon({
      root: testFolder("own-words-state-"),
      report: stateReportIdentity("example-wiki"),
    }),
  };
}

const combinedRelationshipSettings = {
  ...defaultRelationshipSettings,
  timeZone: "Australia/Sydney",
  reflectionSource: "reflection",
  reflectionKind: "own-words",
};

describe("AC 1: checkBatch ownWordsSource rule, precedence, and deliberate tightening", () => {
  test("types include text-not-own-words on BatchFindingKind and optional ownWordsSource on IngestionDeclarations", () => {
    expectTypeOf<"text-not-own-words">().toExtend<BatchFindingKind>();
    expectTypeOf<"text-not-own-words">().toExtend<BatchFinding["kind"]>();
    expectTypeOf<IngestionDeclarations["ownWordsSource"]>().toEqualTypeOf<
      string | undefined
    >();
  });

  test("text from a non-ownWordsSource source whose kind allows text gives text-not-own-words; same item from ownWordsSource passes", () => {
    const refused = checkBatch(
      chatBatch([
        chatItem("chat-text-1", {
          kind: "own-words",
          text: "Captured from a message thread.",
        }),
      ]),
      exampleDeclarationsOracle,
    );
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.findings).toEqual([
        {
          position: "items.0.text",
          kind: "text-not-own-words",
          id: "chat-text-1",
        },
      ]);
    }

    const accepted = checkBatch(
      ownWordsBatch("Owner reflection written directly."),
      exampleDeclarationsOracle,
    );
    expect(accepted.ok).toBe(true);
  });

  test("omitting ownWordsSource refuses text from every source", () => {
    const withoutOwnWords: IngestionDeclarations = {
      sources: exampleDeclarationsOracle.sources,
      kinds: exampleDeclarationsOracle.kinds,
      families: exampleDeclarationsOracle.families,
    };
    const checked = checkBatch(
      ownWordsBatch("Owner reflection without declared ownWordsSource."),
      withoutOwnWords,
    );
    expect(checked.ok).toBe(false);
    if (!checked.ok) {
      expect(positionsAndKinds(checked.findings)).toEqual([
        "items.0.text text-not-own-words",
      ]);
    }
  });

  test("exact finding precedence at items.N.text: text-not-allowed > text-not-own-words > text-too-long", () => {
    const narrowLimitDeclarations: IngestionDeclarations = {
      ...exampleDeclarationsOracle,
      kinds: {
        ...exampleDeclarationsOracle.kinds,
        "own-words": { text: { maxCharacters: 10 } },
      },
    };

    const disallowedShort = checkBatch(
      chatBatch([
        chatItem("disallowed-short", { kind: "interaction", text: "hi" }),
      ]),
      narrowLimitDeclarations,
    );
    expect(disallowedShort.ok).toBe(false);
    if (!disallowedShort.ok) {
      expect(positionsAndKinds(disallowedShort.findings)).toEqual([
        "items.0.text text-not-allowed",
      ]);
    }

    const disallowedOverCeiling = checkBatch(
      chatBatch([
        chatItem("disallowed-long", {
          kind: "interaction",
          text: "x".repeat(2005),
        }),
      ]),
      narrowLimitDeclarations,
    );
    expect(disallowedOverCeiling.ok).toBe(false);
    if (!disallowedOverCeiling.ok) {
      expect(positionsAndKinds(disallowedOverCeiling.findings)).toEqual([
        "items.0.text text-not-allowed",
      ]);
    }

    const nonOwnWordsOverNarrow = checkBatch(
      chatBatch([
        chatItem("non-own-narrow", {
          kind: "own-words",
          text: "x".repeat(15),
        }),
      ]),
      narrowLimitDeclarations,
    );
    expect(nonOwnWordsOverNarrow.ok).toBe(false);
    if (!nonOwnWordsOverNarrow.ok) {
      expect(positionsAndKinds(nonOwnWordsOverNarrow.findings)).toEqual([
        "items.0.text text-not-own-words",
      ]);
    }

    const nonOwnWordsOverCeiling = checkBatch(
      chatBatch([
        chatItem("non-own-ceiling", {
          kind: "own-words",
          text: "x".repeat(2005),
        }),
      ]),
      narrowLimitDeclarations,
    );
    expect(nonOwnWordsOverCeiling.ok).toBe(false);
    if (!nonOwnWordsOverCeiling.ok) {
      expect(positionsAndKinds(nonOwnWordsOverCeiling.findings)).toEqual([
        "items.0.text text-not-own-words",
      ]);
    }

    const ownWordsOverLimit = checkBatch(
      ownWordsBatch("x".repeat(15)),
      narrowLimitDeclarations,
    );
    expect(ownWordsOverLimit.ok).toBe(false);
    if (!ownWordsOverLimit.ok) {
      expect(positionsAndKinds(ownWordsOverLimit.findings)).toEqual([
        "items.0.text text-too-long",
      ]);
    }
  });

  test("deliberate tightening: a batch accepted under addition 3 with text on chat is now refused with text-not-own-words", () => {
    const legacyChatTextBatch = chatBatch([
      chatItem("legacy-chat-text-1", {
        kind: "own-words",
        text: "Previously accepted text on chat under addition 3.",
      }),
    ]);

    expect(additionThreeAccepts(legacyChatTextBatch)).toBe(true);

    const checked = checkBatch(legacyChatTextBatch, exampleDeclarationsOracle);
    expect(checked.ok).toBe(false);
    if (!checked.ok) {
      expect(checked.findings).toEqual([
        {
          position: "items.0.text",
          kind: "text-not-own-words",
          id: "legacy-chat-text-1",
        },
      ]);
    }
  });

  test("undeclared well-formed source carrying text reports both undeclared-source and text-not-own-words", () => {
    const undeclaredWithText = chatBatch(
      [
        chatItem("diary-text-1", {
          kind: "own-words",
          locator: "diary:diary-text-1",
          text: "Entry written in an undeclared source.",
        }),
      ],
      { source: "diary" },
    );

    const checked = checkBatch(undeclaredWithText, exampleDeclarationsOracle);
    expect(checked.ok).toBe(false);
    if (!checked.ok) {
      expect(positionsAndKinds(checked.findings)).toEqual([
        "items.0.text text-not-own-words",
        "source undeclared-source",
      ]);
    }
  });

  test("malformed source name carrying over-limit text reports text-too-long instead of text-not-own-words alongside source shape finding", () => {
    const narrowLimitDeclarations: IngestionDeclarations = {
      ...exampleDeclarationsOracle,
      kinds: {
        ...exampleDeclarationsOracle.kinds,
        "own-words": { text: { maxCharacters: 10 } },
      },
    };
    const malformedSourceOverLimit = chatBatch(
      [
        chatItem("malformed-source-1", {
          kind: "own-words",
          text: "x".repeat(15),
        }),
      ],
      { source: "Chat" },
    );

    const checked = checkBatch(
      malformedSourceOverLimit,
      narrowLimitDeclarations,
    );
    expect(checked.ok).toBe(false);
    if (!checked.ok) {
      const pairs = positionsAndKinds(checked.findings);
      expect(pairs).toContain("items.0.text text-too-long");
      expect(pairs).not.toContain("items.0.text text-not-own-words");
      expect(
        checked.findings.some((finding) => finding.position === "source"),
      ).toBe(true);
    }
  });
});

describe("AC 2: ownWordsSource construction checks in assertIngestionDeclarations and wikiCoreFor", () => {
  test("throws when ownWordsSource is undeclared or outside name shape", () => {
    expect(() =>
      assertIngestionDeclarations({
        ...exampleDeclarationsOracle,
        ownWordsSource: "diary",
      }),
    ).toThrow(/ownWordsSource.*diary.*not declared.*Repair:/is);

    expect(() =>
      assertIngestionDeclarations({
        ...exampleDeclarationsOracle,
        ownWordsSource: "Reflection",
      }),
    ).toThrow(/ownWordsSource.*name shape.*Repair:/is);

    expect(() =>
      assertIngestionDeclarations({
        ...exampleDeclarationsOracle,
        ownWordsSource: null,
      }),
    ).toThrow(/ownWordsSource.*name shape.*Repair:/is);

    expect(() =>
      wikiCoreFor("example-wiki", {
        repoRoot: root,
        environment: {},
        ingestion: validIngestionOption({ ownWordsSource: "diary" }),
      }),
    ).toThrow(/ownWordsSource.*diary.*not declared.*Repair:/is);
  });

  test("wikiCoreFor allows ingestion alone without ownWordsSource, and requires ownWordsSource === reflectionSource when both ingestion and relationship are enabled", () => {
    const ingestionWithoutOwnWords = {
      sources: exampleDeclarationsOracle.sources,
      kinds: exampleDeclarationsOracle.kinds,
      families: exampleDeclarationsOracle.families,
      state: stateAddon({
        root: testFolder("own-words-alone-state-"),
        report: stateReportIdentity("example-wiki"),
      }),
    };

    expect(() =>
      wikiCoreFor("example-wiki", {
        repoRoot: root,
        environment: {},
        ingestion: ingestionWithoutOwnWords,
      }),
    ).not.toThrow();

    expect(() =>
      wikiCoreFor("example-wiki", {
        repoRoot: root,
        environment: {},
        ingestion: ingestionWithoutOwnWords,
        relationship: combinedRelationshipSettings,
      }),
    ).toThrow(/ownWordsSource.*missing.*reflectionSource.*Repair:/is);

    expect(() =>
      wikiCoreFor("example-wiki", {
        repoRoot: root,
        environment: {},
        ingestion: validIngestionOption({ ownWordsSource: "chat" }),
        relationship: combinedRelationshipSettings,
      }),
    ).toThrow(/ownWordsSource.*chat.*reflectionSource.*reflection.*Repair:/is);

    expect(() =>
      wikiCoreFor("example-wiki", {
        repoRoot: root,
        environment: {},
        ingestion: validIngestionOption({ ownWordsSource: "reflection" }),
        relationship: combinedRelationshipSettings,
      }),
    ).not.toThrow();
  });
});

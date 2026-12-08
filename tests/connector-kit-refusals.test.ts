import { describe, expect, test } from "bun:test";
import { connectorConformance } from "agent-wiki-core/connector-kit";
import type { ConnectorConformanceFinding } from "agent-wiki-core/connector-kit";
import type {
  IngestionDeclarations,
  OriginalResolver,
} from "agent-wiki-core/ingestion";
import {
  contentConnectorDeclarations,
  createPassingSubject,
  createRowNumberFailingSubject,
  encodeOpaqueString,
  failingConnectorDeclarations,
  leakSecrets,
  makeGoodChatLocator,
  readGoodChatIdentity,
} from "./support/connector-kit-fixtures.ts";
import { expectNoLeak } from "./support/output-checks.ts";

function assertNoLeakInFindings(
  findings: readonly ConnectorConformanceFinding[],
  extraSecrets: readonly string[] = [],
): void {
  const serialized = JSON.stringify(findings);
  expectNoLeak(serialized, [
    leakSecrets.existingId,
    leakSecrets.deletedId,
    leakSecrets.longPrefixFirst,
    leakSecrets.longPrefixSecond,
    leakSecrets.originalText,
    leakSecrets.thrownText,
    leakSecrets.fixturePath,
    ...extraSecrets,
  ]);
}

describe("spec R ticket 2: connectorConformance negative controls", () => {
  test("check 1 fails on missing scheme and on counted source missing countName", async () => {
    const noSchemeDeclarations: IngestionDeclarations = {
      ...failingConnectorDeclarations,
      sources: {
        chat: {
          channels: ["direct", "group"],
          countName: { one: "text", many: "texts" },
        },
      },
    };
    const noCountNameDeclarations: IngestionDeclarations = {
      ...failingConnectorDeclarations,
      sources: {
        chat: {
          channels: ["direct", "group"],
          locator: { identity: "source-id", versions: [1] },
        },
      },
    };

    const missingScheme = await connectorConformance(
      createPassingSubject({ declarations: noSchemeDeclarations }),
    );
    const missingCountName = await connectorConformance(
      createPassingSubject({ declarations: noCountNameDeclarations }),
    );

    expect(missingScheme).toEqual([
      { check: "scheme-declaration", kind: "scheme-missing" },
    ]);
    expect(missingCountName).toEqual([
      { check: "scheme-declaration", kind: "count-name-missing" },
    ]);
    assertNoLeakInFindings(missingScheme);
    assertNoLeakInFindings(missingCountName);
  });

  test("check 1 fails when source-id changes on edit, and check 1 and 4 catch content identity violations", async () => {
    const editedChangesLocator = await connectorConformance(
      createPassingSubject({
        makeLocator: (record) =>
          `chat:thread/v1.${encodeOpaqueString(`${record.messageId}-${record.bodyBytes}`)}`,
        identityOf: (record) => `${record.messageId}-${record.bodyBytes}`,
        recordedLocators: [
          {
            version: 1,
            locator: `chat:thread/v1.${encodeOpaqueString(`${leakSecrets.existingId}-alpha-body`)}`,
            identity: `${leakSecrets.existingId}-alpha-body`,
          },
        ],
      }),
    );

    const contentBase = createPassingSubject({
      source: "audio",
      declarations: contentConnectorDeclarations,
      identityFixture: {
        kind: "content",
        identicalBytesAtDifferentPaths: {
          first: {
            rowNumber: 1,
            messageId: "a",
            filePath: "/dir-a/clip.wav",
            bodyBytes: "same-bytes",
          },
          second: {
            rowNumber: 2,
            messageId: "b",
            filePath: "/dir-b/clip.wav",
            bodyBytes: "same-bytes",
          },
        },
        distinctBytes: {
          first: {
            rowNumber: 1,
            messageId: "a",
            filePath: "/dir-a/clip.wav",
            bodyBytes: "bytes-one",
          },
          second: {
            rowNumber: 2,
            messageId: "b",
            filePath: "/dir-a/clip2.wav",
            bodyBytes: "bytes-two",
          },
        },
      },
    });

    const pathDependentContent = await connectorConformance({
      ...contentBase,
      makeLocator: (record) =>
        `audio:clip/v1.${encodeOpaqueString(record.filePath)}`,
    });
    const collidingContent = await connectorConformance({
      ...contentBase,
      makeLocator: () => `audio:clip/v1.${encodeOpaqueString("constant-hash")}`,
    });

    expect(editedChangesLocator).toContainEqual({
      check: "scheme-declaration",
      kind: "source-id-changed-on-edit",
    });
    expect(pathDependentContent).toContainEqual({
      check: "scheme-declaration",
      kind: "content-identity-changed-on-path",
    });
    expect(collidingContent).toContainEqual({
      check: "scheme-declaration",
      kind: "content-identity-collided",
    });
    expect(collidingContent).toContainEqual({
      check: "export-stability-and-distinctness",
      kind: "locator-collision",
    });
    assertNoLeakInFindings(editedChangesLocator);
    assertNoLeakInFindings(pathDependentContent, ["/dir-a/clip.wav"]);
    assertNoLeakInFindings(collidingContent);
  });

  test("check 2 fails on a bare ten-digit phone run in a locator without leaking it", async () => {
    const barePhone = "0412345678";
    const subject = createPassingSubject({
      makeLocator: (record) =>
        `chat:thread-${barePhone}/v1.${encodeOpaqueString(record.messageId)}`,
    });
    const findings = await connectorConformance(subject);

    expect(findings).toContainEqual({
      check: "locator-grammar-and-contact",
      kind: "contact-value",
    });
    assertNoLeakInFindings(findings, [barePhone]);
  });

  test("check 3 fails when version 1 is re-pointed against recordedLocators", async () => {
    const base = createPassingSubject();
    const findings = await connectorConformance({
      ...base,
      recordedLocators: [
        {
          version: 1,
          locator: base.resolver.existingLocator,
          identity: "earlier-recorded-identity-before-repoint",
        },
      ],
    });

    expect(findings).toEqual([
      { check: "identity-round-trip", kind: "recorded-locator-mismatch" },
      { check: "version-compatibility", kind: "declared-version-unreadable" },
    ]);
    assertNoLeakInFindings(findings, [
      "earlier-recorded-identity-before-repoint",
      base.resolver.existingLocator,
    ]);
  });

  test("check 4 fails on the row-number connector across reordered source reads", async () => {
    const findings = await connectorConformance(
      createRowNumberFailingSubject(),
    );

    expect(findings).toEqual([
      {
        check: "export-stability-and-distinctness",
        kind: "export-locator-mismatch",
      },
    ]);
    assertNoLeakInFindings(findings);
  });

  test("check 5 fails on a prefix-truncating locator variant", async () => {
    const findings = await connectorConformance(
      createPassingSubject({
        makeLocator: (record) =>
          `chat:thread/v1.${encodeOpaqueString(record.messageId.slice(0, 24))}`,
      }),
    );

    expect(findings).toContainEqual({
      check: "prefix-resistance",
      kind: "prefix-collision",
    });
    assertNoLeakInFindings(findings);
  });

  test("check 6 fails when a declared version is uncovered or removed", async () => {
    const multiVersionDeclarations: IngestionDeclarations = {
      ...failingConnectorDeclarations,
      sources: {
        chat: {
          channels: ["direct", "group"],
          countName: { one: "text", many: "texts" },
          locator: { identity: "source-id", versions: [1, 2] },
        },
      },
    };
    const uncovered = await connectorConformance(
      createPassingSubject({ declarations: multiVersionDeclarations }),
    );
    const removedV1 = await connectorConformance(
      createPassingSubject({
        readIdentity: (locator) =>
          locator.includes("/v1.")
            ? { status: "version-unknown" }
            : readGoodChatIdentity(locator),
      }),
    );

    expect(uncovered).toEqual([
      { check: "version-compatibility", kind: "declared-version-uncovered" },
    ]);
    expect(removedV1).toContainEqual({
      check: "version-compatibility",
      kind: "declared-version-unreadable",
    });
    assertNoLeakInFindings(uncovered);
    assertNoLeakInFindings(removedV1);
  });

  test.each<{
    readonly name: string;
    readonly live?: OriginalResolver;
    readonly unreachable?: OriginalResolver;
    readonly expected: ConnectorConformanceFinding;
  }>([
    {
      name: "throws synchronously on deleted record",
      live: (locator) => {
        if (locator.includes(encodeOpaqueString(leakSecrets.deletedId))) {
          throw new Error(leakSecrets.thrownText);
        }
        return Promise.resolve({
          status: "found",
          text: leakSecrets.originalText,
        });
      },
      expected: { check: "original-resolver", kind: "resolver-threw" },
    },
    {
      name: "rejects asynchronously on deleted record",
      live: (locator) => {
        if (locator.includes(encodeOpaqueString(leakSecrets.deletedId))) {
          return Promise.reject(new Error(leakSecrets.thrownText));
        }
        return Promise.resolve({
          status: "found",
          text: leakSecrets.originalText,
        });
      },
      expected: { check: "original-resolver", kind: "resolver-threw" },
    },
    {
      name: "returns found on deleted record",
      live: (locator) =>
        locator.includes("/v99.")
          ? Promise.resolve({ status: "version-unknown" })
          : Promise.resolve({
              status: "found",
              text: leakSecrets.originalText,
            }),
      expected: {
        check: "original-resolver",
        kind: "resolver-deleted-unexpected",
      },
    },
    {
      name: "returns found with empty text on existing record",
      live: (locator) => {
        if (locator.includes("/v99.")) {
          return Promise.resolve({ status: "version-unknown" });
        }
        if (locator.includes(encodeOpaqueString(leakSecrets.deletedId))) {
          return Promise.resolve({ status: "not-found" });
        }
        return Promise.resolve({ status: "found", text: "" });
      },
      expected: {
        check: "original-resolver",
        kind: "resolver-text-mismatch",
      },
    },
    {
      name: "returns not-found on unreachable source",
      unreachable: () => Promise.resolve({ status: "not-found" }),
      expected: {
        check: "original-resolver",
        kind: "resolver-unreachable-unexpected",
      },
    },
  ])("check 7 fails when resolver $name", async (scenario) => {
    const base = createPassingSubject();
    const findings = await connectorConformance({
      ...base,
      resolver: {
        ...base.resolver,
        ...(scenario.live !== undefined ? { live: scenario.live } : {}),
        ...(scenario.unreachable !== undefined
          ? { unreachable: scenario.unreachable }
          : {}),
      },
    });

    expect(findings).toContainEqual(scenario.expected);
    assertNoLeakInFindings(findings);
  });

  test("check 8 fails on an invalid sample batch and throwing callbacks produce structured findings without leaking", async () => {
    const invalidBatchFindings = await connectorConformance(
      createPassingSubject({
        sampleBatches: [{ version: 1, source: "chat", items: [] }],
      }),
    );
    const makeLocatorThrows = await connectorConformance(
      createPassingSubject({
        makeLocator: () => {
          throw new Error(leakSecrets.thrownText);
        },
      }),
    );
    const readIdentityThrows = await connectorConformance(
      createPassingSubject({
        readIdentity: () => {
          throw new Error(leakSecrets.thrownText);
        },
      }),
    );

    expect(invalidBatchFindings).toEqual([
      { check: "sample-batches", kind: "sample-batch-invalid" },
    ]);
    expect(makeLocatorThrows).toContainEqual({
      check: "locator-grammar-and-contact",
      kind: "make-locator-threw",
    });
    expect(readIdentityThrows).toContainEqual({
      check: "identity-round-trip",
      kind: "read-identity-threw",
    });
    assertNoLeakInFindings(invalidBatchFindings);
    assertNoLeakInFindings(makeLocatorThrows);
    assertNoLeakInFindings(readIdentityThrows);
  });

  test("untyped empty runtime fixtures fail closed instead of silently passing", async () => {
    const base = createPassingSubject();
    const emptyReadsFirst: [
      (typeof base.sourceReads.first)[number],
      ...(typeof base.sourceReads.first)[number][],
    ] = [base.sourceReads.first[0]];
    emptyReadsFirst.splice(0, 1);
    const emptyReadsReordered: [
      (typeof base.sourceReads.reorderedMoved)[number],
      ...(typeof base.sourceReads.reorderedMoved)[number][],
    ] = [base.sourceReads.reorderedMoved[0]];
    emptyReadsReordered.splice(0, 1);
    const emptyRecordedList: [
      (typeof base.recordedLocators)[number],
      ...(typeof base.recordedLocators)[number][],
    ] = [base.recordedLocators[0]];
    emptyRecordedList.splice(0, 1);
    const emptyBatchList: [unknown, ...unknown[]] = [base.sampleBatches[0]];
    emptyBatchList.splice(0, 1);

    const emptyReads = await connectorConformance({
      ...base,
      sourceReads: {
        first: emptyReadsFirst,
        reorderedMoved: emptyReadsReordered,
      },
    });
    const emptyRecorded = await connectorConformance({
      ...base,
      recordedLocators: emptyRecordedList,
    });
    const emptyBatches = await connectorConformance({
      ...base,
      sampleBatches: emptyBatchList,
    });

    expect(emptyReads).toContainEqual({
      check: "locator-grammar-and-contact",
      kind: "empty-fixture",
    });
    expect(emptyReads).toContainEqual({
      check: "export-stability-and-distinctness",
      kind: "empty-fixture",
    });
    expect(emptyRecorded).toContainEqual({
      check: "identity-round-trip",
      kind: "empty-fixture",
    });
    expect(emptyRecorded).toContainEqual({
      check: "version-compatibility",
      kind: "empty-fixture",
    });
    expect(emptyBatches).toEqual([
      { check: "sample-batches", kind: "empty-fixture" },
    ]);
    expect(
      makeGoodChatLocator({
        rowNumber: 1,
        messageId: "check",
        filePath: "/a",
        bodyBytes: "x",
      }),
    ).toContain("chat:thread/v1.");
  });
});

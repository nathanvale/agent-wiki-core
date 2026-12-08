import { describe, expect, test } from "bun:test";
import { connectorConformance } from "agent-wiki-core/connector-kit";
import type {
  ConnectorConformanceFinding,
  ReadIdentityOutcome,
} from "agent-wiki-core/connector-kit";
import type {
  OriginalOutcome,
  OriginalResolver,
} from "agent-wiki-core/ingestion";
import {
  assertNoLeakInFindings,
  chatDeclarationsWith,
  chatLiveResolver,
  createPassingContentSubject,
  createPassingSubject,
  createRowNumberFailingSubject,
  createV2HistoricalRecordedSubject,
  emptyNonEmptyTuple,
  encodeOpaqueString,
  leakSecrets,
  readGoodChatIdentity,
} from "./support/connector-kit-fixtures.ts";

describe("spec R ticket 2: connectorConformance negative controls", () => {
  test("check 1 fails on missing scheme and on counted source missing countName", async () => {
    const missingScheme = await connectorConformance(
      createPassingSubject({
        declarations: chatDeclarationsWith({
          channels: ["direct", "group"],
          countName: { one: "text", many: "texts" },
        }),
      }),
    );
    const missingCountName = await connectorConformance(
      createPassingSubject({
        declarations: chatDeclarationsWith({
          channels: ["direct", "group"],
          locator: { identity: "source-id", versions: [1] },
        }),
      }),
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

  test("check 1 fails when source-id changes on edit", async () => {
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

    expect(editedChangesLocator).toContainEqual({
      check: "scheme-declaration",
      kind: "source-id-changed-on-edit",
    });
    assertNoLeakInFindings(editedChangesLocator);
  });

  test("content identity passes positive control and catches path-dependence and unmasked distinct-bytes collision", async () => {
    const contentBase = createPassingContentSubject();
    const passing = await connectorConformance(contentBase);

    const pathDependentContent = await connectorConformance({
      ...contentBase,
      makeLocator: (record) =>
        record.bodyBytes === "same-clip-bytes"
          ? `audio:clip/v1.${encodeOpaqueString(record.filePath)}`
          : contentBase.makeLocator(record),
    });
    const collidingContent = await connectorConformance({
      ...contentBase,
      makeLocator: (record) =>
        record.bodyBytes.startsWith("distinct-clip-")
          ? `audio:clip/v1.${encodeOpaqueString("collided-distinct-bytes")}`
          : contentBase.makeLocator(record),
    });

    expect(passing).toEqual([]);
    expect(pathDependentContent).toEqual([
      { check: "scheme-declaration", kind: "content-identity-changed-on-path" },
    ]);
    expect(collidingContent).toEqual([
      { check: "scheme-declaration", kind: "content-identity-collided" },
      { check: "export-stability-and-distinctness", kind: "locator-collision" },
    ]);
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

  test("check 6 fails when a declared version is uncovered, removed, or recorded with a mismatched version locator", async () => {
    const multiVersionDeclarations = chatDeclarationsWith({
      channels: ["direct", "group"],
      countName: { one: "text", many: "texts" },
      locator: { identity: "source-id", versions: [1, 2] },
    });
    const base = createPassingSubject();
    const uncovered = await connectorConformance(
      createPassingSubject({ declarations: multiVersionDeclarations }),
    );
    const mismatchedVersionLocator = await connectorConformance(
      createPassingSubject({
        declarations: multiVersionDeclarations,
        recordedLocators: [
          ...base.recordedLocators,
          {
            version: 2,
            locator: base.resolver.existingLocator,
            identity: leakSecrets.existingId,
          },
        ],
      }),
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
    expect(mismatchedVersionLocator).toEqual([
      { check: "version-compatibility", kind: "declared-version-unreadable" },
    ]);
    expect(removedV1).toContainEqual({
      check: "version-compatibility",
      kind: "declared-version-unreadable",
    });
    assertNoLeakInFindings(uncovered);
    assertNoLeakInFindings(mismatchedVersionLocator);
    assertNoLeakInFindings(removedV1);
  });

  test.each<{
    readonly name: string;
    readonly live?: OriginalResolver;
    readonly unreachable?: OriginalResolver;
    readonly expectedText?: string;
    readonly expected: ConnectorConformanceFinding;
  }>([
    {
      name: "throws synchronously on deleted record",
      live: chatLiveResolver({
        onDeleted: () => {
          throw new Error(leakSecrets.thrownText);
        },
      }),
      expected: { check: "original-resolver", kind: "resolver-threw" },
    },
    {
      name: "rejects asynchronously on deleted record",
      live: chatLiveResolver({
        onDeleted: () => Promise.reject(new Error(leakSecrets.thrownText)),
      }),
      expected: { check: "original-resolver", kind: "resolver-threw" },
    },
    {
      name: "returns found on deleted record",
      live: chatLiveResolver({
        onDeleted: () =>
          Promise.resolve({ status: "found", text: leakSecrets.originalText }),
      }),
      expected: {
        check: "original-resolver",
        kind: "resolver-deleted-unexpected",
      },
    },
    {
      name: "returns found with empty text matching empty expectedText",
      live: chatLiveResolver({
        onExisting: () => Promise.resolve({ status: "found", text: "" }),
      }),
      expectedText: "",
      expected: {
        check: "original-resolver",
        kind: "resolver-text-mismatch",
      },
    },
    {
      name: "returns found with non-empty mismatched text on existing record",
      live: chatLiveResolver({
        onExisting: () =>
          Promise.resolve({ status: "found", text: "different text" }),
      }),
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
        ...(scenario.expectedText !== undefined
          ? { expectedText: scenario.expectedText }
          : {}),
      },
    });

    expect(findings).toEqual([scenario.expected]);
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

  test("untyped empty sourceReads.first fails closed on checks 2, 3, and 4", async () => {
    const base = createPassingSubject();
    const findings = await connectorConformance({
      ...base,
      sourceReads: {
        first: emptyNonEmptyTuple(base.sourceReads.first[0]),
        reorderedMoved: base.sourceReads.reorderedMoved,
      },
    });

    expect(findings).toEqual([
      { check: "locator-grammar-and-contact", kind: "empty-fixture" },
      { check: "identity-round-trip", kind: "empty-fixture" },
      { check: "export-stability-and-distinctness", kind: "empty-fixture" },
    ]);
    assertNoLeakInFindings(findings);
  });

  test("untyped empty sourceReads.reorderedMoved fails closed on checks 2 and 4", async () => {
    const base = createPassingSubject();
    const findings = await connectorConformance({
      ...base,
      sourceReads: {
        first: base.sourceReads.first,
        reorderedMoved: emptyNonEmptyTuple(base.sourceReads.reorderedMoved[0]),
      },
    });

    expect(findings).toEqual([
      { check: "locator-grammar-and-contact", kind: "empty-fixture" },
      { check: "export-stability-and-distinctness", kind: "empty-fixture" },
    ]);
    assertNoLeakInFindings(findings);
  });

  test("untyped empty recordedLocators and sampleBatches fail closed", async () => {
    const base = createPassingSubject();
    const emptyRecorded = await connectorConformance({
      ...base,
      recordedLocators: emptyNonEmptyTuple(base.recordedLocators[0]),
    });
    const emptyBatches = await connectorConformance({
      ...base,
      sampleBatches: emptyNonEmptyTuple(base.sampleBatches[0]),
    });

    expect(emptyRecorded).toEqual([
      { check: "identity-round-trip", kind: "empty-fixture" },
      { check: "version-compatibility", kind: "empty-fixture" },
    ]);
    expect(emptyBatches).toEqual([
      { check: "sample-batches", kind: "empty-fixture" },
    ]);
  });

  test("untyped malformed declarations resolve with declarations-invalid instead of throwing", async () => {
    const base = createPassingSubject();
    const malformedDeclarations = structuredClone(base.declarations);
    Reflect.deleteProperty(malformedDeclarations, "sources");
    Reflect.deleteProperty(malformedDeclarations, "kinds");
    Reflect.deleteProperty(malformedDeclarations, "families");
    const findings = await connectorConformance({
      ...base,
      declarations: malformedDeclarations,
    });

    expect(findings).toEqual([
      { check: "scheme-declaration", kind: "declarations-invalid" },
      { check: "sample-batches", kind: "declarations-invalid" },
    ]);
    assertNoLeakInFindings(findings);
  });

  test("throwing getters on readIdentity and resolver outcomes produce structured findings without leaking", async () => {
    const getterSecret = "getter-secret-token-4836";
    const throwingReadOutcome: ReadIdentityOutcome = {
      get status(): "version-unknown" {
        throw new Error(getterSecret);
      },
    };
    const throwingResolverOutcome: OriginalOutcome = {
      status: "found",
      get text(): string {
        throw new Error(getterSecret);
      },
    };
    const base = createPassingSubject();
    const readFindings = await connectorConformance(
      createPassingSubject({ readIdentity: () => throwingReadOutcome }),
    );
    const resolverFindings = await connectorConformance({
      ...base,
      resolver: {
        ...base.resolver,
        live: chatLiveResolver({
          onExisting: () => Promise.resolve(throwingResolverOutcome),
        }),
      },
    });

    expect(readFindings).toContainEqual({
      check: "identity-round-trip",
      kind: "round-trip-mismatch",
    });
    expect(readFindings).toContainEqual({
      check: "version-compatibility",
      kind: "declared-version-unreadable",
    });
    expect(resolverFindings).toEqual([
      { check: "original-resolver", kind: "resolver-existing-not-found" },
    ]);
    assertNoLeakInFindings(readFindings, [getterSecret]);
    assertNoLeakInFindings(resolverFindings, [getterSecret]);
  });

  test("check 6 fails when unknownVersionLocator has wrong prefix or invalid locator scheme grammar", async () => {
    const base = createPassingSubject();
    const badPrefixFindings = await connectorConformance({
      ...base,
      resolver: { ...base.resolver, unknownVersionLocator: "garbage" },
    });
    const badSchemeFindings = await connectorConformance({
      ...base,
      readIdentity: () => ({ status: "version-unknown" }),
      resolver: {
        ...base.resolver,
        unknownVersionLocator: "chat:thread/v0.bmzxw6",
      },
    });

    expect(badPrefixFindings).toContainEqual({
      check: "version-compatibility",
      kind: "locator-prefix",
    });
    expect(badSchemeFindings).toContainEqual({
      check: "version-compatibility",
      kind: "locator-scheme",
    });
    assertNoLeakInFindings(badPrefixFindings);
    assertNoLeakInFindings(badSchemeFindings);
  });

  test("check 6 fails when a recorded historical locator version is no longer declared in scheme.versions", async () => {
    const findings = await connectorConformance(
      createV2HistoricalRecordedSubject(),
    );
    expect(findings).toEqual([
      { check: "version-compatibility", kind: "locator-scheme" },
    ]);
    assertNoLeakInFindings(findings);
  });
});

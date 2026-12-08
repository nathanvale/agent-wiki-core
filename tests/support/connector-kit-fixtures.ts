import type {
  ConnectorConformanceFinding,
  ConnectorConformanceSubject,
  ReadIdentityOutcome,
} from "agent-wiki-core/connector-kit";
import { opaqueBytes, opaqueCode } from "agent-wiki-core/ingestion";
import type {
  BatchV1,
  IngestionDeclarations,
  OriginalOutcome,
  OriginalResolver,
} from "agent-wiki-core/ingestion";
import { expectNoLeak } from "./output-checks.ts";

type RowNumberRecord = {
  readonly rowNumber: number;
  readonly messageId: string;
  readonly filePath: string;
  readonly bodyBytes: string;
};

const failingConnectorDeclarations: IngestionDeclarations = {
  sources: {
    chat: {
      channels: ["direct", "group"],
      countName: { one: "text", many: "texts" },
      locator: { identity: "source-id", versions: [1] },
    },
  },
  kinds: {
    interaction: { text: false },
  },
  families: ["person"],
};

const contentConnectorDeclarations: IngestionDeclarations = {
  sources: {
    audio: {
      channels: ["direct"],
      countName: { one: "clip", many: "clips" },
      locator: { identity: "content", versions: [1] },
    },
  },
  kinds: {
    interaction: { text: false },
  },
  families: ["person"],
};

export function encodeOpaqueString(value: string): string {
  const encoded = opaqueCode(new TextEncoder().encode(value));
  if (!encoded.ok) {
    throw new Error("Fixture identity exceeded opaqueCode limit.");
  }
  return encoded.code;
}

function decodeOpaqueString(code: string): string | null {
  const decoded = opaqueBytes(code);
  if (!decoded.ok) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(decoded.bytes);
  } catch (error) {
    void error;
    return null;
  }
}

function readSourcePathIdentity(
  locator: string,
  source: string,
  pathName: string,
): ReadIdentityOutcome {
  const prefix = `${source}:${pathName}/v`;
  if (!locator.startsWith(prefix)) return { status: "malformed" };
  const match = /^([1-9][0-9]*)\.([a-z][a-z0-9]{0,199})$/.exec(
    locator.slice(prefix.length),
  );
  if (match === null) return { status: "malformed" };
  const version = Number(match[1]);
  if (version !== 1) return { status: "version-unknown" };
  const decoded = decodeOpaqueString(match[2] ?? "");
  return decoded === null
    ? { status: "malformed" }
    : { status: "ok", identity: decoded };
}

function makeGoodChatLocator(record: RowNumberRecord): string {
  return `chat:thread/v1.${encodeOpaqueString(record.messageId)}`;
}

export function readGoodChatIdentity(locator: string): ReadIdentityOutcome {
  return readSourcePathIdentity(locator, "chat", "thread");
}

function makeContentClipLocator(record: RowNumberRecord): string {
  return `audio:clip/v1.${encodeOpaqueString(record.bodyBytes)}`;
}

function readContentClipIdentity(locator: string): ReadIdentityOutcome {
  return readSourcePathIdentity(locator, "audio", "clip");
}

function makeRowNumberLocator(record: RowNumberRecord): string {
  return `chat:row/v1.${encodeOpaqueString(`row-${String(record.rowNumber)}`)}`;
}

function readRowNumberIdentity(locator: string): ReadIdentityOutcome {
  return readSourcePathIdentity(locator, "chat", "row");
}

function sampleSourceBatch(source: string, locator: string): BatchV1 {
  return {
    version: 1,
    source,
    window: {
      from: "2026-11-01T00:00:00Z",
      through: "2026-11-08T00:00:00Z",
    },
    records: ["person_ada_example"],
    items: [
      {
        id: "thread-1/message-1",
        kind: "interaction",
        record: "person_ada_example",
        locator,
        occurred: "2026-11-02T09:00:00Z",
        channel: "direct",
      },
    ],
  };
}

export const leakSecrets = {
  existingId: "msg-secret-alpha-7741",
  deletedId: "msg-secret-deleted-9921",
  longPrefixFirst: "shared-prefix-000000000000000000000000000000-alpha",
  longPrefixSecond: "shared-prefix-000000000000000000000000000000-beta",
  originalText: "Private original transcript words that must never leak.",
  thrownText: "Sensitive internal failure detail fixture-vault/secret.db",
  fixturePath: "fixture-vault/messages.json",
} as const;

function createFixtureResolvers(options: {
  readonly existingLocator: string;
  readonly unknownVersionLocator: string;
}): {
  readonly live: OriginalResolver;
  readonly unreachable: OriginalResolver;
} {
  return {
    live: (locator) => {
      if (locator === options.existingLocator) {
        return Promise.resolve({
          status: "found",
          text: leakSecrets.originalText,
        });
      }
      if (locator === options.unknownVersionLocator) {
        return Promise.resolve({ status: "version-unknown" });
      }
      return Promise.resolve({ status: "not-found" });
    },
    unreachable: () => Promise.resolve({ status: "unavailable" }),
  };
}

export function createPassingSubject(
  overrides: Partial<ConnectorConformanceSubject<RowNumberRecord>> = {},
): ConnectorConformanceSubject<RowNumberRecord> {
  const firstRecord: RowNumberRecord = {
    rowNumber: 1,
    messageId: leakSecrets.existingId,
    filePath: `${leakSecrets.fixturePath}#1`,
    bodyBytes: "alpha-body",
  };
  const secondRecord: RowNumberRecord = {
    rowNumber: 2,
    messageId: "msg-secret-beta-8832",
    filePath: `${leakSecrets.fixturePath}#2`,
    bodyBytes: "beta-body",
  };
  const existingLocator = makeGoodChatLocator(firstRecord);
  const deletedLocator = `chat:thread/v1.${encodeOpaqueString(leakSecrets.deletedId)}`;
  const unknownVersionLocator = `chat:thread/v99.${encodeOpaqueString(leakSecrets.existingId)}`;
  const resolvers = createFixtureResolvers({
    existingLocator,
    unknownVersionLocator,
  });

  return {
    source: "chat",
    declarations: failingConnectorDeclarations,
    summaryCounted: "counted",
    identityFixture: {
      kind: "source-id",
      sameIdentityEditedContent: {
        original: firstRecord,
        edited: { ...firstRecord, bodyBytes: "edited-alpha-body" },
      },
    },
    makeLocator: makeGoodChatLocator,
    readIdentity: readGoodChatIdentity,
    identityOf: (record) => record.messageId,
    sourceReads: {
      first: [firstRecord, secondRecord],
      reorderedMoved: [
        { ...secondRecord, rowNumber: 10, filePath: "/moved/second.json" },
        { ...firstRecord, rowNumber: 20, filePath: "/moved/first.json" },
      ],
    },
    longPrefixRecords: {
      first: {
        rowNumber: 3,
        messageId: leakSecrets.longPrefixFirst,
        filePath: "/a",
        bodyBytes: "first",
      },
      second: {
        rowNumber: 4,
        messageId: leakSecrets.longPrefixSecond,
        filePath: "/b",
        bodyBytes: "second",
      },
    },
    recordedLocators: [
      {
        version: 1,
        locator: existingLocator,
        identity: firstRecord.messageId,
      },
    ],
    sampleBatches: [sampleSourceBatch("chat", existingLocator)],
    resolver: {
      live: resolvers.live,
      unreachable: resolvers.unreachable,
      existingLocator,
      expectedText: leakSecrets.originalText,
      deletedLocator,
      unknownVersionLocator,
    },
    ...overrides,
  };
}

export function createRowNumberFailingSubject(): ConnectorConformanceSubject<RowNumberRecord> {
  const base = createPassingSubject();
  const [firstRecord, secondRecord] = base.sourceReads.first;
  if (secondRecord === undefined) {
    throw new Error("Expected two fixture records.");
  }
  const existingLocator = makeRowNumberLocator(firstRecord);
  const deletedLocator = `chat:row/v1.${encodeOpaqueString("row-999")}`;
  const unknownVersionLocator = `chat:row/v99.${encodeOpaqueString("row-1")}`;
  const resolvers = createFixtureResolvers({
    existingLocator,
    unknownVersionLocator,
  });
  return {
    ...base,
    makeLocator: makeRowNumberLocator,
    readIdentity: readRowNumberIdentity,
    identityOf: (record) => `row-${String(record.rowNumber)}`,
    recordedLocators: [
      {
        version: 1,
        locator: existingLocator,
        identity: "row-1",
      },
    ],
    sampleBatches: [sampleSourceBatch("chat", existingLocator)],
    resolver: {
      ...base.resolver,
      existingLocator,
      deletedLocator,
      unknownVersionLocator,
      live: resolvers.live,
    },
  };
}

export function createPassingContentSubject(
  overrides: Partial<ConnectorConformanceSubject<RowNumberRecord>> = {},
): ConnectorConformanceSubject<RowNumberRecord> {
  const firstClip: RowNumberRecord = {
    rowNumber: 1,
    messageId: "clip-1",
    filePath: `${leakSecrets.fixturePath}#clip-1.wav`,
    bodyBytes: "clip-alpha-bytes",
  };
  const secondClip: RowNumberRecord = {
    rowNumber: 2,
    messageId: "clip-2",
    filePath: `${leakSecrets.fixturePath}#clip-2.wav`,
    bodyBytes: "clip-beta-bytes",
  };
  const existingLocator = makeContentClipLocator(firstClip);
  const deletedLocator = `audio:clip/v1.${encodeOpaqueString("deleted-clip-bytes")}`;
  const unknownVersionLocator = `audio:clip/v99.${encodeOpaqueString(firstClip.bodyBytes)}`;
  const resolvers = createFixtureResolvers({
    existingLocator,
    unknownVersionLocator,
  });

  return {
    source: "audio",
    declarations: contentConnectorDeclarations,
    summaryCounted: "counted",
    identityFixture: {
      kind: "content",
      identicalBytesAtDifferentPaths: {
        first: {
          rowNumber: 11,
          messageId: "same-a",
          filePath: "/dir-a/clip.wav",
          bodyBytes: "same-clip-bytes",
        },
        second: {
          rowNumber: 12,
          messageId: "same-b",
          filePath: "/dir-b/clip.wav",
          bodyBytes: "same-clip-bytes",
        },
      },
      distinctBytes: {
        first: {
          rowNumber: 13,
          messageId: "distinct-a",
          filePath: "/dir-a/clip1.wav",
          bodyBytes: "distinct-clip-one",
        },
        second: {
          rowNumber: 14,
          messageId: "distinct-b",
          filePath: "/dir-a/clip2.wav",
          bodyBytes: "distinct-clip-two",
        },
      },
    },
    makeLocator: makeContentClipLocator,
    readIdentity: readContentClipIdentity,
    identityOf: (record) => record.bodyBytes,
    sourceReads: {
      first: [firstClip, secondClip],
      reorderedMoved: [
        { ...secondClip, rowNumber: 10, filePath: "/moved/clip-beta.wav" },
        { ...firstClip, rowNumber: 20, filePath: "/moved/clip-alpha.wav" },
      ],
    },
    longPrefixRecords: {
      first: {
        rowNumber: 3,
        messageId: "prefix-1",
        filePath: "/prefix-a.wav",
        bodyBytes: leakSecrets.longPrefixFirst,
      },
      second: {
        rowNumber: 4,
        messageId: "prefix-2",
        filePath: "/prefix-b.wav",
        bodyBytes: leakSecrets.longPrefixSecond,
      },
    },
    recordedLocators: [
      {
        version: 1,
        locator: existingLocator,
        identity: firstClip.bodyBytes,
      },
    ],
    sampleBatches: [sampleSourceBatch("audio", existingLocator)],
    resolver: {
      live: resolvers.live,
      unreachable: resolvers.unreachable,
      existingLocator,
      expectedText: leakSecrets.originalText,
      deletedLocator,
      unknownVersionLocator,
    },
    ...overrides,
  };
}

export function assertNoLeakInFindings(
  findings: readonly ConnectorConformanceFinding[],
  extraSecrets: readonly string[] = [],
): void {
  const serialized = JSON.stringify(findings);
  expectNoLeak(serialized, [
    leakSecrets.existingId,
    leakSecrets.deletedId,
    encodeOpaqueString(leakSecrets.existingId),
    encodeOpaqueString(leakSecrets.deletedId),
    leakSecrets.longPrefixFirst,
    leakSecrets.longPrefixSecond,
    leakSecrets.originalText,
    leakSecrets.thrownText,
    leakSecrets.fixturePath,
    ...extraSecrets,
  ]);
}

export function emptyNonEmptyTuple<Item>(sample: Item): [Item, ...Item[]] {
  const list: [Item, ...Item[]] = [sample];
  list.splice(0, 1);
  return list;
}

export function chatLiveResolver(options: {
  readonly onDeleted?: () => Promise<OriginalOutcome>;
  readonly onExisting?: () => Promise<OriginalOutcome>;
}): OriginalResolver {
  return (locator) => {
    if (locator.includes("/v99.")) {
      return Promise.resolve({ status: "version-unknown" });
    }
    if (locator.includes(encodeOpaqueString(leakSecrets.deletedId))) {
      return options.onDeleted !== undefined
        ? options.onDeleted()
        : Promise.resolve({ status: "not-found" });
    }
    return options.onExisting !== undefined
      ? options.onExisting()
      : Promise.resolve({ status: "found", text: leakSecrets.originalText });
  };
}

export function chatDeclarationsWith(
  chat: IngestionDeclarations["sources"][string],
): IngestionDeclarations {
  return {
    ...failingConnectorDeclarations,
    sources: { chat },
  };
}

export function createV2HistoricalRecordedSubject(): ConnectorConformanceSubject<RowNumberRecord> {
  const v2OnlyDeclarations = chatDeclarationsWith({
    channels: ["direct", "group"],
    countName: { one: "text", many: "texts" },
    locator: { identity: "source-id", versions: [2] },
  });
  const base = createPassingSubject();
  const v2Locator = base.resolver.existingLocator.replace("/v1.", "/v2.");
  return {
    ...base,
    declarations: v2OnlyDeclarations,
    makeLocator: (record) => base.makeLocator(record).replace("/v1.", "/v2."),
    readIdentity: (locator) =>
      readGoodChatIdentity(locator.replace("/v2.", "/v1.")),
    recordedLocators: [
      ...base.recordedLocators,
      { version: 2, locator: v2Locator, identity: leakSecrets.existingId },
    ],
    sampleBatches: [sampleSourceBatch("chat", v2Locator)],
    resolver: {
      ...base.resolver,
      existingLocator: v2Locator,
      live: (locator) =>
        base.resolver.live(
          locator === v2Locator ? base.resolver.existingLocator : locator,
        ),
    },
  };
}

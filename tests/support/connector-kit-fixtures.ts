import type {
  ConnectorConformanceSubject,
  ReadIdentityOutcome,
} from "agent-wiki-core/connector-kit";
import { opaqueBytes, opaqueCode } from "agent-wiki-core/ingestion";
import type {
  BatchV1,
  IngestionDeclarations,
  OriginalResolver,
} from "agent-wiki-core/ingestion";

type RowNumberRecord = {
  readonly rowNumber: number;
  readonly messageId: string;
  readonly filePath: string;
  readonly bodyBytes: string;
};

export const failingConnectorDeclarations: IngestionDeclarations = {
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

export const contentConnectorDeclarations: IngestionDeclarations = {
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

function readPathIdentity(
  locator: string,
  pathName: string,
): ReadIdentityOutcome {
  const prefix = `chat:${pathName}/v`;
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

export function makeGoodChatLocator(record: RowNumberRecord): string {
  return `chat:thread/v1.${encodeOpaqueString(record.messageId)}`;
}

export function readGoodChatIdentity(locator: string): ReadIdentityOutcome {
  return readPathIdentity(locator, "thread");
}

function makeRowNumberLocator(record: RowNumberRecord): string {
  return `chat:row/v1.${encodeOpaqueString(`row-${String(record.rowNumber)}`)}`;
}

function readRowNumberIdentity(locator: string): ReadIdentityOutcome {
  return readPathIdentity(locator, "row");
}

function sampleChatBatch(locator: string): BatchV1 {
  return {
    version: 1,
    source: "chat",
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

  const liveResolver: OriginalResolver = (locator) => {
    if (locator === existingLocator) {
      return Promise.resolve({
        status: "found",
        text: leakSecrets.originalText,
      });
    }
    if (locator === deletedLocator) {
      return Promise.resolve({ status: "not-found" });
    }
    if (locator === unknownVersionLocator) {
      return Promise.resolve({ status: "version-unknown" });
    }
    return Promise.resolve({ status: "not-found" });
  };
  const unreachableResolver: OriginalResolver = () =>
    Promise.resolve({ status: "unavailable" });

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
    sampleBatches: [sampleChatBatch(existingLocator)],
    resolver: {
      live: liveResolver,
      unreachable: unreachableResolver,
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
    sampleBatches: [sampleChatBatch(existingLocator)],
    resolver: {
      ...base.resolver,
      existingLocator,
      deletedLocator,
      unknownVersionLocator,
      live: (locator) => {
        if (locator === existingLocator) {
          return Promise.resolve({
            status: "found",
            text: leakSecrets.originalText,
          });
        }
        if (locator === unknownVersionLocator) {
          return Promise.resolve({ status: "version-unknown" });
        }
        return Promise.resolve({ status: "not-found" });
      },
    },
  };
}

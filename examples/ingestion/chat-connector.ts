import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import type { ReadIdentityOutcome } from "agent-wiki-core/connector-kit";
import { opaqueBytes, opaqueCode } from "agent-wiki-core/ingestion";
import type {
  BatchV1,
  IngestionDeclarations,
  OriginalOutcome,
  OriginalResolver,
} from "agent-wiki-core/ingestion";

export type ChatRecord = {
  readonly messageId: string;
  readonly thread: string;
  readonly channel: "direct" | "group";
  readonly record: string;
  readonly occurred: string;
  readonly text: string;
};

type ChatFixtureEntry = {
  readonly messageId: string;
  readonly text: string;
};

const maxFixtureBytes = 65536;
const chatLocatorPattern =
  /^chat:thread\/v([1-9][0-9]*)\.([a-z][a-z0-9]{0,199})$/;

export const chatConnectorDeclarations: IngestionDeclarations = {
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
  families: ["person", "research"],
};

function hasOsErrorCode(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    typeof Reflect.get(error, "code") === "string"
  );
}

export function makeChatLocator(record: ChatRecord): string {
  const encoded = opaqueCode(new TextEncoder().encode(record.messageId));
  if (!encoded.ok) {
    throw new Error("Chat messageId exceeded the opaqueCode byte limit.");
  }
  return `chat:thread/v1.${encoded.code}`;
}

export function readChatIdentity(locator: string): ReadIdentityOutcome {
  const match = chatLocatorPattern.exec(locator);
  const versionText = match?.[1];
  const code = match?.[2];
  if (versionText === undefined || code === undefined) {
    return { status: "malformed" };
  }
  const version = Number(versionText);
  if (!Number.isSafeInteger(version) || version !== 1) {
    return { status: "version-unknown" };
  }
  const decoded = opaqueBytes(code);
  if (!decoded.ok) {
    return { status: "malformed" };
  }
  try {
    const identity = new TextDecoder("utf-8", { fatal: true }).decode(
      decoded.bytes,
    );
    return { status: "ok", identity };
  } catch (error) {
    void error;
    return { status: "malformed" };
  }
}

function parseFixtureEntries(text: string): readonly ChatFixtureEntry[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    void error;
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  const entries: ChatFixtureEntry[] = [];
  for (const raw of parsed) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      return null;
    }
    const messageId: unknown = Reflect.get(raw, "messageId");
    const entryText: unknown = Reflect.get(raw, "text");
    if (typeof messageId !== "string" || typeof entryText !== "string") {
      return null;
    }
    entries.push({ messageId, text: entryText });
  }
  return entries;
}

function readBoundedFixtureFd(fd: number): readonly ChatFixtureEntry[] | null {
  const stats = fstatSync(fd);
  if (!stats.isFile() || stats.size > maxFixtureBytes) {
    return null;
  }
  const buffer = new Uint8Array(maxFixtureBytes + 1);
  let offset = 0;
  while (offset < buffer.byteLength) {
    const bytesRead = readSync(
      fd,
      buffer,
      offset,
      buffer.byteLength - offset,
      null,
    );
    if (bytesRead === 0) break;
    offset += bytesRead;
  }
  if (offset > maxFixtureBytes) {
    return null;
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(
      buffer.subarray(0, offset),
    );
  } catch (error) {
    void error;
    return null;
  }
  return parseFixtureEntries(text);
}

function readFixtureEntries(
  fixturePath: string,
): readonly ChatFixtureEntry[] | null {
  let fd: number;
  try {
    fd = openSync(
      fixturePath,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
  } catch (error) {
    return hasOsErrorCode(error) ? null : null;
  }
  try {
    return readBoundedFixtureFd(fd);
  } catch (error) {
    return hasOsErrorCode(error) ? null : null;
  } finally {
    closeSync(fd);
  }
}

export function createChatFixtureResolver(
  fixturePath: string,
): OriginalResolver {
  return (locator: string): Promise<OriginalOutcome> => {
    const read = readChatIdentity(locator);
    if (read.status === "version-unknown") {
      return Promise.resolve({ status: "version-unknown" });
    }
    if (read.status === "malformed") {
      return Promise.resolve({ status: "not-found" });
    }
    const entries = readFixtureEntries(fixturePath);
    if (entries === null) {
      return Promise.resolve({ status: "unavailable" });
    }
    const match = entries.find((entry) => entry.messageId === read.identity);
    if (match === undefined) {
      return Promise.resolve({ status: "not-found" });
    }
    return Promise.resolve({ status: "found", text: match.text });
  };
}

export function buildChatBatch(
  records: readonly ChatRecord[],
  window: { readonly from: string; readonly through: string },
): BatchV1 {
  const uniqueRecords = [...new Set(records.map((entry) => entry.record))];
  return {
    version: 1,
    source: "chat",
    window,
    records: uniqueRecords,
    items: records.map((entry) => {
      const locator = makeChatLocator(entry);
      const reference = locator.slice("chat:".length);
      return {
        id: reference,
        kind: "interaction",
        record: entry.record,
        locator,
        occurred: entry.occurred,
        channel: entry.channel,
      };
    }),
  };
}

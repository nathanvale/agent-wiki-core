import type { ReadIdentityOutcome } from "agent-wiki-core/connector-kit";
import { opaqueCode } from "agent-wiki-core/ingestion";
import type {
  BatchV1,
  IngestionDeclarations,
  OriginalResolver,
} from "agent-wiki-core/ingestion";
import {
  createFixtureOriginalResolver,
  readOpaqueV1Identity,
} from "./fixture-resolver.ts";

export type ChatRecord = {
  readonly messageId: string;
  readonly thread: string;
  readonly channel: "direct" | "group";
  readonly record: string;
  readonly occurred: string;
  readonly text: string;
};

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

export function makeChatLocator(record: ChatRecord): string {
  const encoded = opaqueCode(new TextEncoder().encode(record.messageId));
  if (!encoded.ok) {
    throw new Error("Chat messageId exceeded the opaqueCode byte limit.");
  }
  return `chat:thread/v1.${encoded.code}`;
}

export function readChatIdentity(locator: string): ReadIdentityOutcome {
  return readOpaqueV1Identity(locator, chatLocatorPattern);
}

export function createChatFixtureResolver(
  fixturePath: string,
): OriginalResolver {
  return createFixtureOriginalResolver({
    fixturePath,
    idField: "messageId",
    textField: "text",
    readIdentity: readChatIdentity,
  });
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

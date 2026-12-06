import type { IngestionDeclarations } from "agent-wiki-core/ingestion";
import {
  chatBatch,
  chatItem,
  exampleDeclarationsOracle,
  fictionalEmail,
  fictionalPhone,
  ownWordsBatch,
} from "./ingestion.ts";

export const parserOnlyCases: readonly {
  readonly title: string;
  readonly batch: unknown;
  readonly declarations?: IngestionDeclarations;
  readonly expected: readonly string[];
}[] = [
  {
    title: "an undeclared source gives undeclared-source",
    batch: chatBatch([], { source: "calendar" }),
    expected: ["source undeclared-source"],
  },
  {
    title: "an undeclared item kind gives undeclared-kind",
    batch: chatBatch([chatItem("message-1", { kind: "voice-note" })]),
    expected: ["items.0.kind undeclared-kind"],
  },
  {
    title: "a channel the source does not declare gives undeclared-channel",
    batch: chatBatch([chatItem("message-1", { channel: "inbox" })]),
    expected: ["items.0.channel undeclared-channel"],
  },
  {
    title: "text on a no-text kind gives text-not-allowed",
    batch: chatBatch([chatItem("message-1", { text: "hello" })]),
    expected: ["items.0.text text-not-allowed"],
  },
  {
    title: "text over a kind's narrower limit gives text-too-long",
    batch: ownWordsBatch("x".repeat(11)),
    declarations: {
      ...exampleDeclarationsOracle,
      kinds: { "own-words": { text: { maxCharacters: 10 } } },
    },
    expected: ["items.0.text text-too-long"],
  },
  {
    title: "a window whose from is not before its through gives window-order",
    batch: chatBatch([], {
      window: {
        from: "2026-11-08T00:00:00+11:00",
        through: "2026-11-07T13:00:00Z",
      },
    }),
    expected: ["window window-order"],
  },
  {
    title: "an item naming an unlisted record gives record-not-listed",
    batch: chatBatch([
      chatItem("message-1", { record: "person_grace_example" }),
    ]),
    expected: ["items.0.record record-not-listed"],
  },
  {
    title: "a locator for another source gives locator-prefix",
    batch: chatBatch([chatItem("message-1", { locator: "mail:message-1" })]),
    expected: ["items.0.locator locator-prefix"],
  },
  {
    title: "an item at through is outside and an item at from is inside",
    batch: chatBatch([
      chatItem("at-from", { occurred: "2026-10-31T13:00:00Z" }),
      chatItem("at-through", { occurred: "2026-11-08T00:00:00+11:00" }),
    ]),
    expected: ["items.1.occurred outside-window"],
  },
  {
    title: "a repeated item ID and a repeated record ID give one finding each",
    batch: chatBatch([chatItem("message-1"), chatItem("message-1")], {
      records: ["person_ada_example", "person_ada_example"],
    }),
    expected: ["items.1.id duplicate-id", "records.1 duplicate-record"],
  },
  {
    title: "a refers-to span that runs backwards gives refers-to-order",
    batch: ownWordsBatch("The picnic.", {
      refersTo: { from: "2026-07-11", through: "2026-07-04" },
    }),
    expected: ["items.0.refersTo refers-to-order"],
  },
  {
    title: "a phone number in an item ID gives contact-value",
    batch: chatBatch([
      chatItem(`thread ${fictionalPhone}`, { locator: "chat:message-1" }),
    ]),
    expected: ["items.0.id contact-value"],
  },
  {
    title: "an email address in a locator gives contact-value",
    batch: chatBatch([
      chatItem("message-2", { locator: `chat:${fictionalEmail}` }),
    ]),
    expected: ["items.0.locator contact-value"],
  },
  {
    title: "empty records with no parties gives no-subject",
    batch: chatBatch([], { records: [] }),
    expected: ["records no-subject"],
  },
  {
    title: "an item with neither record nor party gives item-subject",
    batch: chatBatch([
      {
        id: "message-no-subject",
        kind: "interaction",
        locator: "chat:message-no-subject",
        occurred: "2026-11-02T09:00:00+11:00",
        channel: "direct",
      },
    ]),
    expected: ["items.0 item-subject"],
  },
];

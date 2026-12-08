import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { connectorConformance } from "agent-wiki-core/connector-kit";
import type { ConnectorConformanceSubject } from "agent-wiki-core/connector-kit";
import type { IngestionDeclarations } from "agent-wiki-core/ingestion";
import {
  buildChatBatch,
  chatConnectorDeclarations,
  createChatFixtureResolver,
  makeChatLocator,
  readChatIdentity,
} from "../examples/ingestion/chat-connector.ts";
import type { ChatRecord } from "../examples/ingestion/chat-connector.ts";
import { readItemStoreSummary } from "../src/shared/item-store/summary.ts";
import {
  eraseRecordOk,
  firstErasureRequestId,
} from "./support/ingestion-erasure.ts";
import { chatBatch, chatItem, ownWordsBatch } from "./support/ingestion.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  personNote,
  pushArguments,
  runFixtureInProcess,
  runFixtureProcess,
  storeFolderIn,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { readSummaryData } from "./support/item-store-summary.ts";
import { testFolder } from "./support/test-folder.ts";
import { root } from "./support/wiki.ts";

const referenceFixturePath = join(
  root,
  "examples",
  "ingestion",
  "chat-fixture.json",
);

describe("AC 3: legacy non-own-words text count in item-store summary", () => {
  test("reports nonOwnWordsTextRows for legacy chat text, drops to 0 on retraction or erasure, and leaks zero text", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/ada-example.md": personNote("person_ada_example", "Ada"),
      },
    });
    const secretLegacyText = "LEGACY_CHAT_TEXT_SENTINEL_9182";

    const initialPush = await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch([
          chatItem("legacy-chat-1", {
            record: "person_ada_example",
            locator: "chat:legacy-chat-1",
            occurred: "2026-11-02T09:00:00Z",
          }),
        ]),
      ),
    );
    expect(initialPush.kind).toBe("envelope");

    const reflectionPush = await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        ownWordsBatch("Owner reflection text is allowed.", {
          id: "r-clean-1",
          locator: "reflection:r-clean-1",
        }),
      ),
    );
    expect(reflectionPush.kind).toBe("envelope");

    const cleanOutcome = await runFixtureInProcess(stateHome, [
      "item-store",
      "summary",
      "--wiki",
      wiki,
    ]);
    expect(cleanOutcome.kind).toBe("envelope");
    if (cleanOutcome.kind !== "envelope") return;
    expect(
      readSummaryData(cleanOutcome.envelope.result.data).nonOwnWordsTextRows,
    ).toBe(0);

    const storePath = storePathIn(stateHome);
    const database = new Database(storePath, { readwrite: true });
    try {
      database
        .query("UPDATE revisions SET text = ? WHERE source = 'chat' AND id = ?")
        .run(secretLegacyText, "legacy-chat-1");
    } finally {
      database.close();
    }

    const legacyOutcome = await runFixtureInProcess(stateHome, [
      "item-store",
      "summary",
      "--wiki",
      wiki,
    ]);
    expect(legacyOutcome.kind).toBe("envelope");
    if (legacyOutcome.kind !== "envelope") return;
    expect(
      readSummaryData(legacyOutcome.envelope.result.data).nonOwnWordsTextRows,
    ).toBe(1);
    expect(JSON.stringify(legacyOutcome.envelope)).not.toContain(
      secretLegacyText,
    );

    const plainRun = runFixtureProcess(stateHome, [
      "item-store",
      "summary",
      "--wiki",
      wiki,
    ]);
    expect(plainRun.exitCode).toBe(0);
    expect(plainRun.stdout).toContain("Non-own-words text rows: 1");
    expect(plainRun.stdout).not.toContain(secretLegacyText);

    const readWithoutOwnWords = readItemStoreSummary(
      {
        folder: storeFolderIn(stateHome),
        path: storePath,
        storeId: firstStoreId,
      },
      {},
    );
    expect(readWithoutOwnWords.kind).toBe("summary");
    if (readWithoutOwnWords.kind === "summary") {
      expect(readWithoutOwnWords.summary.nonOwnWordsTextRows).toBe(2);
    }

    const retractPush = await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch([], {
          retractions: [
            {
              id: "legacy-chat-1",
              record: "person_ada_example",
            },
          ],
        }),
      ),
    );
    expect(retractPush.kind).toBe("envelope");

    const afterRetraction = await runFixtureInProcess(stateHome, [
      "item-store",
      "summary",
      "--wiki",
      wiki,
    ]);
    expect(afterRetraction.kind).toBe("envelope");
    if (afterRetraction.kind !== "envelope") return;
    expect(
      readSummaryData(afterRetraction.envelope.result.data).nonOwnWordsTextRows,
    ).toBe(0);

    const eraseStateHome = newStateHome();
    const eraseWiki = ingestionWiki({
      notes: {
        "wiki/people/ada-example.md": personNote("person_ada_example", "Ada"),
      },
    });
    await runFixtureInProcess(
      eraseStateHome,
      pushArguments(
        eraseWiki,
        chatBatch([
          chatItem("legacy-erase-1", {
            record: "person_ada_example",
            locator: "chat:legacy-erase-1",
            occurred: "2026-11-02T09:00:00Z",
          }),
        ]),
      ),
    );
    const eraseDb = new Database(storePathIn(eraseStateHome), {
      readwrite: true,
    });
    try {
      eraseDb
        .query("UPDATE revisions SET text = ? WHERE source = 'chat' AND id = ?")
        .run(secretLegacyText, "legacy-erase-1");
    } finally {
      eraseDb.close();
    }
    const beforeErase = await runFixtureInProcess(eraseStateHome, [
      "item-store",
      "summary",
      "--wiki",
      eraseWiki,
    ]);
    expect(beforeErase.kind).toBe("envelope");
    if (beforeErase.kind !== "envelope") return;
    expect(
      readSummaryData(beforeErase.envelope.result.data).nonOwnWordsTextRows,
    ).toBe(1);

    await eraseRecordOk(
      eraseStateHome,
      eraseWiki,
      firstErasureRequestId,
      "person_ada_example",
    );

    const afterErase = await runFixtureInProcess(eraseStateHome, [
      "item-store",
      "summary",
      "--wiki",
      eraseWiki,
    ]);
    expect(afterErase.kind).toBe("envelope");
    if (afterErase.kind !== "envelope") return;
    expect(
      readSummaryData(afterErase.envelope.result.data).nonOwnWordsTextRows,
    ).toBe(0);
  });
});

describe("AC 4: connectorConformance refuses non-own-words text via sample-batch-invalid", () => {
  test("fails a reference-connector variant that sends text on a non-own-words source without leaking text", async () => {
    const folder = testFolder("connector-kit-own-words-");
    const first: ChatRecord = {
      messageId: "chat-global-0001",
      thread: "thread-alpha",
      channel: "direct",
      record: "person_ada_example",
      occurred: "2026-11-02T09:00:00Z",
      text: "PRIVATE_CONNECTOR_TEXT_SENTINEL_7331",
    };
    const second: ChatRecord = {
      messageId: "chat-global-0002",
      thread: "thread-beta",
      channel: "group",
      record: "person_grace_example",
      occurred: "2026-11-05T18:30:00Z",
      text: "Confirmed Sunday lunch with the whole group.",
    };
    const existingLocator = makeChatLocator(first);
    const baseBatch = buildChatBatch([first, second], {
      from: "2026-11-01T00:00:00Z",
      through: "2026-11-08T00:00:00Z",
    });
    const batchWithChatText = {
      ...baseBatch,
      items: baseBatch.items.map((item, index) =>
        index === 0 ? { ...item, kind: "own-words", text: first.text } : item,
      ),
    };
    const declarationsWithTextKind: IngestionDeclarations = {
      ...chatConnectorDeclarations,
      kinds: {
        ...chatConnectorDeclarations.kinds,
        "own-words": { text: { maxCharacters: 2000 } },
      },
    };
    const subject: ConnectorConformanceSubject<ChatRecord> = {
      source: "chat",
      declarations: declarationsWithTextKind,
      summaryCounted: "counted",
      identityFixture: {
        kind: "source-id",
        sameIdentityEditedContent: {
          original: first,
          edited: { ...first, text: "Edited message body." },
        },
      },
      makeLocator: makeChatLocator,
      readIdentity: readChatIdentity,
      identityOf: (record) => record.messageId,
      sourceReads: {
        first: [first, second],
        reorderedMoved: [
          { ...second, thread: "thread-beta-moved" },
          { ...first, thread: "thread-alpha-moved" },
        ],
      },
      longPrefixRecords: {
        first: {
          ...first,
          messageId: "shared-global-message-prefix-000000000000000000-one",
        },
        second: {
          ...second,
          messageId: "shared-global-message-prefix-000000000000000000-two",
        },
      },
      recordedLocators: [
        { version: 1, locator: existingLocator, identity: first.messageId },
      ],
      sampleBatches: [batchWithChatText],
      resolver: {
        live: createChatFixtureResolver(referenceFixturePath),
        unreachable: createChatFixtureResolver(join(folder, "missing.json")),
        existingLocator,
        expectedText: "Met near the harbour for coffee.",
        deletedLocator: makeChatLocator({
          ...first,
          messageId: "chat-global-deleted-9999",
        }),
        unknownVersionLocator: existingLocator.replace("/v1.", "/v2."),
      },
    };

    const findings = await connectorConformance(subject);
    expect(findings).toEqual([
      { check: "sample-batches", kind: "sample-batch-invalid" },
    ]);
    expect(JSON.stringify(findings)).not.toContain(first.text);
  });
});

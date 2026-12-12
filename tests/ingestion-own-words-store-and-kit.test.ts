import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { copyFileSync } from "node:fs";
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
  readPragmaUserVersion,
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

async function runSummary(stateHome: string, wiki: string) {
  const outcome = await runFixtureInProcess(stateHome, [
    "item-store",
    "summary",
    "--wiki",
    wiki,
  ]);
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") throw new Error("Expected summary envelope");
  return {
    envelope: outcome.envelope,
    summary: readSummaryData(outcome.envelope.result.data),
  };
}

function injectChatText(
  storePath: string,
  itemId: string,
  text: string,
  latestOnly = false,
): void {
  const sql = latestOnly
    ? "UPDATE revisions SET text = ? WHERE source = 'chat' AND id = ? AND arrival = (SELECT MAX(arrival) FROM revisions WHERE source = 'chat' AND id = ?)"
    : "UPDATE revisions SET text = ? WHERE source = 'chat' AND id = ?";
  const database = new Database(storePath, { readwrite: true });
  try {
    if (latestOnly) {
      database.query(sql).run(text, itemId, itemId);
    } else {
      database.query(sql).run(text, itemId);
    }
  } finally {
    database.close();
  }
}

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

    const cleanOutcome = await runSummary(stateHome, wiki);
    expect(cleanOutcome.summary.nonOwnWordsTextRows).toBe(0);

    const storePath = storePathIn(stateHome);
    injectChatText(storePath, "legacy-chat-1", secretLegacyText);

    const legacyOutcome = await runSummary(stateHome, wiki);
    expect(legacyOutcome.summary.nonOwnWordsTextRows).toBe(1);
    expect(JSON.stringify(legacyOutcome.envelope)).not.toContain(
      secretLegacyText,
    );

    const plainRun = runFixtureProcess(stateHome, [
      "item-store",
      "summary",
      "--wiki",
      wiki,
    ]);
    expect(plainRun.exitCode, plainRun.stderr).toBe(0);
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

    const afterRetraction = await runSummary(stateHome, wiki);
    expect(afterRetraction.summary.nonOwnWordsTextRows).toBe(0);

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
    injectChatText(
      storePathIn(eraseStateHome),
      "legacy-erase-1",
      secretLegacyText,
    );
    const beforeErase = await runSummary(eraseStateHome, eraseWiki);
    expect(beforeErase.summary.nonOwnWordsTextRows).toBe(1);

    await eraseRecordOk(
      eraseStateHome,
      eraseWiki,
      firstErasureRequestId,
      "person_ada_example",
    );

    const afterErase = await runSummary(eraseStateHome, eraseWiki);
    expect(afterErase.summary.nonOwnWordsTextRows).toBe(0);
  });

  test("counts only the latest revision by MAX(arrival) across multi-revision items", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/ada-example.md": personNote("person_ada_example", "Ada"),
      },
    });
    const initialSecret = "LEGACY_MULTI_INITIAL_SENTINEL_4401";
    const newerSecret = "LEGACY_MULTI_NEWER_SENTINEL_4402";

    const firstPush = await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch([
          chatItem("legacy-multi-1", {
            record: "person_ada_example",
            locator: "chat:legacy-multi-1",
            occurred: "2026-11-02T09:00:00Z",
          }),
        ]),
      ),
    );
    expect(firstPush.kind).toBe("envelope");

    const storePath = storePathIn(stateHome);
    injectChatText(storePath, "legacy-multi-1", initialSecret);

    const afterInitial = await runSummary(stateHome, wiki);
    expect(afterInitial.summary.nonOwnWordsTextRows).toBe(1);
    expect(JSON.stringify(afterInitial.envelope)).not.toContain(initialSecret);

    const cleanerRevisionPush = await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch([
          chatItem("legacy-multi-1", {
            record: "person_ada_example",
            locator: "chat:legacy-multi-1",
            occurred: "2026-11-02T10:00:00Z",
          }),
        ]),
      ),
    );
    expect(cleanerRevisionPush.kind).toBe("envelope");

    const afterCleanRevision = await runSummary(stateHome, wiki);
    expect(afterCleanRevision.summary.nonOwnWordsTextRows).toBe(0);
    expect(afterCleanRevision.summary.counts.itemRevisions).toBe(2);

    const inverseFirstPush = await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch([
          chatItem("legacy-multi-2", {
            record: "person_ada_example",
            locator: "chat:legacy-multi-2",
            occurred: "2026-11-03T09:00:00Z",
          }),
        ]),
      ),
    );
    expect(inverseFirstPush.kind).toBe("envelope");

    const inverseSecondPush = await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch([
          chatItem("legacy-multi-2", {
            record: "person_ada_example",
            locator: "chat:legacy-multi-2",
            occurred: "2026-11-03T10:00:00Z",
          }),
        ]),
      ),
    );
    expect(inverseSecondPush.kind).toBe("envelope");

    injectChatText(storePath, "legacy-multi-2", newerSecret, true);

    const afterNewerText = await runSummary(stateHome, wiki);
    expect(afterNewerText.summary.nonOwnWordsTextRows).toBe(1);
    expect(JSON.stringify(afterNewerText.envelope)).not.toContain(newerSecret);
  });

  test("reads copied pre-Spec-S format-6 and pre-format-6 format-3 stores without upgrading formatVersion", () => {
    const cases = [
      {
        fixtureFolder: "format-6-store",
        expectedVersion: 6,
        itemId: "format-6-msg-1",
        secret: "PRE_SPEC_S_FORMAT_6_SENTINEL_5501",
      },
      {
        fixtureFolder: "format-3-store",
        expectedVersion: 3,
        itemId: "fmt3-msg-1",
        secret: "PRE_FORMAT_6_FORMAT_3_SENTINEL_5502",
      },
    ] as const;

    for (const fixtureCase of cases) {
      const folder = testFolder(`legacy-summary-${fixtureCase.fixtureFolder}-`);
      const storePath = join(folder, `${firstStoreId}.sqlite`);
      copyFileSync(
        join(
          root,
          "tests",
          "fixtures",
          "ingestion",
          fixtureCase.fixtureFolder,
          `${firstStoreId}.sqlite`,
        ),
        storePath,
      );

      injectChatText(storePath, fixtureCase.itemId, fixtureCase.secret);

      const outcome = readItemStoreSummary(
        { folder, path: storePath, storeId: firstStoreId },
        { ownWordsSource: "reflection" },
      );
      expect(outcome.kind).toBe("summary");
      if (outcome.kind !== "summary") continue;
      expect(outcome.summary.formatVersion).toBe(fixtureCase.expectedVersion);
      expect(outcome.summary.nonOwnWordsTextRows).toBe(1);
      expect(JSON.stringify(outcome)).not.toContain(fixtureCase.secret);
      expect(readPragmaUserVersion(storePath)).toBe(
        fixtureCase.expectedVersion,
      );
    }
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

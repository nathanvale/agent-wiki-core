import { describe, expect, test } from "bun:test";
import {
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { connectorConformance } from "agent-wiki-core/connector-kit";
import type { ConnectorConformanceSubject } from "agent-wiki-core/connector-kit";
import {
  buildChatBatch,
  chatConnectorDeclarations,
  createChatFixtureResolver,
  makeChatLocator,
  readChatIdentity,
} from "../examples/ingestion/chat-connector.ts";
import type { ChatRecord } from "../examples/ingestion/chat-connector.ts";
import { collectFilesRecursively } from "./support/files.ts";
import { parseJsonRecord, readObject } from "./support/json.ts";
import { testFolder } from "./support/test-folder.ts";

const repoRoot = join(import.meta.dir, "..");
const referenceFixturePath = join(
  repoRoot,
  "examples",
  "ingestion",
  "chat-fixture.json",
);

function referenceRecords(): readonly [ChatRecord, ChatRecord] {
  const first: ChatRecord = {
    messageId: "chat-global-0001",
    thread: "thread-alpha",
    channel: "direct",
    record: "person_ada_example",
    occurred: "2026-11-02T09:00:00Z",
    text: "Met near the harbour for coffee.",
  };
  const second: ChatRecord = {
    messageId: "chat-global-0002",
    thread: "thread-beta",
    channel: "group",
    record: "person_grace_example",
    occurred: "2026-11-05T18:30:00Z",
    text: "Confirmed Sunday lunch with the whole group.",
  };
  return [first, second];
}

function buildReferenceSubject(
  missingPath: string,
): ConnectorConformanceSubject<ChatRecord> {
  const [first, second] = referenceRecords();
  const existingLocator = makeChatLocator(first);
  const deletedLocator = makeChatLocator({
    ...first,
    messageId: "chat-global-deleted-9999",
  });
  const unknownVersionLocator = existingLocator.replace("/v1.", "/v2.");
  return {
    source: "chat",
    declarations: chatConnectorDeclarations,
    summaryCounted: "counted",
    identityFixture: {
      kind: "source-id",
      sameIdentityEditedContent: {
        original: first,
        edited: { ...first, text: "Met near the harbour for tea instead." },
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
      {
        version: 1,
        locator: existingLocator,
        identity: first.messageId,
      },
    ],
    sampleBatches: [
      buildChatBatch([first, second], {
        from: "2026-11-01T00:00:00Z",
        through: "2026-11-08T00:00:00Z",
      }),
    ],
    resolver: {
      live: createChatFixtureResolver(referenceFixturePath),
      unreachable: createChatFixtureResolver(missingPath),
      existingLocator,
      expectedText: first.text,
      deletedLocator,
      unknownVersionLocator,
    },
  };
}

describe("spec R ticket 2: reference chat connector and conformance kit", () => {
  test("reference chat connector passes connectorConformance with zero findings across all eight checks", async () => {
    const folder = testFolder("connector-kit-ref-");
    try {
      const missingPath = join(folder, "missing-chat-fixture.json");
      const findings = await connectorConformance(
        buildReferenceSubject(missingPath),
      );
      expect(findings).toEqual([]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  test("reference chat fixture resolver maps missing, symlinked, directory, oversized, invalid UTF-8 and corrupt fixture sources to unavailable", async () => {
    const folder = testFolder("connector-kit-resolver-");
    try {
      const [first] = referenceRecords();
      const existingLocator = makeChatLocator(first);
      const missingPath = join(folder, "missing.json");
      const symlinkPath = join(folder, "symlink.json");
      symlinkSync(referenceFixturePath, symlinkPath);
      const directoryPath = join(folder, "dir.json");
      mkdirSync(directoryPath);
      const oversizedPath = join(folder, "oversized.json");
      writeFileSync(oversizedPath, "x".repeat(70000), "utf8");
      const badUtf8Path = join(folder, "bad-utf8.json");
      writeFileSync(badUtf8Path, new Uint8Array([0xff, 0xfe, 0x00]));
      const corruptJsonPath = join(folder, "corrupt.json");
      writeFileSync(corruptJsonPath, "{not-valid-json", "utf8");

      const missing =
        await createChatFixtureResolver(missingPath)(existingLocator);
      const symlink =
        await createChatFixtureResolver(symlinkPath)(existingLocator);
      const directory =
        await createChatFixtureResolver(directoryPath)(existingLocator);
      const oversized =
        await createChatFixtureResolver(oversizedPath)(existingLocator);
      const badUtf8 =
        await createChatFixtureResolver(badUtf8Path)(existingLocator);
      const corrupt =
        await createChatFixtureResolver(corruptJsonPath)(existingLocator);

      expect(missing).toEqual({ status: "unavailable" });
      expect(symlink).toEqual({ status: "unavailable" });
      expect(directory).toEqual({ status: "unavailable" });
      expect(oversized).toEqual({ status: "unavailable" });
      expect(badUtf8).toEqual({ status: "unavailable" });
      expect(corrupt).toEqual({ status: "unavailable" });
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  test("property check: generated record sets of varying sizes and permutations pass connectorConformance", async () => {
    const folder = testFolder("connector-kit-prop-");
    try {
      const missingPath = join(folder, "missing.json");
      for (let count = 2; count <= 6; count += 1) {
        const records: ChatRecord[] = [];
        for (let index = 0; index < count; index += 1) {
          records.push({
            messageId: `generated-id-${String(count)}-${String(index)}-${"9".repeat(10)}`,
            thread: `thread-${String(index)}`,
            channel: index % 2 === 0 ? "direct" : "group",
            record: "person_ada_example",
            occurred: `2026-11-0${String((index % 5) + 2)}T10:00:00Z`,
            text: `Generated message ${String(count)}-${String(index)}.`,
          });
        }
        const fixturePath = join(folder, `fixture-${String(count)}.json`);
        writeFileSync(
          fixturePath,
          JSON.stringify(
            records.map((item) => ({
              messageId: item.messageId,
              text: item.text,
            })),
          ),
          "utf8",
        );
        const first = records[0];
        if (first === undefined) continue;
        const rotated = [...records.slice(1), first];
        const firstTuple: readonly [ChatRecord, ...ChatRecord[]] = [
          first,
          ...records.slice(1),
        ];
        const rotatedFirst = rotated[0];
        if (rotatedFirst === undefined) continue;
        const rotatedTuple: readonly [ChatRecord, ...ChatRecord[]] = [
          rotatedFirst,
          ...rotated.slice(1),
        ];
        const existingLocator = makeChatLocator(first);
        const findings = await connectorConformance({
          ...buildReferenceSubject(missingPath),
          identityFixture: {
            kind: "source-id",
            sameIdentityEditedContent: {
              original: first,
              edited: { ...first, text: "Edited text" },
            },
          },
          sourceReads: {
            first: firstTuple,
            reorderedMoved: rotatedTuple,
          },
          recordedLocators: [
            { version: 1, locator: existingLocator, identity: first.messageId },
          ],
          sampleBatches: [
            buildChatBatch(records, {
              from: "2026-11-01T00:00:00Z",
              through: "2026-11-08T00:00:00Z",
            }),
          ],
          resolver: {
            live: createChatFixtureResolver(fixturePath),
            unreachable: createChatFixtureResolver(missingPath),
            existingLocator,
            expectedText: first.text,
            deletedLocator: makeChatLocator({
              ...first,
              messageId: "generated-deleted-id",
            }),
            unknownVersionLocator: existingLocator.replace("/v1.", "/v2."),
          },
        });
        expect(findings).toEqual([]);
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  test("failing row-number connector lives only under tests and is absent from src, examples, skills, docs and package exports", () => {
    const shippedDirectories = ["src", "examples", "skills", "docs"];
    const matchingFiles: string[] = [];
    for (const directory of shippedDirectories) {
      for (const file of collectFilesRecursively(repoRoot, directory)) {
        const content = readFileSync(join(repoRoot, file), "utf8");
        if (
          file.includes("failing-connector") ||
          content.includes("makeRowNumberLocator") ||
          content.includes("createRowNumberFailingSubject")
        ) {
          matchingFiles.push(file);
        }
      }
    }
    const packageJson = parseJsonRecord(
      readFileSync(join(repoRoot, "package.json"), "utf8"),
      "package.json",
    );
    const exportsRecord = readObject(
      packageJson["exports"],
      "package.json.exports",
      (record) => record,
    );
    expect(matchingFiles).toEqual([]);
    expect(Object.keys(exportsRecord)).not.toContain("./failing-connectors");
    expect(exportsRecord["./connector-kit"]).toBe(
      "./src/connector-kit/index.ts",
    );
  });

  test("readChatIdentity preserves a leading UTF-8 BOM in messageId across round-trip", () => {
    const [first] = referenceRecords();
    const bomMessageId = "\uFEFFchat-global-bom";
    const locator = makeChatLocator({ ...first, messageId: bomMessageId });

    expect(readChatIdentity(locator)).toEqual({
      status: "ok",
      identity: bomMessageId,
    });
  });

  test("createChatFixtureResolver refuses fixtures with duplicate messageId entries as unavailable", async () => {
    const folder = testFolder("connector-kit-dup-");
    try {
      const [first] = referenceRecords();
      const duplicatePath = join(folder, "duplicate.json");
      writeFileSync(
        duplicatePath,
        JSON.stringify([
          { messageId: first.messageId, text: "First copy." },
          { messageId: first.messageId, text: "Second copy." },
        ]),
        "utf8",
      );

      const outcome = await createChatFixtureResolver(duplicatePath)(
        makeChatLocator(first),
      );
      expect(outcome).toEqual({ status: "unavailable" });
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  test("connectorConformance fails with sample-batch-invalid when a consent-required kind omits consent and passes when consent is present", async () => {
    const folder = testFolder("connector-kit-consent-");
    try {
      const missingPath = join(folder, "missing-fixture.json");
      const base = buildReferenceSubject(missingPath);
      const consentDeclarations = {
        ...base.declarations,
        kinds: {
          interaction: { text: false as const, consent: "required" as const },
        },
      };

      const missingConsentFindings = await connectorConformance({
        ...base,
        declarations: consentDeclarations,
      });
      expect(missingConsentFindings).toEqual([
        { check: "sample-batches", kind: "sample-batch-invalid" },
      ]);

      const [first, second] = referenceRecords();
      const baseBatch = buildChatBatch([first, second], {
        from: "2026-11-01T00:00:00Z",
        through: "2026-11-08T00:00:00Z",
      });
      const consentedBatch = {
        ...baseBatch,
        items: baseBatch.items.map((item) => ({
          ...item,
          consent: {
            from: "all-participants",
            recorded: "2026-11-02",
          },
        })),
      };
      const validConsentFindings = await connectorConformance({
        ...base,
        declarations: consentDeclarations,
        sampleBatches: [consentedBatch],
      });
      expect(validConsentFindings).toEqual([]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { familyWikiFixture, runConsumerCli } from "./support/family-wiki.ts";
import {
  firstStoreId,
  newStateHome,
  secondStoreId,
  storeFolderIn,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import {
  approvedChapterPlainWith,
  blockPutArgv,
  chapterFields,
  recordedRelationshipWiki,
} from "./support/relationship-recorded.ts";
import {
  defaultCombinedRelationshipSettings,
  relationshipPersonNote,
  relationshipPersonTable,
} from "./support/relationship.ts";
import { testFolder } from "./support/test-folder.ts";
import { root, spawnCliPlain, testTimeoutForCommands } from "./support/wiki.ts";

const realProcessTimeout = testTimeoutForCommands(5);
const fixedClock = "2026-05-15T12:00:00Z";

function createRefusalRunner(stateHome: string) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date(fixedClock),
    },
  });
}

async function expectRefusedBothWays(options: {
  readonly label: string;
  readonly argv: readonly string[];
  readonly stateHome: string;
  readonly expectedCauseCode?: string;
  readonly expectedPattern: RegExp;
}) {
  const cli = createRefusalRunner(options.stateHome);
  const inProcess = await cli.inProcess(options.argv);
  expect(inProcess.kind, `${options.label} in-process`).toBe("envelope");
  if (inProcess.kind !== "envelope") {
    throw new Error(`Expected envelope for ${options.label}.`);
  }
  expect(inProcess.exitCode, `${options.label} in-process exit`).not.toBe(0);
  if (options.expectedCauseCode !== undefined) {
    expect(inProcess.envelope.result.causeCode).toBe(options.expectedCauseCode);
  }
  expect(inProcess.envelope.message).toMatch(options.expectedPattern);

  const realRun = runConsumerCli(options.argv, realProcessTimeout, {
    XDG_STATE_HOME: options.stateHome,
    FIXTURE_WIKI_INGESTION: "on",
    FIXTURE_WIKI_RELATIONSHIP: "on",
    FIXTURE_WIKI_CLOCK: fixedClock,
    FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
  });
  expect(realRun.exitCode, `${options.label} real-process exit`).not.toBe(0);
  if (options.expectedCauseCode !== undefined) {
    expect(realRun.envelope.result.causeCode).toBe(options.expectedCauseCode);
  }
  expect(realRun.envelope.message).toMatch(options.expectedPattern);
}

function seedStoreFile(
  stateHome: string,
  storeId: string,
  configure: (database: Database) => void,
): string {
  mkdirSync(storeFolderIn(stateHome), { recursive: true });
  const path = storePathIn(stateHome, storeId);
  const database = new Database(path, { create: true, readwrite: true });
  try {
    configure(database);
  } finally {
    database.close();
  }
  return path;
}

describe("spec D check 7: chapter plan refusals, empty missing store and plain output", () => {
  test(
    "refuses missing or invalid --wiki, and unknown, empty or shared --record in process and as a real process",
    async () => {
      const stateHome = newStateHome();
      const validWiki = recordedRelationshipWiki();
      const notAWiki = testFolder("chapter-plan-not-wiki-");
      mkdirSync(notAWiki, { recursive: true });

      await expectRefusedBothWays({
        label: "missing --wiki",
        argv: ["chapter", "plan", "--record", "person_ada"],
        stateHome,
        expectedPattern: /--wiki/i,
      });

      await expectRefusedBothWays({
        label: "invalid --wiki",
        argv: ["chapter", "plan", "--wiki", notAWiki, "--record", "person_ada"],
        stateHome,
        expectedCauseCode: "DOMAIN_PRECONDITION_UNMET",
        expectedPattern: /wiki root.*wiki\//i,
      });

      await expectRefusedBothWays({
        label: "empty --record",
        argv: ["chapter", "plan", "--wiki", validWiki, "--record", ""],
        stateHome,
        expectedPattern: /--record/i,
      });

      await expectRefusedBothWays({
        label: "whitespace --record",
        argv: ["chapter", "plan", "--wiki", validWiki, "--record", "   "],
        stateHome,
        expectedCauseCode: "DOMAIN_PRECONDITION_UNMET",
        expectedPattern: /record.*Repair:/is,
      });

      await expectRefusedBothWays({
        label: "unknown --record",
        argv: [
          "chapter",
          "plan",
          "--wiki",
          validWiki,
          "--record",
          "person_unknown",
        ],
        stateHome,
        expectedCauseCode: "DOMAIN_PRECONDITION_UNMET",
        expectedPattern: /person_unknown.*Repair:/is,
      });

      const sharedWiki = familyWikiFixture({
        table: relationshipPersonTable,
        notes: {
          "wiki/people/ada-mercer.md": relationshipPersonNote({
            recordId: "person_shared",
          }),
          "wiki/people/ada-twin.md": relationshipPersonNote({
            recordId: "person_shared",
          }),
        },
      });
      writeFileSync(
        join(sharedWiki, "item-store-id.json"),
        JSON.stringify({ version: 1, storeId: firstStoreId }),
      );
      await expectRefusedBothWays({
        label: "shared --record",
        argv: [
          "chapter",
          "plan",
          "--wiki",
          sharedWiki,
          "--record",
          "person_shared",
        ],
        stateHome,
        expectedCauseCode: "DOMAIN_PRECONDITION_UNMET",
        expectedPattern: /shared.*Repair:/is,
      });
    },
    realProcessTimeout,
  );

  test(
    "refuses unusable store identity and corrupt, busy, newer or mismatched stores in process and as a real process",
    async () => {
      const missingIdentityWiki = recordedRelationshipWiki();
      rmSync(join(missingIdentityWiki, "item-store-id.json"));
      await expectRefusedBothWays({
        label: "missing item-store-id.json",
        argv: [
          "chapter",
          "plan",
          "--wiki",
          missingIdentityWiki,
          "--record",
          "person_ada",
        ],
        stateHome: newStateHome(),
        expectedCauseCode: "DOMAIN_PRECONDITION_UNMET",
        expectedPattern: /item-store-id\.json.*Repair:/is,
      });

      const invalidIdentityWiki = recordedRelationshipWiki();
      writeFileSync(
        join(invalidIdentityWiki, "item-store-id.json"),
        JSON.stringify({ version: 1, storeId: "not-a-uuid" }),
      );
      await expectRefusedBothWays({
        label: "invalid item-store-id.json",
        argv: [
          "chapter",
          "plan",
          "--wiki",
          invalidIdentityWiki,
          "--record",
          "person_ada",
        ],
        stateHome: newStateHome(),
        expectedCauseCode: "DOMAIN_PRECONDITION_UNMET",
        expectedPattern: /item-store-id\.json.*Repair:/is,
      });

      const wiki = recordedRelationshipWiki();

      const corruptState = newStateHome();
      mkdirSync(storeFolderIn(corruptState), { recursive: true });
      writeFileSync(
        storePathIn(corruptState, firstStoreId),
        "not a valid sqlite file",
      );
      await expectRefusedBothWays({
        label: "corrupt store",
        argv: ["chapter", "plan", "--wiki", wiki, "--record", "person_ada"],
        stateHome: corruptState,
        expectedCauseCode: "DOMAIN_PRECONDITION_UNMET",
        expectedPattern: /corrupt.*Repair:/is,
      });

      const newerState = newStateHome();
      seedStoreFile(newerState, firstStoreId, (database) => {
        database.run(
          "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
        );
        database.run("INSERT INTO meta VALUES ('store_id', ?)", [firstStoreId]);
        database.run("INSERT INTO meta VALUES ('fingerprint_algorithm', '1')");
        database.run("PRAGMA user_version = 99");
      });
      await expectRefusedBothWays({
        label: "newer store format version",
        argv: ["chapter", "plan", "--wiki", wiki, "--record", "person_ada"],
        stateHome: newerState,
        expectedCauseCode: "DOMAIN_PRECONDITION_UNMET",
        expectedPattern: /newer.*Repair:/is,
      });

      const mismatchedState = newStateHome();
      seedStoreFile(mismatchedState, firstStoreId, (database) => {
        database.run(
          "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
        );
        database.run("INSERT INTO meta VALUES ('store_id', ?)", [
          secondStoreId,
        ]);
        database.run("INSERT INTO meta VALUES ('fingerprint_algorithm', '1')");
        database.run("PRAGMA user_version = 2");
      });
      await expectRefusedBothWays({
        label: "mismatched store ID",
        argv: ["chapter", "plan", "--wiki", wiki, "--record", "person_ada"],
        stateHome: mismatchedState,
        expectedCauseCode: "DOMAIN_PRECONDITION_UNMET",
        expectedPattern: /another store ID.*Repair:/is,
      });

      const busyState = newStateHome();
      const busyPath = seedStoreFile(busyState, firstStoreId, (database) => {
        database.run(
          "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
        );
        database.run("INSERT INTO meta VALUES ('store_id', ?)", [firstStoreId]);
        database.run("INSERT INTO meta VALUES ('fingerprint_algorithm', '1')");
        database.run("PRAGMA user_version = 2");
      });
      const locker = new Database(busyPath, { create: false, readwrite: true });
      locker.run("BEGIN EXCLUSIVE");
      try {
        await expectRefusedBothWays({
          label: "busy store",
          argv: ["chapter", "plan", "--wiki", wiki, "--record", "person_ada"],
          stateHome: busyState,
          expectedCauseCode: "DOMAIN_PRECONDITION_UNMET",
          expectedPattern: /busy.*Repair:/is,
        });
      } finally {
        locker.run("ROLLBACK");
        locker.close();
      }
    },
    realProcessTimeout * 2,
  );

  test(
    "treats a missing database as empty without creating a store file, leaves clean store bytes unchanged, and prints plain output",
    async () => {
      const wiki = recordedRelationshipWiki();
      const missingDbState = newStateHome();
      const expectedDbPath = storePathIn(missingDbState, firstStoreId);
      expect(existsSync(expectedDbPath)).toBe(false);

      const cli = createRefusalRunner(missingDbState);
      const missingRun = await cli.inProcess([
        "chapter",
        "plan",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
      ]);
      expect(missingRun.kind).toBe("envelope");
      if (missingRun.kind !== "envelope") {
        throw new Error("Expected envelope from chapter plan.");
      }
      expect(missingRun.exitCode, missingRun.envelope.message).toBe(0);
      expect(existsSync(expectedDbPath)).toBe(false);

      const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
      const duePlain = spawnCliPlain(
        consumerCliPath,
        ["chapter", "plan", "--wiki", wiki, "--record", "person_ada"],
        {
          timeoutMilliseconds: realProcessTimeout,
          extraEnv: {
            XDG_STATE_HOME: missingDbState,
            FIXTURE_WIKI_INGESTION: "on",
            FIXTURE_WIKI_RELATIONSHIP: "on",
            FIXTURE_WIKI_CLOCK: fixedClock,
            FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
          },
        },
      );
      expect(duePlain.exitCode, duePlain.stderr).toBe(0);
      expect(duePlain.stdout).toContain("2025-11-01 to 2025-11-30");
      expect(duePlain.stdout).toContain("2025-11");
      expect(duePlain.stdout).toContain("2026-05-15T13:00:00+01:00");
      expect(duePlain.stdout).toMatch(/\bdue\b/i);
      expect(existsSync(expectedDbPath)).toBe(false);

      const cleanState = newStateHome();
      const writer = fixtureWiki({
        environment: { XDG_STATE_HOME: cleanState },
        ingestion: true,
        relationship: defaultCombinedRelationshipSettings,
      });
      const cleanWiki = recordedRelationshipWiki({ relationship: "" });
      const put = await writer.inProcess(
        blockPutArgv(cleanWiki, {
          key: "2026-04 April",
          plain: approvedChapterPlainWith(
            "2026-04 April · Seedlings planted",
            "1 Apr to 30 Apr 2026 · 12 texts · no gaps · approved by Ada",
          ),
          appearance: "approved",
          fields: chapterFields({
            window: "2026-04-01 to 2026-04-30 Europe/Lisbon",
            counted: "12 texts",
            writtenEpisodes: "2",
            otherEpisodes: "0",
            reflections: "0",
            approved: "2026-05-02 by Ada",
          }),
        }),
      );
      expect(put.kind).toBe("envelope");
      if (put.kind !== "envelope") {
        throw new Error("Expected envelope from fixture-block put.");
      }
      expect(put.exitCode, put.envelope.message).toBe(0);

      const storePath = storePathIn(cleanState, firstStoreId);
      const bytesBefore = readFileSync(storePath);

      const notDuePlain = spawnCliPlain(
        consumerCliPath,
        ["chapter", "plan", "--wiki", cleanWiki, "--record", "person_ada"],
        {
          timeoutMilliseconds: realProcessTimeout,
          extraEnv: {
            XDG_STATE_HOME: cleanState,
            FIXTURE_WIKI_INGESTION: "on",
            FIXTURE_WIKI_RELATIONSHIP: "on",
            FIXTURE_WIKI_CLOCK: fixedClock,
            FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
          },
        },
      );
      expect(notDuePlain.exitCode, notDuePlain.stderr).toBe(0);
      expect(notDuePlain.stdout).toContain("2026-05-01 to 2026-05-15");
      expect(notDuePlain.stdout).toContain("2026-05");
      expect(notDuePlain.stdout).toContain("2026-06-01");
      expect(notDuePlain.stdout).toMatch(/not due/i);

      const bytesAfter = readFileSync(storePath);
      expect(Buffer.compare(bytesBefore, bytesAfter)).toBe(0);
    },
    realProcessTimeout,
  );
});

import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  secondStoreId,
  storeFolderIn,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { surfaceForSinglePerson } from "./support/seal-check.ts";

describe("spec X check 4: store and identity refusals in family check", () => {
  test("refuses with exit 3 and repair when item-store-id.json is invalid", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      rawIdentity: JSON.stringify({ version: 1, storeId: "not-a-uuid" }),
    });
    const surface = surfaceForSinglePerson(true);
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });

    const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.result.data).toBeNull();
    expect(run.envelope.message).toContain("item-store-id.json");
    expect(run.envelope.message).toContain("Repair:");
  });

  test("refuses with exit 3 and repair when the item store file is corrupt", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({ storeId: firstStoreId });
    mkdirSync(storeFolderIn(stateHome), { recursive: true });
    writeFileSync(
      storePathIn(stateHome, firstStoreId),
      "not a sqlite database at all",
    );
    const surface = surfaceForSinglePerson(true);
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });

    const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.result.data).toBeNull();
    expect(run.envelope.message).toContain("corrupt");
    expect(run.envelope.message).toContain("Repair:");
  });

  test("refuses with exit 3 and repair when the item store is busy", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({ storeId: firstStoreId });
    mkdirSync(storeFolderIn(stateHome), { recursive: true });
    const dbPath = storePathIn(stateHome, firstStoreId);
    const locker = new Database(dbPath, { create: true, readwrite: true });
    locker.run("PRAGMA user_version = 2");
    locker.run("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
    locker.run("INSERT INTO meta VALUES ('store_id', ?)", [firstStoreId]);
    locker.run("INSERT INTO meta VALUES ('fingerprint_algorithm', '1')");
    locker.run("BEGIN EXCLUSIVE");
    try {
      const surface = surfaceForSinglePerson(true);
      const cli = fixtureWiki({
        environment: { XDG_STATE_HOME: stateHome },
        ingestion: true,
        noteSurface: () => surface,
        commandOwnedSections: ["Fixture blocks"],
      });

      const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
      expect(run.kind).toBe("envelope");
      if (run.kind !== "envelope") return;
      expect(run.exitCode).toBe(3);
      expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
      expect(run.envelope.result.data).toBeNull();
      expect(run.envelope.message).toContain("busy");
      expect(run.envelope.message).toContain("Repair:");
    } finally {
      locker.run("ROLLBACK");
      locker.close();
    }
  });

  test("refuses with exit 3 and repair when the item store format version is newer than this core", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({ storeId: firstStoreId });
    mkdirSync(storeFolderIn(stateHome), { recursive: true });
    const dbPath = storePathIn(stateHome, firstStoreId);
    const newerDb = new Database(dbPath, { create: true, readwrite: true });
    newerDb.run("PRAGMA user_version = 99");
    newerDb.run(
      "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
    );
    newerDb.run("INSERT INTO meta VALUES ('store_id', ?)", [firstStoreId]);
    newerDb.run("INSERT INTO meta VALUES ('fingerprint_algorithm', '1')");
    newerDb.close();

    const surface = surfaceForSinglePerson(true);
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });

    const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.result.data).toBeNull();
    expect(run.envelope.message).toContain("newer");
    expect(run.envelope.message).toContain("Repair:");
  });

  test("refuses with exit 3 and repair when the item store names another store ID", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({ storeId: firstStoreId });
    mkdirSync(storeFolderIn(stateHome), { recursive: true });
    const dbPath = storePathIn(stateHome, firstStoreId);
    const wrongIdDb = new Database(dbPath, { create: true, readwrite: true });
    wrongIdDb.run("PRAGMA user_version = 2");
    wrongIdDb.run(
      "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
    );
    wrongIdDb.run("INSERT INTO meta VALUES ('store_id', ?)", [secondStoreId]);
    wrongIdDb.run("INSERT INTO meta VALUES ('fingerprint_algorithm', '1')");
    wrongIdDb.close();

    const surface = surfaceForSinglePerson(true);
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });

    const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.result.data).toBeNull();
    expect(run.envelope.message).toContain("another store ID");
    expect(run.envelope.message).toContain("Repair:");
  });

  test("refuses with exit 3 and repair when the state folder cannot be resolved", async () => {
    const wiki = ingestionWiki({ storeId: firstStoreId });
    const surface = surfaceForSinglePerson(true);
    const cli = fixtureWiki({
      environment: {},
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });

    const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.result.data).toBeNull();
    expect(run.envelope.message).toContain("state folder cannot be resolved");
    expect(run.envelope.message).toContain("Repair:");
  });
});

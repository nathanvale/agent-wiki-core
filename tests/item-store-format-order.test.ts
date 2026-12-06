import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import {
  openItemStoreForPush,
  readingStore,
  storeUpgradeSteps,
} from "../src/shared/item-store/database.ts";
import { writeNewerFormatStore } from "./support/ingestion-store-faults.ts";
import {
  firstStoreId,
  newStateHome,
  readPragmaUserVersion,
  secondStoreId,
  storeFolderIn,
  storePathIn,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";

describe("item store upgrade step order and new store format version", () => {
  test("storeUpgradeSteps are numbered 1 to N with no gap or repeat and match a new store initialized through openItemStoreForPush", () => {
    const versions = storeUpgradeSteps.map((step) => step.version);
    expect(versions.length).toBeGreaterThan(0);

    const expectedSequence = Array.from(
      { length: versions.length },
      (_, index) => index + 1,
    );
    expect(versions).toEqual(expectedSequence);

    const latestVersion = versions.at(-1);
    expect(latestVersion).toBe(versions.length);
    if (latestVersion === undefined) return;

    const stateHome = newStateHome();
    const selection = storeSelectionIn(stateHome, firstStoreId);
    const opened = openItemStoreForPush(selection);
    expect(opened.kind).toBe("ok");
    if (opened.kind !== "ok") return;

    try {
      const committed = opened.store.commit(() => "initialized");
      expect(committed).toEqual({ kind: "ok", value: "initialized" });
    } finally {
      opened.store.close();
    }

    const storePath = storePathIn(stateHome, firstStoreId);
    expect(readPragmaUserVersion(storePath)).toBe(latestVersion);

    const readCurrent = readingStore(selection, () => "readable");
    expect(readCurrent).toEqual({ kind: "ok", value: "readable" });

    const newerSelection = storeSelectionIn(stateHome, secondStoreId);
    mkdirSync(storeFolderIn(stateHome), { recursive: true });
    writeNewerFormatStore(newerSelection.path, latestVersion + 1);
    const readNewer = readingStore(newerSelection, () => "unexpected");
    expect(readNewer.kind).toBe("refused");
    if (readNewer.kind === "refused") {
      expect(readNewer.reason).toBe("newer-format");
    }
  });
});

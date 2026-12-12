import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseErasureRequestId } from "../src/ingestion/erasure/rules.ts";
import { runItemStoreErasure } from "../src/shared/item-store/erasure.ts";
import {
  evidenceShowCli,
  seedEvidenceShowWiki,
  sha256File,
} from "./support/evidence-show.ts";
import { readObject } from "./support/json.ts";
import {
  epochFloorPathIn,
  firstErasureRequestId,
} from "./support/ingestion-erasure.ts";
import {
  firstStoreId,
  newStateHome,
  storeFolderIn,
  storePathIn,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import { recordedRelationshipWiki } from "./support/relationship-recorded.ts";
import { testFolder } from "./support/test-folder.ts";

function stopErasureAfterPrepare(
  stateHome: string,
  requestIdText: string,
  record: string,
): void {
  const requestId = parseErasureRequestId(requestIdText);
  if (requestId === null) throw new Error("Invalid test requestId");
  try {
    runItemStoreErasure({
      selection: storeSelectionIn(stateHome, firstStoreId),
      operationId: "op-stop-after-prepare",
      mode: { kind: "erase", requestId, record, peopleListRows: [] },
      onStep: (mark) => {
        if (mark === "after-prepare-commit") {
          throw new Error("stop-after-prepare");
        }
      },
    });
  } catch (error) {
    if (error instanceof Error && error.message === "stop-after-prepare") {
      return;
    }
    throw error;
  }
}

describe("spec M ticket 4: evidence show store and wiki refusals", () => {
  test("refuses with DOMAIN_INGESTION_ERASURE_PENDING and DOMAIN_INGESTION_STORE_BELOW_FLOOR", async () => {
    const pendingSeed = await seedEvidenceShowWiki();
    stopErasureAfterPrepare(
      pendingSeed.stateHome,
      firstErasureRequestId,
      "person_ada",
    );

    const pendingRun = await pendingSeed.cli.inProcess([
      "evidence",
      "show",
      "--wiki",
      pendingSeed.wiki,
      "--record",
      "person_ada",
    ]);
    expect(pendingRun.kind).toBe("envelope");
    if (pendingRun.kind === "envelope") {
      expect(pendingRun.exitCode, pendingRun.envelope.message).toBe(3);
      expect(pendingRun.envelope.result.causeCode).toBe(
        "DOMAIN_INGESTION_ERASURE_PENDING",
      );
    }

    const floorSeed = await seedEvidenceShowWiki();
    writeFileSync(
      epochFloorPathIn(floorSeed.stateHome, firstStoreId),
      "99\n",
      "utf8",
    );

    const floorRun = await floorSeed.cli.inProcess([
      "evidence",
      "show",
      "--wiki",
      floorSeed.wiki,
      "--record",
      "person_ada",
    ]);
    expect(floorRun.kind).toBe("envelope");
    if (floorRun.kind === "envelope") {
      expect(floorRun.exitCode, floorRun.envelope.message).toBe(3);
      expect(floorRun.envelope.result.causeCode).toBe(
        "DOMAIN_INGESTION_STORE_BELOW_FLOOR",
      );
    }
  });

  test("refuses corrupt SQLite store, missing item-store-id.json, and unreadable wiki folder", async () => {
    const wiki = recordedRelationshipWiki();

    const corruptState = newStateHome();
    mkdirSync(storeFolderIn(corruptState), { recursive: true });
    writeFileSync(
      storePathIn(corruptState, firstStoreId),
      "not a valid sqlite file",
      "utf8",
    );
    const corruptCli = evidenceShowCli({ stateHome: corruptState });
    const corruptRun = await corruptCli.inProcess([
      "evidence",
      "show",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
    ]);
    expect(corruptRun.kind).toBe("envelope");
    if (corruptRun.kind === "envelope") {
      expect(corruptRun.exitCode, corruptRun.envelope.message).not.toBe(0);
      expect(corruptRun.envelope.result.causeCode).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );
      expect(corruptRun.envelope.message).toMatch(/corrupt.*Repair:/is);
    }

    const missingIdentityWiki = recordedRelationshipWiki();
    rmSync(join(missingIdentityWiki, "item-store-id.json"));
    const missingIdentityCli = evidenceShowCli({ stateHome: newStateHome() });
    const missingIdentityRun = await missingIdentityCli.inProcess([
      "evidence",
      "show",
      "--wiki",
      missingIdentityWiki,
      "--record",
      "person_ada",
    ]);
    expect(missingIdentityRun.kind).toBe("envelope");
    if (missingIdentityRun.kind === "envelope") {
      expect(
        missingIdentityRun.exitCode,
        missingIdentityRun.envelope.message,
      ).not.toBe(0);
      expect(missingIdentityRun.envelope.result.causeCode).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );
      expect(missingIdentityRun.envelope.message).toMatch(
        /item-store-id\.json.*Repair:/is,
      );
    }

    const notAWiki = testFolder("evidence-show-not-wiki-");
    mkdirSync(notAWiki, { recursive: true });
    const notAWikiCli = evidenceShowCli({ stateHome: newStateHome() });
    const notAWikiRun = await notAWikiCli.inProcess([
      "evidence",
      "show",
      "--wiki",
      notAWiki,
      "--record",
      "person_ada",
    ]);
    expect(notAWikiRun.kind).toBe("envelope");
    if (notAWikiRun.kind === "envelope") {
      expect(notAWikiRun.exitCode, notAWikiRun.envelope.message).not.toBe(0);
      expect(notAWikiRun.envelope.result.causeCode).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );
      expect(notAWikiRun.envelope.message).toMatch(/wiki root.*wiki\//i);
    }
  });

  test("reads a chmod 0444 read-only SQLite store for whole-note and locator lookup with zero mutation", async () => {
    const { wiki, cli, storePath } = await seedEvidenceShowWiki();
    const storeBefore = sha256File(storePath);
    chmodSync(storePath, 0o444);
    try {
      const wholeRun = await cli.inProcess([
        "evidence",
        "show",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
      ]);
      expect(wholeRun.kind).toBe("envelope");
      if (wholeRun.kind === "envelope") {
        expect(wholeRun.exitCode, wholeRun.envelope.message).toBe(0);
        const data = readObject(
          wholeRun.envelope.result.data,
          "data",
          (r) => r,
        );
        expect(data["kind"]).toBe("whole-note");
      }

      const locatorRun = await cli.inProcess([
        "evidence",
        "show",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
        "--reference",
        "chat:ada-april",
      ]);
      expect(locatorRun.kind).toBe("envelope");
      if (locatorRun.kind === "envelope") {
        expect(locatorRun.exitCode, locatorRun.envelope.message).toBe(0);
        const data = readObject(
          locatorRun.envelope.result.data,
          "data",
          (r) => r,
        );
        const entry = readObject(data["entry"], "entry", (r) => r);
        expect(entry["kind"]).toBe("locator");
      }
    } finally {
      chmodSync(storePath, 0o644);
    }
    expect(sha256File(storePath)).toBe(storeBefore);
  });
});

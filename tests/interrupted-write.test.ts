import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { storeRefusalFrom } from "../src/shared/item-store/refusals.ts";
import { testTimeoutForCommands } from "./support/fixture-process.ts";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import {
  ingestionWiki,
  newStateHome,
  parseProcessEnvelope,
  pushArguments,
  resultOf,
  runCrashFixtureProcess,
  runFixtureProcess,
  storeFolderIn,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { bytesOfFolders } from "./support/rhythm-status.ts";
import { testFolder } from "./support/test-folder.ts";

const repair =
  "A push stopped part way. Run the same ingestion-batch push again; it rolls the interrupted write back and finishes.";

function killedPush(): {
  readonly stateHome: string;
  readonly wiki: string;
  readonly pushAgain: readonly string[];
} {
  const stateHome = newStateHome();
  const wiki = ingestionWiki();
  const pushAgain = pushArguments(wiki, chatBatch([chatItem("killed-push")]));
  const crashed = runCrashFixtureProcess(
    stateHome,
    pushAgain,
    "pages-written-before-commit",
  );
  expect(crashed.killed).toBe(true);
  expect(existsSync(`${storePathIn(stateHome)}-journal`)).toBe(true);
  return { stateHome, wiki, pushAgain };
}

function storeConditionsOf(stateHome: string): unknown {
  const report = runFixtureProcess(stateHome, ["state", "report", "--json"]);
  expect(report.exitCode, `${report.stderr}${report.stdout}`).toBe(0);
  return resultOf(report)["data"];
}

describe("a push killed mid-commit leaves an interrupted write", () => {
  test(
    "interrupted-write is named only where the push can finish it: a read-only store folder answers not writable (root can write it, so root gets interrupted-write), a writable one interrupted-write",
    () => {
      const { stateHome, wiki } = killedPush();
      const folder = storeFolderIn(stateHome);
      const store = storePathIn(stateHome);
      const before = bytesOfFolders([folder, wiki]);
      chmodSync(store, 0o444);
      chmodSync(`${store}-journal`, 0o444);
      chmodSync(folder, 0o555);
      let readOnly: unknown;
      try {
        readOnly = storeConditionsOf(stateHome);
      } finally {
        chmodSync(folder, 0o755);
        chmodSync(store, 0o644);
        chmodSync(`${store}-journal`, 0o644);
      }
      const permissionsHold = process.getuid?.() !== 0;
      expect(readOnly).toMatchObject({
        storeConditions: [
          {
            condition: permissionsHold ? "unreadable" : "interrupted-write",
          },
        ],
      });
      expect(JSON.stringify(readOnly)).toContain(
        permissionsHold
          ? "the store or its folder is not writable"
          : "its last write never finished",
      );
      expect(bytesOfFolders([folder, wiki])).toEqual(before);
      expect(storeConditionsOf(stateHome)).toMatchObject({
        storeConditions: [{ condition: "interrupted-write", repair }],
      });
      expect(bytesOfFolders([folder, wiki])).toEqual(before);
    },
    testTimeoutForCommands(3),
  );

  test(
    "state report names interrupted-write with its repair, reads without rolling back, and the next push clears it",
    () => {
      const { stateHome, wiki, pushAgain } = killedPush();
      const before = bytesOfFolders([storeFolderIn(stateHome), wiki]);
      const report = runFixtureProcess(stateHome, [
        "state",
        "report",
        "--json",
      ]);
      expect(report.exitCode, `${report.stderr}${report.stdout}`).toBe(0);
      expect(resultOf(report)["data"]).toMatchObject({
        storeConditions: [
          {
            condition: "interrupted-write",
            repair,
            message: `The item store cannot be used: its last write never finished. Repair: ${repair}`,
          },
        ],
      });
      expect(bytesOfFolders([storeFolderIn(stateHome), wiki])).toEqual(before);
      const healed = runFixtureProcess(stateHome, pushAgain);
      expect(healed.exitCode, healed.stderr).toBe(0);
      const after = runFixtureProcess(stateHome, ["state", "report", "--json"]);
      expect(after.exitCode, `${after.stderr}${after.stdout}`).toBe(0);
      expect(resultOf(after)["data"]).toMatchObject({ storeConditions: [] });
    },
    testTimeoutForCommands(4),
  );

  test(
    "family check refuses the killed-push store with the not-writable cause and the interrupted-write repair, changing nothing",
    () => {
      const { stateHome, wiki, pushAgain } = killedPush();
      const before = bytesOfFolders([storeFolderIn(stateHome), wiki]);
      const argv = ["family", "check", "--wiki", wiki, "--json"];
      const refused = runFixtureProcess(stateHome, argv);
      expect(refused.exitCode, `${refused.stderr}${refused.stdout}`).toBe(3);
      expect(resultOf(refused)["causeCode"]).toBe("DOMAIN_PRECONDITION_UNMET");
      expect(String(parseProcessEnvelope(refused)["message"])).toContain(
        repair,
      );
      expect(bytesOfFolders([storeFolderIn(stateHome), wiki])).toEqual(before);
      const healed = runFixtureProcess(stateHome, pushAgain);
      expect(healed.exitCode, healed.stderr).toBe(0);
      const checked = runFixtureProcess(stateHome, argv);
      expect(checked.exitCode, `${checked.stderr}${checked.stdout}`).toBe(0);
    },
    testTimeoutForCommands(4),
  );

  test(
    "rhythm status exits 0, lists interrupted-write with its repair and changes nothing; after the push runs again it lists no store problem",
    () => {
      const { stateHome, wiki, pushAgain } = killedPush();
      const before = bytesOfFolders([storeFolderIn(stateHome), wiki]);
      const argv = ["rhythm", "status", "--wiki", wiki, "--json"];
      const options = { extraEnv: { FIXTURE_WIKI_RELATIONSHIP: "on" } };
      const status = runFixtureProcess(stateHome, argv, options);
      expect(status.exitCode, `${status.stderr}${status.stdout}`).toBe(0);
      expect(resultOf(status)["data"]).toMatchObject({
        today: null,
        briefs: null,
        uncited: null,
        problems: [
          {
            raisedBy: "store",
            kind: "interrupted-write",
            detail: `The item store cannot be used: its last write never finished. Repair: ${repair}`,
            line: "A push stopped part way; run the same ingestion-batch push again.",
          },
          { raisedBy: "state-report", kind: "push" },
        ],
      });
      expect(bytesOfFolders([storeFolderIn(stateHome), wiki])).toEqual(before);
      const healed = runFixtureProcess(stateHome, pushAgain);
      expect(healed.exitCode, healed.stderr).toBe(0);
      const after = runFixtureProcess(stateHome, argv, options);
      expect(after.exitCode, `${after.stderr}${after.stdout}`).toBe(0);
      expect(resultOf(after)["data"]).toMatchObject({ problems: [] });
    },
    testTimeoutForCommands(4),
  );

  test("a writability check that fails for a reason other than access answers store-error with the reason and a repair, instead of throwing", () => {
    const notAFolder = join(testFolder("interrupted-write-"), "store-folder");
    writeFileSync(notAFolder, "a file where the store folder should be");
    const refusal = storeRefusalFrom(
      { code: "SQLITE_READONLY_ROLLBACK" },
      join(notAFolder, "store.sqlite"),
    );
    expect(refusal.reason).toBe("store-error");
    expect(refusal.message).toContain("(ENOTDIR)");
    expect(refusal.message).toContain("Repair: ");
  });
});

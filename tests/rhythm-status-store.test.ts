import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import type { NoteSurface } from "../src/note-surface/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { testTimeoutForCommands } from "./support/fixture-process.ts";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import {
  ingestionWiki,
  newStateHome,
  pushArguments,
  runCrashFixtureProcess,
  runFixtureProcess,
  storeFolderIn,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { bytesOfFolders } from "./support/rhythm-status.ts";

type Hooks = {
  beforeList: (() => void) | null;
  beforeStateReport: (() => void) | null;
};

function rhythmCli(stateHome: string, hooks: Hooks) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: defaultCombinedRelationshipSettings,
    noteSurface: (args): NoteSurface => {
      const inner = obsidianNoteSurface(args);
      return {
        ...inner,
        list: (options) => {
          hooks.beforeList?.();
          return inner.list(options);
        },
      };
    },
    stateHandle: (state) => ({
      descriptor: state.descriptor,
      history: state.history,
      transaction: state.transaction,
      report: (...args) => {
        hooks.beforeStateReport?.();
        return state.report(...args);
      },
    }),
  });
}

async function rhythmStatus(cli: ReturnType<typeof rhythmCli>, wiki: string) {
  const outcome = await cli.inProcess(["rhythm", "status", "--wiki", wiki]);
  if (outcome.kind !== "envelope") {
    throw new Error("Expected an envelope from rhythm status.");
  }
  return outcome;
}

function storedWiki(): { readonly stateHome: string; readonly wiki: string } {
  const stateHome = newStateHome();
  const wiki = ingestionWiki();
  const pushed = runFixtureProcess(
    stateHome,
    pushArguments(wiki, chatBatch([chatItem("stored")])),
  );
  expect(pushed.exitCode, pushed.stderr).toBe(0);
  return { stateHome, wiki };
}

function healedStoreWithHotJournal() {
  const stateHome = newStateHome();
  const wiki = ingestionWiki();
  const push = pushArguments(wiki, chatBatch([chatItem("killed-push")]));
  const crashed = runCrashFixtureProcess(
    stateHome,
    push,
    "pages-written-before-commit",
  );
  expect(crashed.killed).toBe(true);
  const store = storePathIn(stateHome);
  const pair = {
    store: readFileSync(store),
    journal: readFileSync(`${store}-journal`),
  };
  const healed = runFixtureProcess(stateHome, push);
  expect(healed.exitCode, healed.stderr).toBe(0);
  expect(existsSync(`${store}-journal`)).toBe(false);
  const plantHotJournal = () => {
    writeFileSync(store, pair.store);
    writeFileSync(`${store}-journal`, pair.journal);
  };
  return { stateHome, wiki, plantHotJournal };
}

describe("rhythm status reads the item store as the store answers", () => {
  test("a store that turns corrupt while records are read is a store problem of that kind, not a family-check one", async () => {
    const { stateHome, wiki } = storedWiki();
    const hooks: Hooks = { beforeList: null, beforeStateReport: null };
    const cli = rhythmCli(stateHome, hooks);
    const ready = await rhythmStatus(cli, wiki);
    expect(ready.exitCode, ready.envelope.message).toBe(0);
    expect(ready.envelope.result.data).toMatchObject({ problems: [] });
    expect(ready.envelope.result.data).not.toMatchObject({ today: null });
    hooks.beforeList = () => {
      writeFileSync(storePathIn(stateHome), "not a database at all");
    };
    const outcome = await rhythmStatus(cli, wiki);
    expect(outcome.exitCode, outcome.envelope.message).toBe(0);
    expect(outcome.envelope.result.data).toEqual({
      today: null,
      briefs: null,
      uncited: null,
      checkIn: null,
      chapters: null,
      needsOwner: null,
      pendingSuggestions: null,
      problems: [
        expect.objectContaining({ raisedBy: "store", kind: "corrupt" }),
      ],
      morningLine: outcome.envelope.message,
    });
    expect(outcome.envelope.message).toEndWith(
      "Today: unknown. Briefs rebuilt: unknown. Needs you: unknown.",
    );
  });

  test(
    "the records read opens the store read-only: a rollback journal left before it stays, and the store is named interrupted-write",
    async () => {
      const { stateHome, wiki, plantHotJournal } = healedStoreWithHotJournal();
      const hooks: Hooks = { beforeList: null, beforeStateReport: null };
      const cli = rhythmCli(stateHome, hooks);
      const ready = await rhythmStatus(cli, wiki);
      expect(ready.exitCode, ready.envelope.message).toBe(0);
      expect(ready.envelope.result.data).toMatchObject({ problems: [] });
      hooks.beforeStateReport = plantHotJournal;
      const folder = storeFolderIn(stateHome);
      const outcome = await rhythmStatus(cli, wiki);
      expect(outcome.exitCode, outcome.envelope.message).toBe(0);
      expect(outcome.envelope.result.data).toMatchObject({
        today: null,
        briefs: null,
        uncited: null,
        problems: [{ raisedBy: "store", kind: "interrupted-write" }],
      });
      expect(existsSync(`${storePathIn(stateHome)}-journal`)).toBe(true);
      const planted = bytesOfFolders([folder]);
      hooks.beforeStateReport = null;
      const again = await rhythmStatus(cli, wiki);
      expect(again.exitCode, again.envelope.message).toBe(0);
      expect(bytesOfFolders([folder])).toEqual(planted);
    },
    testTimeoutForCommands(4),
  );

  test(
    "a rollback journal found before the run closes the store to family check: interrupted-write is the one problem and the journal stays",
    async () => {
      const { stateHome, wiki, plantHotJournal } = healedStoreWithHotJournal();
      plantHotJournal();
      const hooks: Hooks = { beforeList: null, beforeStateReport: null };
      const cli = rhythmCli(stateHome, hooks);
      const folders = [storeFolderIn(stateHome), wiki];
      const before = bytesOfFolders(folders);
      const outcome = await rhythmStatus(cli, wiki);
      expect(outcome.exitCode, outcome.envelope.message).toBe(0);
      expect(outcome.envelope.result.data).toMatchObject({
        today: null,
        problems: [{ raisedBy: "store", kind: "interrupted-write" }],
      });
      expect(bytesOfFolders(folders)).toEqual(before);
    },
    testTimeoutForCommands(3),
  );
});

import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import type { NoteSurface, SurfaceMount } from "agent-wiki-core/notes";
import { createObsidianNoteSurface } from "../src/note-surface/obsidian.ts";
import type { ObsidianSurfaceHooks } from "../src/note-surface/obsidian.ts";
import {
  commandKey,
  inProcessDriver,
  killedPut,
  processDriver,
  putAsProcess,
  savedNamesIn,
  settleWiki,
  temporaryFilesIn,
} from "./support/block-marker-settle.ts";
import type { SettleWiki } from "./support/block-marker-settle.ts";
import {
  pendingHeaderValues,
  settleCompareFailures,
  storeTables,
  summaryWrite,
  writtenSummary,
} from "./support/header-settle.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

function settlePuttingTargetValuesBack(wiki: SettleWiki) {
  return (mount: SurfaceMount, hooks: ObsidianSurfaceHooks): NoteSurface => {
    const real = createObsidianNoteSurface(mount, hooks);
    return {
      get profile() {
        return real.profile;
      },
      list: (options) => real.list(options),
      read: (recordId, section, options) =>
        real.read(recordId, section, options),
      prepare: (input) => real.prepare(input),
      preflight: (prepared, signal) => real.preflight(prepared, signal),
      publish: (prepared, run) => real.publish(prepared, run),
      async landed(savedName) {
        const landed = await real.landed(savedName);
        if (!landed) return false;
        const lines = readFileSync(wiki.notePath, "utf8").split("\n");
        for (const target of pendingHeaderValues(wiki)) {
          const at = lines.findIndex((line) =>
            line.startsWith(`${target.name}:`),
          );
          if (at !== -1 && typeof target.value === "string") {
            lines[at] = `${target.name}: ${target.value}`;
          }
        }
        writeFileSync(wiki.notePath, lines.join("\n"));
        return true;
      },
      removeSavedFile: (savedName) => real.removeSavedFile(savedName),
    };
  };
}

describe("block markers check 8: the settle compare of a landed row's header values", () => {
  test(
    "block markers check 8: a field the owner changed after a landed stopped write is kept, and the settling run is refused naming it with nothing written; the row holds the header values and no field seal is stored",
    async () => {
      const result = await settleCompareFailures(() => processDriver);
      expect(result.failures).toEqual([]);
      expect(result.rowHeaderValues).toEqual([
        { name: "summary", value: writtenSummary },
      ]);
      expect(result.tables).toEqual(storeTables);
    },
    testTimeoutForCommands(3),
  );

  test(
    "block markers check 8 negative control: a settle that puts the target value back overwrites the owner's value and fails",
    async () => {
      const result = await settleCompareFailures((wiki) =>
        inProcessDriver(settlePuttingTargetValuesBack(wiki)),
      );
      expect(result.failures).toContain("the owner's summary was overwritten");
    },
    testTimeoutForCommands(3),
  );

  test(
    "block markers check 8: a landed header write whose field the owner left alone settles, and the same input is unchanged",
    () => {
      const wiki = settleWiki();
      expect(killedPut(wiki, commandKey, "after-rename", summaryWrite)).toBe(
        true,
      );
      const landed = readFileSync(wiki.notePath, "utf8");
      expect(landed).toContain(`summary: ${writtenSummary}`);
      const rerun = putAsProcess(wiki, commandKey, summaryWrite);
      expect(rerun.outcome).toBe("unchanged");
      expect(readFileSync(wiki.notePath, "utf8")).toBe(landed);
      expect(savedNamesIn(wiki)).toEqual([]);
      expect(temporaryFilesIn(wiki)).toEqual([]);
    },
    testTimeoutForCommands(3),
  );
});

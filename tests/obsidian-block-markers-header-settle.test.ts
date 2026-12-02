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
  rowKeepingDriver,
  settleCompareFailures,
  storeTables,
  summaryWrite,
  writtenSummary,
} from "./support/header-settle.ts";
import { forwardedSurface } from "./support/obsidian-note-surface.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

function settlePuttingTargetValuesBack(wiki: SettleWiki) {
  return (mount: SurfaceMount, hooks: ObsidianSurfaceHooks): NoteSurface => {
    const real = createObsidianNoteSurface(mount, hooks);
    return {
      ...forwardedSurface(real),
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
    };
  };
}

function writeKeepingTargetValues(wiki: SettleWiki) {
  return (mount: SurfaceMount, hooks: ObsidianSurfaceHooks): NoteSurface => {
    const real = createObsidianNoteSurface(mount, hooks);
    return {
      ...forwardedSurface(real),
      prepare(input) {
        const named = new Set(input.headerFields.map((field) => field.name));
        const dropped = pendingHeaderValues(wiki).flatMap((target) =>
          named.has(target.name) || typeof target.value !== "string"
            ? []
            : [{ name: target.name, value: target.value }],
        );
        return real.prepare({
          ...input,
          headerFields: [...input.headerFields, ...dropped],
        });
      },
    };
  };
}

describe("block markers check 8: the settle compare of a landed row's header values", () => {
  test(
    "block markers check 8: a field the owner changed after a landed stopped write is kept; the settling run settles the row, writes everything else, warns once and exits 0; the row held the header values and no field seal is stored",
    async () => {
      const result = await settleCompareFailures(() => processDriver);
      expect(result.failures).toEqual([]);
      expect(result.rowHeaderValues).toEqual([
        { name: "summary", value: writtenSummary },
      ]);
      expect(result.tables).toEqual(storeTables);
    },
    testTimeoutForCommands(5),
  );

  test(
    "block markers check 8 negative control: a settle that puts the target value back overwrites the owner's value and fails",
    async () => {
      const result = await settleCompareFailures((wiki) =>
        inProcessDriver(settlePuttingTargetValuesBack(wiki)),
      );
      expect(result.failures).toContain("the owner's summary was overwritten");
    },
    testTimeoutForCommands(5),
  );

  test(
    "block markers check 8 negative control: a settling run that writes the owner's field overwrites the owner's value and fails",
    async () => {
      const result = await settleCompareFailures((wiki) =>
        inProcessDriver(writeKeepingTargetValues(wiki)),
      );
      expect(result.failures).toContain("the owner's summary was overwritten");
    },
    testTimeoutForCommands(5),
  );

  test(
    "block markers check 8 negative control: a settle that keeps the landed row fails, and the next run warns again",
    async () => {
      const result = await settleCompareFailures(() =>
        rowKeepingDriver(processDriver),
      );
      expect(result.failures).toContain("the landed row was kept");
      expect(result.failures).toContain("the next run warned again");
    },
    testTimeoutForCommands(5),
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

import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { copyFileSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import type { NoteSurface, SurfaceMount } from "agent-wiki-core/notes";
import { createObsidianNoteSurface } from "../src/note-surface/obsidian.ts";
import type { ObsidianSurfaceHooks } from "../src/note-surface/obsidian.ts";
import { independentApprovedTextFailures } from "./support/approved-texts.ts";
import {
  approvedKey,
  inProcessDriver,
  settleNotePath,
  settleWiki,
} from "./support/block-marker-settle.ts";
import { storePathIn } from "./support/ingestion-wiki.ts";
import {
  generatedSettleSteps,
  sectionA,
  sectionB,
  settleSequenceFailures,
} from "./support/settle-runs.ts";
import { testFolder } from "./support/test-folder.ts";

function cleanupByPattern(
  mount: SurfaceMount,
  hooks: ObsidianSurfaceHooks,
): NoteSurface {
  const real = createObsidianNoteSurface(mount, hooks);
  const folder = dirname(join(mount.wikiRoot, settleNotePath));
  return {
    get profile() {
      return real.profile;
    },
    list: (options) => real.list(options),
    read: (recordId, section, options) => real.read(recordId, section, options),
    prepare: (input) => real.prepare(input),
    preflight: (prepared, signal) => real.preflight(prepared, signal),
    publish(prepared, run) {
      for (const name of readdirSync(folder)) {
        if (name.startsWith(".ada-example.md.") && name.endsWith(".tmp")) {
          rmSync(join(folder, name));
        }
      }
      return real.publish(prepared, run);
    },
    landed: (savedName) => real.landed(savedName),
    removeSavedFile: (savedName) => real.removeSavedFile(savedName),
  };
}

const settleSeed = 185;
const sequenceCount = 40;
const stepsPerSequence = 10;
const generationTimeoutMilliseconds = 120_000;

describe("block markers check 6: generated settle", () => {
  test(
    `block markers check 6: ${String(sequenceCount)} generated sequences (seed ${String(settleSeed)}) keep every approved text in force, overwrite no owner byte, remove no other row's temporary file and never raise pending-publication`,
    async () => {
      const failures: string[] = [];
      const kinds = new Set<string>();
      let approvedTexts = 0;
      let otherRowFiles = 0;
      let headerWritesLanded = 0;
      for (let index = 0; index < sequenceCount; index += 1) {
        const steps = generatedSettleSteps(settleSeed, index, stepsPerSequence);
        for (const step of steps) kinds.add(step.kind);
        const sequence = await settleSequenceFailures(
          createObsidianNoteSurface,
          steps,
          `sequence ${String(index)}`,
        );
        failures.push(...sequence.failures);
        approvedTexts += sequence.approvedTextsLanded;
        otherRowFiles += sequence.otherRowFilesSeen;
        headerWritesLanded += sequence.headerWritesLanded;
      }
      expect(kinds.size).toBe(6);
      expect(approvedTexts).toBeGreaterThan(sequenceCount);
      expect(otherRowFiles).toBeGreaterThan(0);
      expect(headerWritesLanded).toBeGreaterThan(0);
      expect(failures).toEqual([]);
    },
    generationTimeoutMilliseconds,
  );

  test("block markers check 6 negative control: deleting the row from a store copy makes the approved-text check fail and name the key", async () => {
    const wiki = settleWiki();
    await inProcessDriver(createObsidianNoteSurface).killedAfterRename(
      wiki,
      approvedKey,
    );
    const landed = new Map([
      [
        approvedKey,
        new Set([`### ${approvedKey}\nWe walked the harbour every Sunday.`]),
      ],
    ]);
    const storePath = storePathIn(wiki.stateHome);
    expect(
      independentApprovedTextFailures(storePath, wiki.wiki, landed),
    ).toEqual([]);
    const copyPath = join(testFolder("store-copy-"), "store.sqlite");
    copyFileSync(storePath, copyPath);
    const copy = new Database(copyPath);
    try {
      copy.run("DELETE FROM pending_publications");
    } finally {
      copy.close();
    }
    expect(
      independentApprovedTextFailures(copyPath, wiki.wiki, landed),
    ).toEqual([
      `approved text of "${approvedKey}" is in force nowhere: ${JSON.stringify(`### ${approvedKey}\nWe walked the harbour every Sunday.`)}`,
    ]);
  });

  test("block markers check 6 negative control: a cleanup that removes temporary files by pattern fails the two-section case", async () => {
    const sequence = await settleSequenceFailures(
      cleanupByPattern,
      [
        {
          kind: "write",
          section: sectionA,
          key: "2026-11 November",
          version: 1,
          killAt: "after-temp-file",
          omitOther: false,
        },
        {
          kind: "write",
          section: sectionB,
          key: "Topics",
          version: 2,
          killAt: "none",
          omitOther: false,
        },
      ],
      "two sections",
    );
    expect(sequence.failures.join("\n")).toContain(
      "another row's temporary file",
    );
  });
});

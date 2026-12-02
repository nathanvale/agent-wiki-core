import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import type { NoteSurface, NoteSurfaceFactory } from "agent-wiki-core/notes";
import {
  blockMarkersCheckOneRun,
  commandInstant,
  inProcessRunner,
  melbourneZone,
  realProcessRunner,
} from "./support/block-marker-runs.ts";
import { ingestionWiki, newStateHome } from "./support/ingestion-wiki.ts";
import { noteWithSection } from "./support/obsidian-note-surface.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

function writerOmittingEndMarkers(
  surfaceFor: NoteSurfaceFactory,
): NoteSurfaceFactory {
  return (mount) => {
    const real = surfaceFor(mount);
    return {
      get profile() {
        return real.profile;
      },
      list: (options) => real.list(options),
      read: (recordId, section, options) =>
        real.read(recordId, section, options),
      prepare: (input) => real.prepare(input),
      preflight: (prepared, signal) => real.preflight(prepared, signal),
      async publish(prepared, run) {
        const outcome = await real.publish(prepared, run);
        if (outcome.kind === "written") {
          const path = join(mount.wikiRoot, "wiki/people/ada-example.md");
          const kept = readFileSync(path, "utf8")
            .split("\n")
            .filter((line) => !line.startsWith("<!-- agent:end "));
          writeFileSync(path, kept.join("\n"));
        }
        return outcome;
      },
    } satisfies NoteSurface;
  };
}

describe("block markers check 1: a real fixture-block put writes a marked command block", () => {
  test(
    "block markers check 1: as a real process, put writes a v1 start marker, the callout and an end marker; the plain form reads back; the seal is of the sealed text; family check and note check report zero findings",
    async () => {
      const run = await blockMarkersCheckOneRun(
        realProcessRunner,
        "1 Dec 2026",
      );
      expect(run.failures).toEqual([]);
      expect(run.noteText).toContain(
        [
          "## Fixture blocks",
          "",
          "<!-- agent:start v1 Standing facts -->",
          "> [!info] Standing facts · written 1 Dec 2026",
          ">",
          "> - Likes coffee",
          "<!-- agent:end Standing facts -->",
          "",
        ].join("\n"),
      );
    },
    testTimeoutForCommands(4),
  );

  test(
    "block markers check 1 negative control: a writer that omits the end marker fails the check",
    async () => {
      const run = await blockMarkersCheckOneRun(
        inProcessRunner(writerOmittingEndMarkers(obsidianNoteSurface)),
        "1 Dec 2026",
      );
      expect(run.failures).toEqual([
        "the block is not between a v1 start marker and an end marker",
      ]);
    },
    testTimeoutForCommands(2),
  );

  test(
    `block markers check 1: a generated title note shows the local time of the machine that runs the command (${melbourneZone}) while the instant is UTC`,
    async () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki({
        notes: {
          "wiki/people/ada-example.md": noteWithSection(
            "person_ada_example",
            "Fixture blocks",
            "",
          ),
        },
      });
      const put = await realProcessRunner(stateHome, [
        "fixture-block",
        "put",
        "--wiki",
        wiki,
        "--record",
        "person_ada_example",
        "--key",
        "The story so far",
        "--plain",
        "### The story so far\n- Coffee on Sunday.",
        "--appearance",
        "generated",
        "--written-on",
        commandInstant,
      ]);
      expect(put.exitCode).toBe(0);
      const text = readFileSync(
        join(wiki, "wiki/people/ada-example.md"),
        "utf8",
      );
      expect(text).toContain(
        "> [!info] The story so far · rebuilt nightly, last 1 Dec 2:15 am\n",
      );
    },
    testTimeoutForCommands(2),
  );
});

import { parseBlockMarker } from "../src/block-marker/rules.ts";
import { endMarker, startMarker } from "./support/block-marker-notes.ts";
import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import type {
  NoteSurface,
  NoteSurfaceFactory,
  PreparedPublication,
} from "agent-wiki-core/notes";
import {
  blockMarkersCheckOneRun,
  commandInstant,
  inProcessRunner,
  melbourneZone,
  realProcessRunner,
} from "./support/block-marker-runs.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  ingestionWiki,
  newStateHome,
  storeExists,
  unfinishedCountIn,
} from "./support/ingestion-wiki.ts";
import { preparedPublication } from "../src/note-surface/rules.ts";
import {
  noteWithRawBody,
  noteWithSection,
} from "./support/obsidian-note-surface.ts";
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
            .filter((line) => parseBlockMarker(line)?.kind !== "end");
          writeFileSync(path, kept.join("\n"));
        }
        return outcome;
      },
      landed: (savedName) => real.landed(savedName),
      removeSavedFile: (savedName) => real.removeSavedFile(savedName),
    } satisfies NoteSurface;
  };
}

describe("block markers check 1: a real fixture-block put writes a marked command block", () => {
  test(
    "block markers check 1: as a real process, put writes a start marker, the callout and an end marker; the plain form reads back; the seal is of the sealed text; family check and note check report zero findings",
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
          startMarker("Standing facts"),
          "> [!info] Standing facts · written 1 Dec 2026",
          ">",
          "> - Likes coffee",
          endMarker("Standing facts"),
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
        "the block is not between a start marker and an end marker",
      ]);
    },
    testTimeoutForCommands(2),
  );

  test(
    `block markers check 1: a generated title note shows the declared time zone (${melbourneZone}) while the instant and the machine are UTC`,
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
      expect(put.exitCode, put.message).toBe(0);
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

describe("block markers check 1: the core seals the sealed text the surface reports", () => {
  test(
    "block markers check 1: publishSection refuses before any effect when the surface gives no sealed text for a put",
    async () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki();
      const surface = memoryNoteSurface({
        records: [
          {
            recordId: "person_ada_example",
            family: "person",
            sections: { "Fixture blocks": [] },
          },
        ],
      });
      const original = new Map<PreparedPublication, PreparedPublication>();
      const realPrepared = (prepared: PreparedPublication) =>
        original.get(prepared) ?? prepared;
      const unsealing: NoteSurface = {
        get profile() {
          return surface.profile;
        },
        list: (options) => surface.list(options),
        read: (recordId, section, options) =>
          surface.read(recordId, section, options),
        prepare(input) {
          const outcome = surface.prepare(input);
          if (outcome.kind !== "ok") return outcome;
          const unsealed = preparedPublication({
            recordId: outcome.prepared.recordId,
            section: outcome.prepared.section,
            intentKey: outcome.prepared.intentKey,
            changed: outcome.prepared.changed,
            targetSealedTexts: [],
          });
          original.set(unsealed, outcome.prepared);
          return { kind: "ok", prepared: unsealed };
        },
        preflight: (prepared, signal) =>
          surface.preflight(realPrepared(prepared), signal),
        publish: (prepared, run) =>
          surface.publish(realPrepared(prepared), run),
        landed: (savedName) => surface.landed(savedName),
        removeSavedFile: (savedName) => surface.removeSavedFile(savedName),
      };
      const run = await fixtureWiki({
        environment: { XDG_STATE_HOME: stateHome },
        ingestion: true,
        noteSurface: () => unsealing,
      }).inProcess([
        "fixture-block",
        "put",
        "--wiki",
        wiki,
        "--record",
        "person_ada_example",
        "--key",
        "Standing facts",
        "--plain",
        "### Standing facts\n- Likes coffee",
      ]);
      expect(run.kind).toBe("envelope");
      if (run.kind !== "envelope") return;
      expect(run.exitCode, run.envelope.message).toBe(3);
      expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
      expect(run.envelope.message).toContain(
        'The note surface gave no sealed text for block "Standing facts"',
      );
      const read = await surface.read("person_ada_example", "Fixture blocks");
      expect(read.kind === "read" ? read.note.blocks : null).toEqual([]);
      expect(storeExists(stateHome)).toBe(false);
      expect(await unfinishedCountIn(stateHome)).toBe(0);
    },
    testTimeoutForCommands(2),
  );
});

describe("block markers check 2: a key marked in two sections with the same heading", () => {
  test("block markers check 2: the key is one duplicate-block finding, not a block, and its put is refused", async () => {
    const body = (text: string) =>
      [
        "## Fixture blocks",
        "",
        startMarker("Twice"),
        `> [!info] Twice · written 1 Dec 2026`,
        endMarker("Twice"),
        "",
        text,
        "",
      ].join("\n");
    const text = noteWithRawBody(
      `${body("First copy.")}\n## My notes\n\nOwner.\n\n${body("Second copy.")}`,
    );
    const wiki = ingestionWiki({
      notes: { "wiki/people/ada-example.md": text },
    });
    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });
    const read = await surface.read("person_ada_example", "Fixture blocks");
    expect(read.kind).toBe("read");
    if (read.kind !== "read") return;
    expect(read.note.blocks).toEqual([]);
    expect(
      read.note.findings.map(
        (finding) => `${finding.kind}:${finding.block ?? ""}`,
      ),
    ).toEqual(["duplicate-block:Twice"]);
    const prepared = surface.prepare({
      base: read.note,
      edit: [
        {
          kind: "put",
          block: {
            key: "Twice",
            plain: "### Twice\n- New.",
            appearance: { kind: "draft" },
          },
        },
      ],
      headerFields: [],
      privacy: "normal",
      intentKey: "twice",
      commandIdentity: "fixture-wiki.fixture-block.put",
    });
    expect(prepared.kind === "refused" ? prepared.fault.kind : null).toBe(
      "invalid-edit",
    );
  });
});

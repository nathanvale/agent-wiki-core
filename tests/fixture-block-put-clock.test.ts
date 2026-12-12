import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  ingestionWiki,
  newStateHome,
  personNote,
  storePathIn,
} from "./support/ingestion-wiki.ts";

const recordId = "person_ada_example";
const noteRelativePath = "wiki/people/ada-example.md";
const sectionHeading = "Fixture blocks";

type BlockEntryTimeRow = {
  readonly block_key: string;
  readonly written_at: string;
};

function readBlockEntryTimes(storePath: string): readonly BlockEntryTimeRow[] {
  if (!existsSync(storePath)) return [];
  const database = new Database(storePath, { readonly: true });
  try {
    return database
      .query<BlockEntryTimeRow, []>(
        "SELECT block_key, written_at FROM block_entries ORDER BY block_key",
      )
      .all();
  } finally {
    database.close();
  }
}

function createSectionWiki(): {
  readonly wikiRoot: string;
  readonly stateHome: string;
  readonly storePath: string;
} {
  const wikiRoot = ingestionWiki({
    notes: {
      [noteRelativePath]: [
        personNote(recordId).trimEnd(),
        "",
        `## ${sectionHeading}`,
        "",
        "## My notes",
        "",
        "Owner notes stay put.",
        "",
      ].join("\n"),
    },
  });
  const stateHome = newStateHome();
  return {
    wikiRoot,
    stateHome,
    storePath: storePathIn(stateHome),
  };
}

describe("fixture-block put ingestion.clock", () => {
  test("reads a one-shot ingestion.clock once across generated instants and stamps the first instant", async () => {
    const oneShotInstants: readonly string[] = [
      "1970-01-01T00:00:00.000Z",
      "2024-02-29T23:59:59.999Z",
      "2026-06-15T12:34:56.789Z",
      "2026-12-31T23:59:59.000Z",
      "2030-01-01T00:00:00.001Z",
    ];

    for (const [index, expectedInstant] of oneShotInstants.entries()) {
      const fixture = createSectionWiki();
      let clockCalls = 0;
      const oneShotClock = (): Date => {
        clockCalls += 1;
        if (clockCalls === 1) {
          return new Date(expectedInstant);
        }
        throw new Error(`clock read twice (${String(clockCalls)})`);
      };
      const cli = fixtureWiki({
        environment: { XDG_STATE_HOME: fixture.stateHome },
        ingestion: true,
        commandOwnedSections: [sectionHeading],
        ingestionClock: oneShotClock,
      });
      const key = `One-shot ${String(index + 1)}`;
      const run = await cli.inProcess([
        "fixture-block",
        "put",
        "--wiki",
        fixture.wikiRoot,
        "--record",
        recordId,
        "--key",
        key,
        "--plain",
        `### ${key}\n\nStamped from a single ingestion.clock read.`,
      ]);
      expect(run.kind, expectedInstant).toBe("envelope");
      if (run.kind !== "envelope") return;
      expect(run.exitCode, `${expectedInstant}: ${run.envelope.message}`).toBe(
        0,
      );
      expect(run.envelope.result.causeCode, expectedInstant).toBe(
        "SUCCESS_COMPLETED",
      );
      expect(clockCalls, expectedInstant).toBe(1);
      expect(readBlockEntryTimes(fixture.storePath), expectedInstant).toEqual([
        { block_key: key, written_at: expectedInstant },
      ]);
    }
  });
});

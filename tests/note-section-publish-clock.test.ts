import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { publishSection, readSection } from "agent-wiki-core/notes";
import type { PublishOutcome } from "agent-wiki-core/notes";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  ingestionWiki,
  newStateHome,
  personNote,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { readObject, readString } from "./support/json.ts";
import { fixedTestDay } from "./support/seal-check.ts";

const recordId = "person_ada_example";
const noteRelativePath = "wiki/people/ada-example.md";
const sectionHeading = "Fixture blocks";
const commandIdentity = "fixture-wiki.fixture-block.put";

type BlockEntryTimeRow = {
  readonly block_key: string;
  readonly written_at: string;
};

type CountRow = {
  readonly count: number;
};

function sectionNote(): string {
  return [
    personNote(recordId).trimEnd(),
    "",
    `## ${sectionHeading}`,
    "",
    "## My notes",
    "",
    "Owner notes stay put.",
    "",
  ].join("\n");
}

function createSectionWiki(): {
  readonly wikiRoot: string;
  readonly stateHome: string;
  readonly storePath: string;
  readonly notePath: string;
} {
  const wikiRoot = ingestionWiki({
    extraFiles: { [noteRelativePath]: sectionNote() },
  });
  const stateHome = newStateHome();
  return {
    wikiRoot,
    stateHome,
    storePath: storePathIn(stateHome),
    notePath: join(wikiRoot, noteRelativePath),
  };
}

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

function readTableRowCount(
  storePath: string,
  table: "block_entries" | "pending_publications",
): number {
  if (!existsSync(storePath)) return 0;
  const database = new Database(storePath, { readonly: true });
  try {
    const query =
      table === "block_entries"
        ? "SELECT COUNT(*) AS count FROM block_entries"
        : "SELECT COUNT(*) AS count FROM pending_publications";
    const row = database.query<CountRow, []>(query).get();
    return row?.count ?? 0;
  } finally {
    database.close();
  }
}

async function commitSectionWithSettings(
  settings: Parameters<typeof fixtureWiki>[0],
  wikiRoot: string,
  key: string,
  operationId: string,
  writtenAt?: string,
): Promise<PublishOutcome> {
  const cli = fixtureWiki(settings);
  const access = cli.sectionAccessFor(wikiRoot);
  const read = await readSection(access, recordId, sectionHeading);
  if (read.kind !== "read") {
    throw new Error(`Section read refused: ${read.fault.kind}`);
  }
  const prepared = publishSection(access, {
    base: read.section,
    edit: [
      ...read.section.note.blocks
        .filter((block) => block.key !== key)
        .map((block) => ({ kind: "keep" as const, block })),
      {
        kind: "put",
        block: {
          key,
          plain: `### ${key}\n\nRecorded block body for ${operationId}.`,
          appearance: { kind: "command", writtenOn: fixedTestDay },
        },
      },
    ],
    headerFields: [],
    fields: {},
    privacy: "normal",
    commandIdentity,
  });
  if (prepared.kind !== "ready") {
    throw new Error(`Section publish refused: ${prepared.fault.kind}`);
  }
  return prepared.publication.commit({
    operationId,
    ...(writtenAt === undefined ? {} : { writtenAt }),
  });
}

function commitWithRawClock(
  wikiRoot: string,
  stateHome: string,
  clock: () => unknown,
  key: string,
  operationId: string,
): Promise<unknown> {
  const raw: unknown = Reflect.apply(commitSectionWithSettings, undefined, [
    {
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      commandOwnedSections: [sectionHeading],
      ingestionClock: clock,
    },
    wikiRoot,
    key,
    operationId,
  ]);
  return Promise.resolve(raw);
}

function assertClockRefusalOutcome(
  rawOutcome: unknown,
  label: string,
  expectedCause: string,
): void {
  const outcome = readObject(rawOutcome, label, (record) => record);
  expect(outcome["kind"], label).toBe("refused");
  const fault = readObject(
    outcome["fault"],
    `${label}.fault`,
    (record) => record,
  );
  expect(fault["kind"], label).toBe("unavailable");
  const repair = readString(fault["repair"], `${label}.fault.repair`);
  expect(repair, label).toContain(expectedCause);
  expect(repair, label).toContain("Repair:");
  expect(repair, label).toContain("ingestion.clock");
}

describe("section publish written_at clock", () => {
  test("publishes without writtenAt using ingestion.clock across generated fixed instants and reads stored written_at with SQL", async () => {
    const fixedInstants: readonly string[] = [
      "1970-01-01T00:00:00.000Z",
      "2024-02-29T23:59:59.999Z",
      "2026-06-15T12:34:56.789Z",
      "2026-12-31T23:59:59.000Z",
      "2030-01-01T00:00:00.001Z",
    ];
    for (const [index, expectedInstant] of fixedInstants.entries()) {
      const fixture = createSectionWiki();
      const key = `Block ${String(index + 1)}`;
      const outcome = await commitSectionWithSettings(
        {
          environment: { XDG_STATE_HOME: fixture.stateHome },
          ingestion: true,
          commandOwnedSections: [sectionHeading],
          ingestionClock: () => new Date(expectedInstant),
        },
        fixture.wikiRoot,
        key,
        `op-fixed-${String(index)}`,
      );
      expect(outcome.kind, expectedInstant).toBe("written");
      expect(readBlockEntryTimes(fixture.storePath), expectedInstant).toEqual([
        { block_key: key, written_at: expectedInstant },
      ]);
    }
  });

  test("explicit writtenAt wins over ingestion.clock, even when ingestion.clock would return another instant or throw", async () => {
    const fixture = createSectionWiki();
    const clockInstant = "2026-06-15T08:00:00.000Z";
    const explicitInstant = "2025-01-02T03:04:05.000Z";
    const controlOutcome = await commitSectionWithSettings(
      {
        environment: { XDG_STATE_HOME: fixture.stateHome },
        ingestion: true,
        commandOwnedSections: [sectionHeading],
        ingestionClock: () => new Date(clockInstant),
      },
      fixture.wikiRoot,
      "Clock control",
      "op-clock-control",
    );
    expect(controlOutcome.kind).toBe("written");
    expect(readBlockEntryTimes(fixture.storePath)).toEqual([
      { block_key: "Clock control", written_at: clockInstant },
    ]);

    const overrideOutcome = await commitSectionWithSettings(
      {
        environment: { XDG_STATE_HOME: fixture.stateHome },
        ingestion: true,
        commandOwnedSections: [sectionHeading],
        ingestionClock: () => new Date(clockInstant),
      },
      fixture.wikiRoot,
      "Explicit time",
      "op-explicit-time",
      explicitInstant,
    );
    expect(overrideOutcome.kind).toBe("written");

    let throwingClockCalls = 0;
    const throwingOverrideOutcome = await commitSectionWithSettings(
      {
        environment: { XDG_STATE_HOME: fixture.stateHome },
        ingestion: true,
        commandOwnedSections: [sectionHeading],
        ingestionClock: () => {
          throwingClockCalls += 1;
          throw new Error("should not be called when writtenAt is given");
        },
      },
      fixture.wikiRoot,
      "Explicit over throw",
      "op-explicit-over-throw",
      "2024-11-12T13:14:15.000Z",
    );
    expect(throwingOverrideOutcome.kind).toBe("written");
    expect(throwingClockCalls).toBe(0);
    expect(readBlockEntryTimes(fixture.storePath)).toEqual([
      { block_key: "Clock control", written_at: clockInstant },
      {
        block_key: "Explicit over throw",
        written_at: "2024-11-12T13:14:15.000Z",
      },
      { block_key: "Explicit time", written_at: explicitInstant },
    ]);
  });

  test("throwing ingestion.clock refuses with a SurfaceFault naming ingestion.clock and writes nothing", async () => {
    const throwingCases: readonly {
      readonly label: string;
      readonly expectedCause: string;
      readonly clock: () => Date;
    }[] = [
      {
        label: "Error with detail",
        expectedCause:
          "threw while reading the current instant (clock offline)",
        clock: () => {
          throw new Error("clock offline");
        },
      },
      {
        label: "Error with empty message",
        expectedCause: "threw while reading the current instant.",
        clock: () => {
          throw new Error("");
        },
      },
      {
        label: "TypeError thrown",
        expectedCause:
          "threw while reading the current instant (clock read failed)",
        clock: () => {
          throw new TypeError("clock read failed");
        },
      },
    ];

    const seeded = createSectionWiki();
    const seedOutcome = await commitSectionWithSettings(
      {
        environment: { XDG_STATE_HOME: seeded.stateHome },
        ingestion: true,
        commandOwnedSections: [sectionHeading],
        ingestionClock: () => new Date("2026-06-15T09:00:00.000Z"),
      },
      seeded.wikiRoot,
      "Seeded block",
      "op-seed-throw",
    );
    expect(seedOutcome.kind).toBe("written");
    const seededNoteBefore = readFileSync(seeded.notePath, "utf8");
    const seededEntriesBefore = readTableRowCount(
      seeded.storePath,
      "block_entries",
    );
    expect(seededEntriesBefore).toBe(1);

    for (const [index, entry] of throwingCases.entries()) {
      const fresh = createSectionWiki();
      const freshNoteBefore = readFileSync(fresh.notePath, "utf8");
      const freshOutcome = await commitSectionWithSettings(
        {
          environment: { XDG_STATE_HOME: fresh.stateHome },
          ingestion: true,
          commandOwnedSections: [sectionHeading],
          ingestionClock: entry.clock,
        },
        fresh.wikiRoot,
        "Refused fresh",
        `op-throw-fresh-${String(index)}`,
      );
      assertClockRefusalOutcome(freshOutcome, entry.label, entry.expectedCause);
      expect(
        readTableRowCount(fresh.storePath, "block_entries"),
        entry.label,
      ).toBe(0);
      expect(
        readTableRowCount(fresh.storePath, "pending_publications"),
        entry.label,
      ).toBe(0);
      expect(readFileSync(fresh.notePath, "utf8"), entry.label).toBe(
        freshNoteBefore,
      );

      const seededOutcome = await commitSectionWithSettings(
        {
          environment: { XDG_STATE_HOME: seeded.stateHome },
          ingestion: true,
          commandOwnedSections: [sectionHeading],
          ingestionClock: entry.clock,
        },
        seeded.wikiRoot,
        "Refused seeded",
        `op-throw-seeded-${String(index)}`,
      );
      assertClockRefusalOutcome(
        seededOutcome,
        `${entry.label} (seeded)`,
        entry.expectedCause,
      );
      expect(
        readTableRowCount(seeded.storePath, "block_entries"),
        `${entry.label} (seeded)`,
      ).toBe(seededEntriesBefore);
      expect(
        readTableRowCount(seeded.storePath, "pending_publications"),
        `${entry.label} (seeded)`,
      ).toBe(0);
      expect(
        readFileSync(seeded.notePath, "utf8"),
        `${entry.label} (seeded)`,
      ).toBe(seededNoteBefore);
    }
  });

  test("non-Date and invalid Date ingestion.clock values refuse with a SurfaceFault naming ingestion.clock and write nothing", async () => {
    const invalidCases: readonly {
      readonly label: string;
      readonly clock: () => unknown;
    }[] = [
      { label: "NaN Date", clock: () => new Date(Number.NaN) },
      { label: "unparseable Date", clock: () => new Date("not-a-date") },
      {
        label: "positive Infinity Date",
        clock: () => new Date(Number.POSITIVE_INFINITY),
      },
      {
        label: "negative Infinity Date",
        clock: () => new Date(Number.NEGATIVE_INFINITY),
      },
      { label: "ISO string", clock: () => "2026-06-15T12:00:00.000Z" },
      { label: "epoch milliseconds number", clock: () => 1_781_524_800_000 },
      { label: "null", clock: () => null },
      { label: "undefined", clock: () => undefined },
      { label: "plain object", clock: () => ({ toISOString: () => "2026" }) },
    ];

    const seeded = createSectionWiki();
    const seedOutcome = await commitSectionWithSettings(
      {
        environment: { XDG_STATE_HOME: seeded.stateHome },
        ingestion: true,
        commandOwnedSections: [sectionHeading],
        ingestionClock: () => new Date("2026-06-15T10:00:00.000Z"),
      },
      seeded.wikiRoot,
      "Seeded block",
      "op-seed-invalid",
    );
    expect(seedOutcome.kind).toBe("written");
    const seededNoteBefore = readFileSync(seeded.notePath, "utf8");
    const seededEntriesBefore = readTableRowCount(
      seeded.storePath,
      "block_entries",
    );
    expect(seededEntriesBefore).toBe(1);

    for (const [index, entry] of invalidCases.entries()) {
      const fresh = createSectionWiki();
      const freshNoteBefore = readFileSync(fresh.notePath, "utf8");
      const freshOutcome = await commitWithRawClock(
        fresh.wikiRoot,
        fresh.stateHome,
        entry.clock,
        "Refused fresh",
        `op-invalid-fresh-${String(index)}`,
      );
      assertClockRefusalOutcome(
        freshOutcome,
        entry.label,
        "returned an invalid instant",
      );
      expect(
        readTableRowCount(fresh.storePath, "block_entries"),
        entry.label,
      ).toBe(0);
      expect(
        readTableRowCount(fresh.storePath, "pending_publications"),
        entry.label,
      ).toBe(0);
      expect(readFileSync(fresh.notePath, "utf8"), entry.label).toBe(
        freshNoteBefore,
      );

      const seededOutcome = await commitWithRawClock(
        seeded.wikiRoot,
        seeded.stateHome,
        entry.clock,
        "Refused seeded",
        `op-invalid-seeded-${String(index)}`,
      );
      assertClockRefusalOutcome(
        seededOutcome,
        `${entry.label} (seeded)`,
        "returned an invalid instant",
      );
      expect(
        readTableRowCount(seeded.storePath, "block_entries"),
        `${entry.label} (seeded)`,
      ).toBe(seededEntriesBefore);
      expect(
        readTableRowCount(seeded.storePath, "pending_publications"),
        `${entry.label} (seeded)`,
      ).toBe(0);
      expect(
        readFileSync(seeded.notePath, "utf8"),
        `${entry.label} (seeded)`,
      ).toBe(seededNoteBefore);
    }
  });
});

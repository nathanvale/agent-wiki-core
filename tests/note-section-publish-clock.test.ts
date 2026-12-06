import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { publishSection, readSection } from "agent-wiki-core/notes";
import type { PreparedSectionPublication } from "agent-wiki-core/notes";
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
    notes: { [noteRelativePath]: sectionNote() },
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

function clockSettings(
  stateHome: string,
  ingestionClock: () => Date,
): Parameters<typeof fixtureWiki>[0] {
  return {
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    commandOwnedSections: [sectionHeading],
    ingestionClock,
  };
}

async function commitSectionWithSettings(
  settings: Parameters<typeof fixtureWiki>[0],
  wikiRoot: string,
  key: string,
  operationId: string,
  writtenAt?: string,
): Promise<Awaited<ReturnType<PreparedSectionPublication["commit"]>>> {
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

function fixturePutArgs(
  wikiRoot: string,
  key: string,
  plain: string,
): readonly string[] {
  return [
    "fixture-block",
    "put",
    "--wiki",
    wikiRoot,
    "--record",
    recordId,
    "--key",
    key,
    "--plain",
    plain,
  ];
}

async function seedSectionWiki(instant: string, operationId: string) {
  const seeded = createSectionWiki();
  const seedOutcome = await commitSectionWithSettings(
    clockSettings(seeded.stateHome, () => new Date(instant)),
    seeded.wikiRoot,
    "Seeded block",
    operationId,
  );
  expect(seedOutcome.kind).toBe("written");
  const noteBefore = readFileSync(seeded.notePath, "utf8");
  const entriesBefore = readTableRowCount(seeded.storePath, "block_entries");
  expect(entriesBefore).toBe(1);
  return { ...seeded, noteBefore, entriesBefore };
}

function assertNoWrite(
  fixture: { readonly storePath: string; readonly notePath: string },
  expectedEntries: number,
  noteBefore: string,
  label: string,
): void {
  expect(readTableRowCount(fixture.storePath, "block_entries"), label).toBe(
    expectedEntries,
  );
  expect(
    readTableRowCount(fixture.storePath, "pending_publications"),
    label,
  ).toBe(0);
  expect(readFileSync(fixture.notePath, "utf8"), label).toBe(noteBefore);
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
        clockSettings(fixture.stateHome, () => new Date(expectedInstant)),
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
      clockSettings(fixture.stateHome, () => new Date(clockInstant)),
      fixture.wikiRoot,
      "Clock control",
      "op-clock-control",
    );
    expect(controlOutcome.kind).toBe("written");
    expect(readBlockEntryTimes(fixture.storePath)).toEqual([
      { block_key: "Clock control", written_at: clockInstant },
    ]);

    const overrideOutcome = await commitSectionWithSettings(
      clockSettings(fixture.stateHome, () => new Date(clockInstant)),
      fixture.wikiRoot,
      "Explicit time",
      "op-explicit-time",
      explicitInstant,
    );
    expect(overrideOutcome.kind).toBe("written");

    let throwingClockCalls = 0;
    const throwingOverrideOutcome = await commitSectionWithSettings(
      clockSettings(fixture.stateHome, () => {
        throwingClockCalls += 1;
        throw new Error("should not be called when writtenAt is given");
      }),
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

    const seeded = await seedSectionWiki(
      "2026-06-15T09:00:00.000Z",
      "op-seed-throw",
    );

    for (const [index, entry] of throwingCases.entries()) {
      const fresh = createSectionWiki();
      const freshNoteBefore = readFileSync(fresh.notePath, "utf8");
      const freshOutcome = await commitSectionWithSettings(
        clockSettings(fresh.stateHome, entry.clock),
        fresh.wikiRoot,
        "Refused fresh",
        `op-throw-fresh-${String(index)}`,
      );
      assertClockRefusalOutcome(freshOutcome, entry.label, entry.expectedCause);
      assertNoWrite(fresh, 0, freshNoteBefore, entry.label);

      const seededOutcome = await commitSectionWithSettings(
        clockSettings(seeded.stateHome, entry.clock),
        seeded.wikiRoot,
        "Refused seeded",
        `op-throw-seeded-${String(index)}`,
      );
      assertClockRefusalOutcome(
        seededOutcome,
        `${entry.label} (seeded)`,
        entry.expectedCause,
      );
      assertNoWrite(
        seeded,
        seeded.entriesBefore,
        seeded.noteBefore,
        `${entry.label} (seeded)`,
      );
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

    const seeded = await seedSectionWiki(
      "2026-06-15T10:00:00.000Z",
      "op-seed-invalid",
    );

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
      assertNoWrite(fresh, 0, freshNoteBefore, entry.label);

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
      assertNoWrite(
        seeded,
        seeded.entriesBefore,
        seeded.noteBefore,
        `${entry.label} (seeded)`,
      );
    }
  });

  test("fixture-block put without time flags uses ingestion.clock and refuses a bad clock with DOMAIN_PRECONDITION_UNMET", async () => {
    const fixture = createSectionWiki();
    const fixedInstant = "2026-06-15T11:22:33.000Z";
    const okCli = fixtureWiki(
      clockSettings(fixture.stateHome, () => new Date(fixedInstant)),
    );
    const okRun = await okCli.inProcess(
      fixturePutArgs(
        fixture.wikiRoot,
        "CLI seeded",
        "### CLI seeded\n\nStamped from ingestion.clock.",
      ),
    );
    expect(okRun.kind).toBe("envelope");
    if (okRun.kind !== "envelope") return;
    expect(okRun.exitCode).toBe(0);
    expect(readBlockEntryTimes(fixture.storePath)).toEqual([
      { block_key: "CLI seeded", written_at: fixedInstant },
    ]);

    const noteBefore = readFileSync(fixture.notePath, "utf8");
    const badClocks: readonly {
      readonly label: string;
      readonly clock: () => Date;
    }[] = [
      {
        label: "throwing clock",
        clock: () => {
          throw new Error("clock offline");
        },
      },
      {
        label: "NaN Date clock",
        clock: () => new Date(Number.NaN),
      },
    ];
    for (const entry of badClocks) {
      const badCli = fixtureWiki(clockSettings(fixture.stateHome, entry.clock));
      const run = await badCli.inProcess(
        fixturePutArgs(
          fixture.wikiRoot,
          "CLI refused",
          "### CLI refused\n\nMust not write.",
        ),
      );
      expect(run.kind, entry.label).toBe("envelope");
      if (run.kind !== "envelope") return;
      expect(run.exitCode, entry.label).not.toBe(0);
      expect(run.envelope.result.causeCode, entry.label).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );
      expect(run.envelope.message, entry.label).toContain("Repair:");
      expect(run.envelope.message, entry.label).toContain("ingestion.clock");
      assertNoWrite(fixture, 1, noteBefore, entry.label);
    }
  });

  test("fixture-block put reads a one-shot ingestion.clock once across generated instants and stamps the first instant", async () => {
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
      const cli = fixtureWiki(clockSettings(fixture.stateHome, oneShotClock));
      const key = `One-shot ${String(index + 1)}`;
      const run = await cli.inProcess(
        fixturePutArgs(
          fixture.wikiRoot,
          key,
          `### ${key}\n\nStamped from a single ingestion.clock read.`,
        ),
      );
      expect(run.kind, expectedInstant).toBe("envelope");
      if (run.kind !== "envelope") return;
      expect(run.exitCode, expectedInstant).toBe(0);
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

import { Database } from "bun:sqlite";
import { expect } from "bun:test";
import type {
  runFixtureInProcess,
  runFixtureProcess,
} from "./ingestion-wiki.ts";
import { parseProcessEnvelope } from "./ingestion-wiki.ts";
import { readObject, readString } from "./json.ts";

type ObservedSummary = {
  readonly storeId: string;
  readonly storeExists: boolean;
  readonly formatVersion: number | null;
  readonly accepts: { readonly version: number; readonly addition: number };
  readonly counts: {
    readonly items: number;
    readonly itemRevisions: number;
    readonly pushReceipts: number;
  };
  readonly readThrough: number;
  readonly latestPush: {
    readonly arrivedAt: string | null;
    readonly added: number;
    readonly revised: number;
    readonly unchanged: number;
  } | null;
  readonly waiting: readonly {
    readonly record: string;
    readonly itemCount: number;
  }[];
  readonly orphaned: readonly {
    readonly record: string;
    readonly itemCount: number;
  }[];
  readonly coverage: readonly {
    readonly source: string;
    readonly record: string;
    readonly coveredTo: string;
    readonly coverageGaps: readonly {
      readonly from: string;
      readonly through: string;
    }[];
  }[];
};

function readNumberField(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`Expected finite number at ${path}.`);
  }
  return value;
}

function readBooleanField(value: unknown, path: string): boolean {
  if (typeof value !== "boolean") {
    throw new Error(`Expected boolean at ${path}.`);
  }
  return value;
}

function readRecordCounts(
  value: unknown,
  path: string,
): readonly { readonly record: string; readonly itemCount: number }[] {
  if (!Array.isArray(value)) throw new Error(`Expected array at ${path}.`);
  return value.map((entry, index) =>
    readObject(entry, `${path}[${String(index)}]`, (record, entryPath) => ({
      record: readString(record["record"], `${entryPath}.record`),
      itemCount: readNumberField(record["itemCount"], `${entryPath}.itemCount`),
    })),
  );
}

function readCoverageEntries(
  value: unknown,
  path: string,
): ObservedSummary["coverage"] {
  if (!Array.isArray(value)) throw new Error(`Expected array at ${path}.`);
  return value.map((entry, index) =>
    readObject(entry, `${path}[${String(index)}]`, (record, entryPath) => {
      const rawGaps = record["coverageGaps"];
      if (!Array.isArray(rawGaps)) {
        throw new Error(`Expected array at ${entryPath}.coverageGaps.`);
      }
      const coverageGaps = rawGaps.map((gap, gapIndex) =>
        readObject(
          gap,
          `${entryPath}.coverageGaps[${String(gapIndex)}]`,
          (gapRecord, gapPath) => ({
            from: readString(gapRecord["from"], `${gapPath}.from`),
            through: readString(gapRecord["through"], `${gapPath}.through`),
          }),
        ),
      );
      return {
        source: readString(record["source"], `${entryPath}.source`),
        record: readString(record["record"], `${entryPath}.record`),
        coveredTo: readString(record["coveredTo"], `${entryPath}.coveredTo`),
        coverageGaps,
      };
    }),
  );
}

export function readSummaryData(data: unknown): ObservedSummary {
  return readObject(data, "summary.data", (record, path) => {
    const rawFormatVersion = record["formatVersion"];
    const formatVersion =
      rawFormatVersion === null
        ? null
        : readNumberField(rawFormatVersion, `${path}.formatVersion`);
    const accepts = readObject(
      record["accepts"],
      `${path}.accepts`,
      (fields, acceptsPath) => ({
        version: readNumberField(fields["version"], `${acceptsPath}.version`),
        addition: readNumberField(
          fields["addition"],
          `${acceptsPath}.addition`,
        ),
      }),
    );
    const counts = readObject(
      record["counts"],
      `${path}.counts`,
      (fields, countsPath) => ({
        items: readNumberField(fields["items"], `${countsPath}.items`),
        itemRevisions: readNumberField(
          fields["itemRevisions"],
          `${countsPath}.itemRevisions`,
        ),
        pushReceipts: readNumberField(
          fields["pushReceipts"],
          `${countsPath}.pushReceipts`,
        ),
      }),
    );
    const rawLatest = record["latestPush"];
    const latestPush =
      rawLatest === null
        ? null
        : readObject(rawLatest, `${path}.latestPush`, (fields, latestPath) => ({
            arrivedAt:
              fields["arrivedAt"] === null
                ? null
                : readString(fields["arrivedAt"], `${latestPath}.arrivedAt`),
            added: readNumberField(fields["added"], `${latestPath}.added`),
            revised: readNumberField(
              fields["revised"],
              `${latestPath}.revised`,
            ),
            unchanged: readNumberField(
              fields["unchanged"],
              `${latestPath}.unchanged`,
            ),
          }));
    return {
      storeId: readString(record["storeId"], `${path}.storeId`),
      storeExists: readBooleanField(
        record["storeExists"],
        `${path}.storeExists`,
      ),
      formatVersion,
      accepts,
      counts,
      readThrough: readNumberField(
        record["readThrough"],
        `${path}.readThrough`,
      ),
      latestPush,
      waiting: readRecordCounts(record["waiting"], `${path}.waiting`),
      orphaned: readRecordCounts(record["orphaned"], `${path}.orphaned`),
      coverage: readCoverageEntries(record["coverage"], `${path}.coverage`),
    };
  });
}

export function assertEveryPlainInstantLabelledUtc(plainText: string): void {
  const instants = plainText.match(
    /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}|\s+UTC)?/g,
  );
  expect(instants?.length ?? 0).toBeGreaterThan(0);
  for (const instant of instants ?? []) {
    expect(instant).toMatch(/\sUTC$/);
  }
}

export function expectInProcessSummaryRefusal(
  outcome: Awaited<ReturnType<typeof runFixtureInProcess>>,
  expectedPattern: RegExp,
): void {
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") return;
  expect(outcome.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
  expect(outcome.envelope.result.data).toBeNull();
  expect(outcome.envelope.message).toContain("Repair:");
  expect(outcome.envelope.message).toMatch(expectedPattern);
}

export function expectProcessSummaryRefusal(
  run: ReturnType<typeof runFixtureProcess>,
  expectedPattern: RegExp,
): void {
  expect(run.exitCode).toBe(3);
  const envelope = parseProcessEnvelope(run);
  const message = envelope["message"];
  expect(typeof message).toBe("string");
  if (typeof message !== "string") return;
  expect(message).toContain("Repair:");
  expect(message).toMatch(expectedPattern);
  const result = envelope["result"];
  expect(typeof result === "object" && result !== null).toBe(true);
  if (typeof result === "object" && result !== null) {
    expect(Reflect.get(result, "causeCode")).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(Reflect.get(result, "data")).toBeNull();
  }
}

export function attemptSecondConnectionPush(
  storePath: string,
):
  | { readonly committed: true }
  | { readonly committed: false; readonly code: string } {
  const writer = new Database(storePath, { create: false, readwrite: true });
  try {
    writer.run("PRAGMA busy_timeout = 50");
    writer.run("BEGIN IMMEDIATE");
    writer
      .query(
        "INSERT INTO revisions (arrival, source, id, fingerprint, kind, record, locator, occurred, occurred_ms, channel, text, refers_to_from, refers_to_through, arrived_at, operation_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        2,
        "chat",
        "m-concurrent-2",
        "fp-concurrent-2",
        "message",
        "person_ada_example",
        "chat:concurrent-2",
        "2026-11-12T00:00:00Z",
        Date.UTC(2026, 10, 12, 0, 0, 0),
        "direct",
        null,
        null,
        null,
        "2026-11-12T01:00:00Z",
        "op-concurrent-2",
      );
    writer
      .query(
        "INSERT INTO receipts (operation_id, sequence, batch_fingerprint, added, revised, unchanged, highest_arrival) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run("op-concurrent-2", 2, "batch-fp-concurrent-2", 3, 0, 0, 2);
    writer
      .query(
        "INSERT INTO coverage (operation_id, source, record, from_instant, through_instant, from_ms, through_ms) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        "op-concurrent-2",
        "chat",
        "person_ada_example",
        "2026-11-10T00:00:00Z",
        "2026-11-15T00:00:00Z",
        Date.UTC(2026, 10, 10, 0, 0, 0),
        Date.UTC(2026, 10, 15, 0, 0, 0),
      );
    writer.run("COMMIT");
    return { committed: true };
  } catch (error) {
    if (writer.inTransaction) writer.run("ROLLBACK");
    const code: unknown = Reflect.get(Object(error), "code");
    return {
      committed: false,
      code: typeof code === "string" ? code : "unknown",
    };
  } finally {
    writer.close();
  }
}

export function assertExclusiveLockAvailable(storePath: string): void {
  const probe = new Database(storePath, { create: false, readwrite: true });
  try {
    probe.run("PRAGMA busy_timeout = 50");
    probe.run("BEGIN EXCLUSIVE");
    probe.run("ROLLBACK");
  } finally {
    probe.close();
  }
}

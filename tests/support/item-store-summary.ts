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
  readonly storeEpoch: number;
  readonly accepts: { readonly version: number; readonly addition: number };
  readonly counts: {
    readonly items: number;
    readonly itemRevisions: number;
    readonly retractions: number;
    readonly pushReceipts: number;
  };
  readonly nonOwnWordsTextRows: number;
  readonly readThrough: number;
  readonly latestPush:
    | {
        readonly kind: "recorded";
        readonly arrivedAt: string | null;
        readonly added: number;
        readonly revised: number;
        readonly unchanged: number;
      }
    | {
        readonly kind: "cleared";
        readonly arrivedAt: string | null;
      }
    | null;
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
  readonly parties: readonly {
    readonly source: string;
    readonly partyKeys: number;
    readonly unlinkedPartyKeys: number;
    readonly unlinkedItems: number;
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

function readPartySummaryEntries(
  value: unknown,
  path: string,
): ObservedSummary["parties"] {
  if (!Array.isArray(value)) throw new Error(`Expected array at ${path}.`);
  return value.map((entry, index) =>
    readObject(entry, `${path}[${String(index)}]`, (record, entryPath) => ({
      source: readString(record["source"], `${entryPath}.source`),
      partyKeys: readNumberField(record["partyKeys"], `${entryPath}.partyKeys`),
      unlinkedPartyKeys: readNumberField(
        record["unlinkedPartyKeys"],
        `${entryPath}.unlinkedPartyKeys`,
      ),
      unlinkedItems: readNumberField(
        record["unlinkedItems"],
        `${entryPath}.unlinkedItems`,
      ),
    })),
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
        retractions: readNumberField(
          fields["retractions"],
          `${countsPath}.retractions`,
        ),
        pushReceipts: readNumberField(
          fields["pushReceipts"],
          `${countsPath}.pushReceipts`,
        ),
      }),
    );
    const rawLatest = record["latestPush"];
    const latestPush: ObservedSummary["latestPush"] =
      rawLatest === null
        ? null
        : readObject(rawLatest, `${path}.latestPush`, (fields, latestPath) => {
            const kind = readString(fields["kind"], `${latestPath}.kind`);
            const arrivedAt =
              fields["arrivedAt"] === null
                ? null
                : readString(fields["arrivedAt"], `${latestPath}.arrivedAt`);
            if (kind === "cleared") {
              return { kind: "cleared" as const, arrivedAt };
            }
            if (kind !== "recorded") {
              throw new Error(`Unexpected latestPush kind at ${latestPath}.`);
            }
            return {
              kind: "recorded" as const,
              arrivedAt,
              added: readNumberField(fields["added"], `${latestPath}.added`),
              revised: readNumberField(
                fields["revised"],
                `${latestPath}.revised`,
              ),
              unchanged: readNumberField(
                fields["unchanged"],
                `${latestPath}.unchanged`,
              ),
            };
          });
    return {
      storeId: readString(record["storeId"], `${path}.storeId`),
      storeExists: readBooleanField(
        record["storeExists"],
        `${path}.storeExists`,
      ),
      formatVersion,
      storeEpoch: readNumberField(record["storeEpoch"], `${path}.storeEpoch`),
      accepts,
      counts,
      nonOwnWordsTextRows: readNumberField(
        record["nonOwnWordsTextRows"],
        `${path}.nonOwnWordsTextRows`,
      ),
      readThrough: readNumberField(
        record["readThrough"],
        `${path}.readThrough`,
      ),
      latestPush,
      waiting: readRecordCounts(record["waiting"], `${path}.waiting`),
      orphaned: readRecordCounts(record["orphaned"], `${path}.orphaned`),
      coverage: readCoverageEntries(record["coverage"], `${path}.coverage`),
      parties: readPartySummaryEntries(record["parties"], `${path}.parties`),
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
  expect(run.exitCode, `${run.stderr}${run.stdout}`).toBe(3);
  const envelope = parseProcessEnvelope(run);
  const message = envelope["message"];
  expect(typeof message).toBe("string");
  if (typeof message !== "string") return;
  expect(message).toContain("Repair:");
  expect(message).toMatch(expectedPattern);
  const result = envelope["result"];
  expect(typeof result).toBe("object");
  expect(result).not.toBeNull();
  if (typeof result === "object" && result !== null) {
    expect(Reflect.get(result, "causeCode")).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(Reflect.get(result, "data")).toBeNull();
  }
}

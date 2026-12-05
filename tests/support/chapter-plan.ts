import { createHash } from "node:crypto";
import { expect } from "bun:test";
import { fixtureWiki } from "../fixtures/consumer.ts";
import { firstStoreId, pushArguments } from "./ingestion-wiki.ts";
import { readObject } from "./json.ts";
import {
  approvedChapterPlainWith,
  chapterFields,
  draftChapterPlainWith,
  type RecordedBlockSpec,
} from "./relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./relationship.ts";

export function readRecordsArray(
  value: unknown,
  label: string,
): readonly Readonly<Record<string, unknown>>[] {
  if (!Array.isArray(value)) {
    throw new Error(`Expected array at ${label}.`);
  }
  return value.map((entry, index) =>
    readObject(entry, `${label}[${String(index)}]`, (record) => record),
  );
}

export const emptyEvidenceMix = {
  counted: [],
  contactEpisodes: { written: 0, other: 0, byChannel: [] },
  items: [],
} as const;

export function oracleBasis(tuple: readonly unknown[]): string {
  const digest = createHash("sha256")
    .update(JSON.stringify(tuple), "utf8")
    .digest("hex");
  return `v1:sha256:${digest}`;
}

export function oracleItemFingerprint(fields: Record<string, unknown>): string {
  const ordered = Object.entries(fields)
    .filter(([, entry]) => entry !== undefined)
    .toSorted(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  const canonical = `{${ordered
    .map(([key, value]) => {
      if (
        typeof value === "object" &&
        value !== null &&
        !Array.isArray(value)
      ) {
        const inner = Object.entries(value)
          .toSorted(([left], [right]) =>
            left < right ? -1 : left > right ? 1 : 0,
          )
          .map(
            ([innerKey, innerValue]) =>
              `${JSON.stringify(innerKey)}:${JSON.stringify(innerValue)}`,
          )
          .join(",");
        return `${JSON.stringify(key)}:{${inner}}`;
      }
      return `${JSON.stringify(key)}:${JSON.stringify(value)}`;
    })
    .join(",")}}`;
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

export function oracleEmptyPlanFields(options: {
  readonly firstLocalDate: string;
  readonly lastLocalDate: string;
  readonly timeZone: string;
  readonly gapFirstLocalDate: string;
  readonly gapLastLocalDate: string;
  readonly gapFromIso: string;
  readonly gapThroughIso: string;
  readonly summaryDates: string;
  readonly skipped?: string;
}) {
  const fromMs = String(Date.parse(options.gapFromIso));
  const throughMs = String(Date.parse(options.gapThroughIso));
  const evidenceBasis = oracleBasis([
    "chapter-evidence/v1",
    firstStoreId,
    "person_ada",
    options.timeZone,
    options.firstLocalDate,
    options.lastLocalDate,
    "0",
    [["chat", "mail", "reflection"], "reflection", ["chat", "mail"]],
    [],
    [
      ["chat", fromMs, throughMs],
      ["mail", fromMs, throughMs],
    ],
  ]);
  const skippedPart =
    options.skipped === undefined ? "" : `skipped ${options.skipped}; `;
  const gapSpan =
    options.gapFirstLocalDate === options.gapLastLocalDate
      ? options.gapFirstLocalDate
      : `${options.gapFirstLocalDate} to ${options.gapLastLocalDate}`;
  return {
    ...emptyEvidenceMix,
    coverageGaps: [
      {
        source: "chat",
        firstLocalDate: options.gapFirstLocalDate,
        lastLocalDate: options.gapLastLocalDate,
      },
      {
        source: "mail",
        firstLocalDate: options.gapFirstLocalDate,
        lastLocalDate: options.gapLastLocalDate,
      },
    ],
    readThrough: 0,
    evidenceBasis,
    summaryStem: `${options.summaryDates} · no messages · 2 gaps`,
    provenanceStem: `window ${options.firstLocalDate} to ${options.lastLocalDate} ${options.timeZone}; ${skippedPart}counted none; written episodes 0; other episodes 0; reflections 0; coverage gaps chat ${gapSpan}, mail ${gapSpan}; read-through 0; evidence basis ${evidenceBasis}`,
  };
}

export async function pushBatchInProcess(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  batch: unknown,
): Promise<void> {
  const outcome = await cli.inProcess(pushArguments(wiki, batch));
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") {
    throw new Error("Expected envelope from ingestion-batch push.");
  }
  expect(outcome.exitCode, outcome.envelope.message).toBe(0);
}

export async function runChapterPlanInProcess(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  record = "person_ada",
): Promise<unknown> {
  const outcome = await cli.inProcess([
    "chapter",
    "plan",
    "--wiki",
    wiki,
    "--record",
    record,
  ]);
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") {
    throw new Error("Expected envelope from chapter plan.");
  }
  expect(outcome.exitCode, outcome.envelope.message).toBe(0);
  expect(outcome.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
  return outcome.envelope.result.data;
}

type PlanOptions = {
  readonly wiki: string;
  readonly stateHome: string;
  readonly clock: string;
  readonly chapterLength?: "monthly" | "quarterly";
  readonly timeZone?: string;
};

export async function planInProcess(options: PlanOptions) {
  const cli = fixtureWiki({
    environment: { XDG_STATE_HOME: options.stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      ...(options.timeZone === undefined ? {} : { timeZone: options.timeZone }),
      ...(options.chapterLength === undefined
        ? {}
        : { chapterLength: options.chapterLength }),
      clock: () => new Date(options.clock),
    },
  });
  return runChapterPlanInProcess(cli, options.wiki, "person_ada");
}

export function recordedChapter(options: {
  readonly key: string;
  readonly heading: string;
  readonly summaryLine: string;
  readonly window: string;
  readonly approved: string | null;
  readonly appearance: "approved" | "draft";
  readonly skipped?: string;
  readonly readThrough?: string;
}): RecordedBlockSpec {
  const fields = chapterFields({
    window: options.window,
    ...(options.skipped === undefined ? {} : { skipped: options.skipped }),
    ...(options.readThrough === undefined
      ? {}
      : { readThrough: options.readThrough }),
    counted: "12 texts",
    writtenEpisodes: "2",
    otherEpisodes: "0",
    reflections: "0",
    approved: options.approved,
  });
  const plain =
    options.appearance === "draft"
      ? draftChapterPlainWith(options.heading, options.summaryLine)
      : approvedChapterPlainWith(options.heading, options.summaryLine);
  return {
    key: options.key,
    plain,
    appearance: options.appearance,
    fields,
  };
}

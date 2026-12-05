import { expect } from "bun:test";
import { fixtureWiki } from "../fixtures/consumer.ts";
import { pushArguments } from "./ingestion-wiki.ts";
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
  const outcome = await cli.inProcess([
    "chapter",
    "plan",
    "--wiki",
    options.wiki,
    "--record",
    "person_ada",
  ]);
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") {
    throw new Error("Expected envelope from chapter plan.");
  }
  expect(outcome.exitCode, outcome.envelope.message).toBe(0);
  expect(outcome.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
  return outcome.envelope.result.data;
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

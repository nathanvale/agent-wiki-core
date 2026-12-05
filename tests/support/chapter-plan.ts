import { expect } from "bun:test";
import { fixtureWiki } from "../fixtures/consumer.ts";
import {
  approvedChapterPlainWith,
  chapterFields,
  draftChapterPlainWith,
  type RecordedBlockSpec,
} from "./relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./relationship.ts";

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
}): RecordedBlockSpec {
  const fields = chapterFields({
    window: options.window,
    ...(options.skipped === undefined ? {} : { skipped: options.skipped }),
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

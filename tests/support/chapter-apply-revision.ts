import { Database } from "bun:sqlite";
import { expect } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { ChapterReopenStoreSeam } from "../../src/relationship/chapter-apply/prepare.ts";
import { fixtureWiki } from "../fixtures/consumer.ts";
import {
  buildDraftWithFrontMatter,
  runChapterApplyInProcess,
  setupCleanFirstChapterWiki,
  standingFactsBlock,
} from "./chapter-apply.ts";
import {
  assertUnfinishedReopenInStateReport,
  reopenProcessEnv,
  runChapterReopenInProcess,
  writeReasonFile,
} from "./chapter-reopen.ts";
import {
  buildChapterBlock,
  readPlanStems,
  writeDraftFile,
} from "./draft-audit.ts";
import {
  runFixtureCliProcess,
  startPausedFixtureProcess,
} from "./fixture-process.ts";
import { storePathIn } from "./ingestion-wiki.ts";
import { readObject, readString } from "./json.ts";
import { defaultCombinedRelationshipSettings } from "./relationship.ts";
import { commandTimeoutMilliseconds } from "./wiki.ts";

export const revisionClock = "2026-06-10T12:00:00Z";
export const revisionDay = "2026-06-10";
export const revisionReason = "Late reflection clarified the November visit.";
export const revisionThroughLine =
  "Ada is a friend from the allotment who shared soup and heirloom seeds.";

type RawBlockEntryRow = {
  readonly record_id: string;
  readonly section: string;
  readonly block_key: string;
  readonly version: number;
  readonly seal: string;
  readonly fields: string;
  readonly written_at: string;
  readonly state: string;
  readonly adapter_key: string | null;
  readonly plain_text: string | null;
};

export function readRawBlockEntriesForKey(
  storePath: string,
  blockKey: string,
): readonly RawBlockEntryRow[] {
  const db = new Database(storePath, { readonly: true });
  try {
    return db
      .query<RawBlockEntryRow, [string]>(
        "SELECT record_id, section, block_key, version, seal, fields, written_at, state, adapter_key, plain_text FROM block_entries WHERE record_id = 'person_ada' AND block_key = ? ORDER BY version ASC",
      )
      .all(blockKey);
  } finally {
    db.close();
  }
}

function locateMarkedBlockBounds(
  noteText: string,
  blockKey: string,
): {
  readonly startIdx: number;
  readonly bodyStartIdx: number;
  readonly endIdx: number;
  readonly rawEndIdx: number;
} {
  const start = `<!-- BEGIN:agent-wiki-core-block ${blockKey} -->`;
  const end = `<!-- END:agent-wiki-core-block ${blockKey} -->`;
  const startIdx = noteText.indexOf(start);
  const endIdx = noteText.indexOf(end);
  if (startIdx < 0 || endIdx <= startIdx) {
    throw new Error(`Missing marked block "${blockKey}" in note.`);
  }
  return {
    startIdx,
    bodyStartIdx: startIdx + start.length,
    endIdx,
    rawEndIdx: endIdx + end.length,
  };
}

export function extractMarkedBlockText(
  noteText: string,
  blockKey: string,
): string {
  const bounds = locateMarkedBlockBounds(noteText, blockKey);
  return noteText.slice(bounds.bodyStartIdx, bounds.endIdx).trim();
}

export function extractRawMarkedBlock(
  noteText: string,
  blockKey: string,
): string {
  const bounds = locateMarkedBlockBounds(noteText, blockKey);
  return noteText.slice(bounds.startIdx, bounds.rawEndIdx);
}

export function removeMarkedBlock(noteText: string, blockKey: string): string {
  const body = extractMarkedBlockText(noteText, blockKey);
  return noteText.replace(
    `<!-- BEGIN:agent-wiki-core-block ${blockKey} -->\n${body}\n<!-- END:agent-wiki-core-block ${blockKey} -->`,
    "",
  );
}

type RevisionInProcessOutcome = Awaited<
  ReturnType<ReturnType<typeof createRevisionCli>["inProcess"]>
>;
type RevisionEnvelopeOutcome = Extract<
  RevisionInProcessOutcome,
  { readonly kind: "envelope" }
>;

export function requireOkEnvelope(
  outcome: RevisionInProcessOutcome,
  label: string,
): RevisionEnvelopeOutcome {
  if (outcome.kind !== "envelope") {
    throw new Error(`Expected envelope for ${label}, got ${outcome.kind}.`);
  }
  if (outcome.exitCode !== 0) {
    throw new Error(
      `Expected exit 0 for ${label}, got ${String(outcome.exitCode)}: ${outcome.envelope.message}`,
    );
  }
  return outcome;
}

export function independentSealOfBlockKey(
  noteText: string,
  blockKey: string,
): string {
  const body = extractMarkedBlockText(noteText, blockKey);
  const digest = createHash("sha256").update(body, "utf8").digest("hex");
  return `v1:sha256:${digest}`;
}

export function parseFrontMatterField(
  noteText: string,
  field: string,
): string | null {
  const match = /^---\n([\s\S]*?)\n---/.exec(noteText);
  if (match?.[1] === undefined) return null;
  for (const line of match[1].split("\n")) {
    if (line.startsWith(`${field}: `)) {
      return line.slice(field.length + 2).trim();
    }
  }
  return null;
}

export function createRevisionCli(input: {
  readonly stateHome: string;
  readonly clock?: string;
  readonly chapterReopenStoreSeam?: ChapterReopenStoreSeam;
}) {
  const clockIso = input.clock ?? revisionClock;
  return fixtureWiki({
    environment: { XDG_STATE_HOME: input.stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date(clockIso),
    },
    ...(input.chapterReopenStoreSeam === undefined
      ? {}
      : { chapterReopenStoreSeam: input.chapterReopenStoreSeam }),
  });
}

export function revisionProcessEnv(
  stateHome: string,
  extra: Readonly<Record<string, string>> = {},
): Readonly<Record<string, string>> {
  return {
    ...reopenProcessEnv(stateHome),
    FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
    FIXTURE_WIKI_CLOCK: revisionClock,
    ...extra,
  };
}

export async function readRevisionPlanStems(
  cli: ReturnType<typeof createRevisionCli>,
  wiki: string,
  chapterKey: string,
) {
  const plan = await cli.inProcess([
    "chapter",
    "plan",
    "--wiki",
    wiki,
    "--record",
    "person_ada",
    "--revise",
    chapterKey,
  ]);
  expect(plan.kind).toBe("envelope");
  if (plan.kind !== "envelope") {
    throw new Error("Expected envelope from chapter plan --revise");
  }
  expect(plan.exitCode, plan.envelope.message).toBe(0);
  const data = readObject(
    plan.envelope.result.data,
    "chapter plan --revise data",
    (value) => value,
  );
  return {
    summaryStem: readString(data["summaryStem"], "summaryStem"),
    provenanceStem: readString(data["provenanceStem"], "provenanceStem"),
    summaryRevisionTail: readString(
      data["summaryRevisionTail"],
      "summaryRevisionTail",
    ),
    provenanceRevisionTail: readString(
      data["provenanceRevisionTail"],
      "provenanceRevisionTail",
    ),
    originalApprovedDate: readString(
      data["originalApprovedDate"],
      "originalApprovedDate",
    ),
    revisionReason: readString(data["revisionReason"], "revisionReason"),
  };
}

export function buildRevisedChapterBlock(input: {
  readonly heading: string;
  readonly summaryLine: string;
  readonly reason: string;
  readonly claims: readonly string[];
  readonly provenanceLine: string;
}): string {
  return [
    `### ${input.heading}`,
    input.summaryLine,
    `Revised because: ${input.reason}`,
    "",
    ...input.claims,
    `provenance: ${input.provenanceLine}`,
  ].join("\n");
}

export async function runChapterApplyReviseInProcess(input: {
  readonly cli: ReturnType<typeof createRevisionCli>;
  readonly wiki: string;
  readonly draftPath: string;
  readonly chapterKey: string;
}) {
  const result = await input.cli.inProcess([
    "chapter",
    "apply",
    "--wiki",
    input.wiki,
    "--record",
    "person_ada",
    "--draft",
    input.draftPath,
    "--revise",
    input.chapterKey,
  ]);
  expect(result.kind).toBe("envelope");
  if (result.kind !== "envelope") {
    throw new Error("Expected envelope from chapter apply --revise");
  }
  return result;
}

export async function setupTwoChapterWiki(
  options: { readonly includeStandingFacts?: boolean } = {},
) {
  const includeStandingFacts = options.includeStandingFacts === true;
  const first = await setupCleanFirstChapterWiki({ includeStandingFacts });
  const appliedFirst = await runChapterApplyInProcess(
    first.cli,
    first.wiki,
    first.draftPath,
  );
  expect(appliedFirst.exitCode, appliedFirst.envelope.message).toBe(0);

  const novPlainBlock = [
    `### ${first.stems.chapterKey} November · Seedlings planted`,
    `${first.stems.summaryStem} · approved by Ada`,
    "",
    "- Observed: We traded tomato seedlings on Saturday morning.",
  ].join("\n");

  const decStems = await readPlanStems(first.cli, first.wiki);
  const decPlainBlock = [
    `### ${decStems.chapterKey} December · Winter check-in`,
    `${decStems.summaryStem} · approved by Ada`,
    "",
    "- Observed: We checked in about winter mulch over messages.",
  ].join("\n");
  const decDraftBlock = buildChapterBlock({
    heading: `${decStems.chapterKey} December · Winter check-in`,
    summaryLine: `${decStems.summaryStem} · approved by Ada`,
    claims: ["- Observed: We checked in about winter mulch over messages."],
    provenanceLine: `${decStems.provenanceStem}; claim evidence 1: chat:1; approved ${first.closingDay} by Ada`,
  });
  const decBlocks = includeStandingFacts
    ? [standingFactsBlock(), decDraftBlock, novPlainBlock]
    : [decDraftBlock, novPlainBlock];
  const decDraftPath = writeDraftFile(
    buildDraftWithFrontMatter(
      "Ada is a friend from the allotment who shared seedlings and winter check-ins.",
      decBlocks,
    ),
  );
  const appliedDec = await runChapterApplyInProcess(
    first.cli,
    first.wiki,
    decDraftPath,
  );
  expect(appliedDec.exitCode, appliedDec.envelope.message).toBe(0);

  const storePath = storePathIn(first.stateHome);
  const cli = createRevisionCli({ stateHome: first.stateHome });
  return {
    wiki: first.wiki,
    stateHome: first.stateHome,
    notePath: first.notePath,
    storePath,
    cli,
    closingDay: first.closingDay,
    includeStandingFacts,
    novKey: first.stems.chapterKey,
    decKey: decStems.chapterKey,
    novPlainBlock,
    decPlainBlock,
    noteTextBefore: readFileSync(first.notePath, "utf8"),
  };
}

export async function openReopenForChapter(input: {
  readonly cli: ReturnType<typeof createRevisionCli>;
  readonly wiki: string;
  readonly chapterKey: string;
  readonly reason?: string;
  readonly fileName?: string;
}) {
  const reasonPath = writeReasonFile(
    input.wiki,
    `${input.reason ?? revisionReason}\n`,
    input.fileName ?? `reason-${input.chapterKey}.txt`,
  );
  const opened = await runChapterReopenInProcess(input.cli, [
    "--wiki",
    input.wiki,
    "--record",
    "person_ada",
    "--reference",
    input.chapterKey,
    "--because-file",
    reasonPath,
  ]);
  expect(opened.exitCode, opened.envelope.message).toBe(0);
  return opened;
}

export async function buildNovRevisionDraft(input: {
  readonly cli: ReturnType<typeof createRevisionCli>;
  readonly wiki: string;
  readonly novKey: string;
  readonly decPlainBlock: string;
  readonly momentTitle: string;
  readonly claim: string;
  readonly throughLine?: string;
}): Promise<string> {
  const plan = await readRevisionPlanStems(input.cli, input.wiki, input.novKey);
  const block = buildRevisedChapterBlock({
    heading: `${input.novKey} November · ${input.momentTitle}`,
    summaryLine: `${plan.summaryStem} · approved by Ada${plan.summaryRevisionTail}`,
    reason: plan.revisionReason,
    claims: [input.claim],
    provenanceLine: `${plan.provenanceStem}; claim evidence 1: chat:1; approved ${plan.originalApprovedDate} by Ada; ${plan.provenanceRevisionTail}`,
  });
  return writeDraftFile(
    buildDraftWithFrontMatter(input.throughLine ?? revisionThroughLine, [
      input.decPlainBlock,
      block,
    ]),
  );
}

export async function runRevisionConsumerProcess(input: {
  readonly stateHome: string;
  readonly argv: readonly string[];
  readonly extraEnv?: Readonly<Record<string, string>>;
}) {
  return runFixtureCliProcess({
    script: "consumer-cli.ts",
    argv: [...input.argv],
    env: revisionProcessEnv(input.stateHome, input.extraEnv ?? {}),
    timeoutMilliseconds: commandTimeoutMilliseconds,
  });
}

export async function startPausedRevisionApply(input: {
  readonly stateHome: string;
  readonly wiki: string;
  readonly draftPath: string;
  readonly chapterKey: string;
}) {
  return startPausedFixtureProcess({
    script: "crash-consumer-cli.ts",
    argv: [
      "chapter",
      "apply",
      "--wiki",
      input.wiki,
      "--record",
      "person_ada",
      "--draft",
      input.draftPath,
      "--revise",
      input.chapterKey,
      "--json",
    ],
    env: revisionProcessEnv(input.stateHome, {
      FIXTURE_PAUSE_AT: "before-transaction",
      FIXTURE_CRASH_AT: "never",
    }),
    barrier: "paused before transaction",
  });
}

export async function runRevisionCrashProcess(input: {
  readonly stateHome: string;
  readonly wiki: string;
  readonly draftPath: string;
  readonly chapterKey: string;
  readonly crashAt: "after-revision-publish" | "after-rename";
}) {
  return runFixtureCliProcess({
    script: "crash-consumer-cli.ts",
    argv: [
      "chapter",
      "apply",
      "--wiki",
      input.wiki,
      "--record",
      "person_ada",
      "--draft",
      input.draftPath,
      "--revise",
      input.chapterKey,
    ],
    env: revisionProcessEnv(input.stateHome, {
      FIXTURE_CRASH_AT: input.crashAt,
    }),
    timeoutMilliseconds: commandTimeoutMilliseconds,
  });
}

export async function assertUnfinishedApplyInStateReport(input: {
  readonly wiki: string;
  readonly stateHome: string;
  readonly storePath: string;
}): Promise<void> {
  await assertUnfinishedReopenInStateReport(input, {
    includePlainAndSummaryChecks: true,
    commandIdentity: "fixture-wiki.chapter.apply",
    env: revisionProcessEnv(input.stateHome),
    expectedNextStep:
      "Next step: run the same chapter apply command again with the same draft, or rerun chapter apply --wiki <root> --record <id> --repair.",
  });
}

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { weeklyLogHeader } from "../../src/relationship/weekly-log/rules.ts";
import { fixtureWiki } from "../fixtures/consumer.ts";
import {
  buildChapterBlock,
  buildDraftSection,
  draftAuditClock,
  draftAuditClosingDay,
  readPlanStems,
  writeDraftFile,
} from "./draft-audit.ts";
import { parseJsonRecord, readObject, readString } from "./json.ts";
import { defaultCombinedRelationshipSettings } from "./relationship.ts";
import { root, spawnCliJson, spawnCliPlain } from "./wiki.ts";

const consumerCliPath = join(root, "tests", "fixtures", "consumer-cli.ts");

export function createPatternCli(stateHome: string) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date(draftAuditClock),
    },
  });
}

function consumerEnvForPatternClaim(
  stateHome: string,
): Readonly<Record<string, string>> {
  return {
    XDG_STATE_HOME: stateHome,
    FIXTURE_WIKI_INGESTION: "on",
    FIXTURE_WIKI_RELATIONSHIP: "on",
    FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
    FIXTURE_WIKI_CLOCK: draftAuditClock,
    FIXTURE_WIKI_TIME_ZONE: "Europe/Lisbon",
  };
}

type ChapterDraftCliInput = {
  readonly subcommand: "plan" | "apply";
  readonly wiki: string;
  readonly draftPath: string;
  readonly stateHome: string;
};

function chapterDraftCliArgs(input: ChapterDraftCliInput): readonly string[] {
  return [
    "chapter",
    input.subcommand,
    "--wiki",
    input.wiki,
    "--record",
    "person_ada",
    "--draft",
    input.draftPath,
  ];
}

export function spawnChapterDraftJson(input: ChapterDraftCliInput) {
  return spawnCliJson(consumerCliPath, chapterDraftCliArgs(input), {
    extraEnv: consumerEnvForPatternClaim(input.stateHome),
  });
}

export function spawnChapterDraftPlain(input: ChapterDraftCliInput) {
  return spawnCliPlain(consumerCliPath, chapterDraftCliArgs(input), {
    extraEnv: consumerEnvForPatternClaim(input.stateHome),
  });
}

export function writeWeeklyLogRows(
  wiki: string,
  rows: readonly string[],
): void {
  const dir = join(wiki, "weekly-log");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "2026.tsv"),
    `${[weeklyLogHeader, ...rows].join("\n")}\n`,
    "utf8",
  );
}

export function createEmptyWeeklyLogFolder(wiki: string): void {
  mkdirSync(join(wiki, "weekly-log"), { recursive: true });
}

export function patternLogRow(input: {
  readonly id: string;
  readonly date: string;
  readonly week: string;
  readonly record?: string;
  readonly kind: string;
  readonly what: string;
  readonly evidence: string;
  readonly refs?: string;
  readonly level?: string;
}): string {
  return [
    input.id,
    input.date,
    input.week,
    input.record ?? "person_ada",
    input.kind,
    input.what,
    "-",
    input.evidence,
    input.refs ?? "-",
    "-",
    input.level ?? "normal",
    "-",
  ].join("\t");
}

export function addSecondPersonNote(wiki: string): void {
  writeFileSync(
    join(wiki, "wiki", "people", "sam-okafor.md"),
    [
      "---",
      "family: person",
      "title: Sam Okafor",
      "record_id: person_sam",
      'summary: "Sam is a friend from the running club."',
      "created: 2026-01-10",
      "updated: 2026-01-10",
      "status: active",
      "tags:",
      "  - wiki",
      "---",
      "",
      "## Summary",
      "",
      "Sam is a friend from the running club.",
      "",
      "## Current relationship context",
      "",
      "## Relationship",
      "",
    ].join("\n"),
    "utf8",
  );
}

export function readEnvelopeStatus(stdout: string): string {
  const envelope = parseJsonRecord(stdout, "cli stdout");
  const result = readObject(envelope["result"], "result", (r) => r);
  const data = readObject(result["data"], "result.data", (r) => r);
  return readString(data["status"], "status");
}

export function readEnvelopeFindings(
  stdout: string,
): readonly { readonly kind: string; readonly detail: string }[] {
  const envelope = parseJsonRecord(stdout, "cli stdout");
  const result = readObject(envelope["result"], "result", (r) => r);
  const data = readObject(result["data"], "result.data", (r) => r);
  const raw = Array.isArray(data["findings"])
    ? data["findings"]
    : readObject(data["draft"], "data.draft", (d) => d)["findings"];
  if (!Array.isArray(raw)) {
    throw new Error("Expected findings array in CLI envelope.");
  }
  return raw.map((item, index) =>
    readObject(item, `findings[${String(index)}]`, (fields) => ({
      kind: readString(fields["kind"], "kind"),
      detail: readString(fields["detail"], "detail"),
    })),
  );
}

export async function buildPatternDraftPath(input: {
  readonly cli: ReturnType<typeof createPatternCli>;
  readonly wiki: string;
  readonly marchPlain: string;
  readonly febPlain: string;
  readonly claimEvidence: string;
  readonly claimLine?: string;
}): Promise<string> {
  const stems = await readPlanStems(input.cli, input.wiki);
  const block = buildChapterBlock({
    heading: "2026-04 April · Steady spring rhythm",
    summaryLine: `${stems.summaryStem} · approved by Ada`,
    claims: [
      input.claimLine ??
        "- Pattern: We repair quickly after a short pause; Owner confirmed 2026-05-15",
    ],
    provenanceLine: `${stems.provenanceStem}; claim evidence 1: ${input.claimEvidence}; approved ${draftAuditClosingDay} by Ada`,
  });
  return writeDraftFile(
    buildDraftSection([block, input.marchPlain, input.febPlain], {
      summary: "Ada and I keep a steady spring rhythm.",
    }),
  );
}

export const sightingFeb = patternLogRow({
  id: "L1",
  date: "2026-02-10",
  week: "2026-W07",
  kind: "repair",
  what: "Cleared up a mix-up over tea.",
  evidence: "chapter 2026-02",
});

export const sightingMar = patternLogRow({
  id: "L2",
  date: "2026-03-10",
  week: "2026-W11",
  kind: "repair",
  what: "Reset calmly after a rushed week.",
  evidence: "chapter 2026-03",
});

const confirmedRow = patternLogRow({
  id: "L3",
  date: "2026-03-20",
  week: "2026-W12",
  kind: "pattern-confirmed",
  what: "Owner confirmed quick repair.",
  evidence: "chapter 2026-02, chapter 2026-03",
  refs: "L1, L2",
});

export const dismissedRow = patternLogRow({
  id: "L4",
  date: "2026-03-25",
  week: "2026-W13",
  kind: "pattern-dismissed",
  what: "Owner dismissed the repair pattern.",
  evidence: "chapter 2026-02, chapter 2026-03",
  refs: "L1, L2",
});

export const baseConfirmedRows: readonly string[] = [
  sightingFeb,
  sightingMar,
  confirmedRow,
];

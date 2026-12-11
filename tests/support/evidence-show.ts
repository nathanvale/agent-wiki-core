import { spyOn } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { LinkGuard } from "../../src/commands/mount.ts";
import { fixtureWiki } from "../fixtures/consumer.ts";
import { pushBatchInProcess, recordedChapter } from "./chapter-plan.ts";
import { writeArchetypeTable } from "./highest-level.ts";
import { firstStoreId, storeSelectionIn } from "./ingestion-wiki.ts";
import { linkRefA } from "./link-guard.ts";
import {
  approvedChapterPlainWith,
  briefPlain,
  chapterFields,
  writeRecordedBlocks,
} from "./relationship-recorded.ts";
import {
  defaultCombinedRelationshipSettings,
  relationshipPersonNote,
} from "./relationship.ts";
import { testFolder } from "./test-folder.ts";
import { cleanDraftRow } from "./weekly-log-apply.ts";
import { root } from "./wiki.ts";
import { setAdaArchetype } from "./withheld-rows.ts";

export const evidenceShowConsumerCliPath = join(
  root,
  "tests/fixtures/consumer-cli.ts",
);
const evidenceShowClock = "2026-05-15T12:00:00Z";
export const withheldLogSentinel = "WITHHELD_LOG_SENTINEL_ORCHARD_771";
export const reflectionTextValue = "Owner reflected on the quiet April walk.";

export function sha256File(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

export async function captureProcessRun(
  cli: ReturnType<typeof fixtureWiki>,
  argv: readonly string[],
): Promise<{
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}> {
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  const stdoutWrite = process.stdout.write.bind(process.stdout);
  const stderrWrite = process.stderr.write.bind(process.stderr);
  const captureWrite =
    (chunks: string[]) =>
    (
      chunk: string | Uint8Array,
      encodingOrCb?: BufferEncoding | ((error?: Error | null) => void),
      cb?: (error?: Error | null) => void,
    ): boolean => {
      chunks.push(
        typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk),
      );
      if (typeof encodingOrCb === "function") {
        encodingOrCb(null);
      } else if (typeof cb === "function") {
        cb(null);
      }
      return true;
    };
  process.stdout.write = captureWrite(stdoutChunks);
  process.stderr.write = captureWrite(stderrChunks);
  const processExit = spyOn(process, "exit").mockImplementation(
    (code?: number | string | null): never => {
      throw new ProcessExitRequest(Number(code ?? 0));
    },
  );
  try {
    const exitCode = await processExitCode(cli.process(argv));
    return {
      exitCode,
      stdout: stdoutChunks.join(""),
      stderr: stderrChunks.join(""),
    };
  } finally {
    processExit.mockRestore();
    process.stdout.write = stdoutWrite;
    process.stderr.write = stderrWrite;
  }
}

class ProcessExitRequest extends Error {
  readonly exitCode: number;

  constructor(exitCode: number) {
    super(`the CLI asked to exit the process with code ${String(exitCode)}`);
    this.exitCode = exitCode;
  }
}

async function processExitCode(run: Promise<number>): Promise<number> {
  try {
    return await run;
  } catch (error) {
    if (error instanceof ProcessExitRequest) return error.exitCode;
    throw error;
  }
}

export function evidenceShowCli(options: {
  readonly stateHome: string;
  readonly linkGuard?: LinkGuard;
  readonly linkGuardTimeoutMs?: number;
}) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: options.stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date(evidenceShowClock),
      ...(options.linkGuard === undefined
        ? {}
        : { linkGuard: options.linkGuard }),
      ...(options.linkGuardTimeoutMs === undefined
        ? {}
        : { linkGuardTimeoutMs: options.linkGuardTimeoutMs }),
    },
  });
}

export function consumerEnvForEvidenceShow(
  stateHome: string,
): Readonly<Record<string, string>> {
  return {
    XDG_STATE_HOME: stateHome,
    FIXTURE_WIKI_INGESTION: "on",
    FIXTURE_WIKI_RELATIONSHIP: "on",
    FIXTURE_WIKI_TIME_ZONE: "Europe/Lisbon",
    FIXTURE_WIKI_CLOCK: evidenceShowClock,
    FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
  };
}

async function appendLogRow(input: {
  readonly cli: ReturnType<typeof evidenceShowCli>;
  readonly wiki: string;
  readonly fileName: string;
  readonly fields: Parameters<typeof cleanDraftRow>[0];
}): Promise<void> {
  const draftPath = join(testFolder("evidence-show-log-"), input.fileName);
  writeFileSync(draftPath, `${cleanDraftRow(input.fields)}\n`, "utf8");
  const args = [
    "weekly-log",
    "apply",
    "--wiki",
    input.wiki,
    "--record",
    "person_ada",
    "--draft",
    draftPath,
  ];
  const result = await input.cli.inProcess(args);
  if (result.kind !== "envelope" || result.exitCode !== 0) {
    throw new Error(
      `weekly-log apply failed (${input.fileName}): ${result.kind === "envelope" ? result.envelope.message : result.kind}`,
    );
  }
}

export async function seedEvidenceShowWiki(options?: {
  readonly linkGuard?: LinkGuard;
  readonly linkGuardTimeoutMs?: number;
  readonly archetype?: "normal-layer" | "high-layer";
}) {
  const marchHeading = "2026-03 March · Spring beds cleared";
  const marchSummary =
    "1 Mar to 31 Mar 2026 · 1 text · no gaps · approved by Ada";
  const aprilHeading = "2026-04 April · Quiet planning walk";
  const aprilSummary =
    "1 Apr to 30 Apr 2026 · 1 reflection, 1 text · no gaps · approved by Ada";
  const mayDraftHeading = "2026-05 May · draft, closes 31 May";
  const mayDraftPlain = [
    `### ${mayDraftHeading}`,
    "",
    "1 May to 31 May 2026 so far · 1 text · no gaps · not yet approved",
    "",
    "- Observed: We checked in early in May.",
  ].join("\n");
  const aprilPlain = [
    `### ${aprilHeading}`,
    "",
    aprilSummary,
    "",
    "- Observed: We traded a quick text before the walk.",
    "- Owner's word: I felt calmer after the walk.",
    "- Inferred: The earlier March chapter and weekly log stayed aligned.",
    "- Observed: A cross-note reference stood behind this claim.",
  ].join("\n");
  const aprilFields = [
    chapterFields({
      window: "2026-04-01 to 2026-04-30 Europe/Lisbon",
      counted: "1 reflection, 1 text",
      writtenEpisodes: "1",
      reflections: "1",
      claimEvidence: `1: chat:ada-april, chat:missing-item | 2: reflection:ada-refl | 3: chapter 2026-03, log L1, log L2 | 4: link ${linkRefA}`,
      approved: "2026-05-01 by Ada",
    }).replace(
      "; approved 2026-05-01 by Ada",
      "; recalled ideas Quiet Harbour: Stay curious / Listen first / Name the rhythm; approved 2026-05-01 by Ada; links 1",
    ),
  ].join("");
  const mayDraftFields = [
    "window 2026-05-01 to 2026-05-31 Europe/Lisbon",
    "counted 1 text",
    "written episodes 1",
    "other episodes 0",
    "reflections 0",
    "coverage gaps none",
    "read-through 2",
    "evidence basis v2:sha256:0000000000000000000000000000000000000000000000000000000000000000",
    `claim evidence 1: chat:ada-april, link ${linkRefA}`,
  ].join("; ");

  const noteBriefPlain = briefPlain.replaceAll("2026-07", "2026-03");
  const base = await writeRecordedBlocks([
    {
      key: "The story so far",
      plain: noteBriefPlain,
      appearance: "generated",
      fields: "claim evidence 1: chapter 2026-03; read 2026-05-01",
    },
    {
      key: "2026-05 May",
      plain: mayDraftPlain,
      appearance: "draft",
      fields: mayDraftFields,
    },
    {
      key: "2026-04 April",
      plain: aprilPlain,
      appearance: "approved",
      fields: aprilFields,
    },
    recordedChapter({
      key: "2026-03 March",
      heading: marchHeading,
      summaryLine: marchSummary,
      window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
      approved: "2026-04-01 by Ada",
      appearance: "approved",
    }),
  ]);

  const notePath = join(base.wiki, "wiki/people/ada-mercer.md");
  const noteText = readFileSync(notePath, "utf8");
  const handKeptBlock =
    "\n### My notes\n\nHand-kept reminder for next coffee.\n";
  const updatedNote = noteText.includes("\n## Evidence")
    ? noteText.replace("\n## Evidence", `${handKeptBlock}\n## Evidence`)
    : `${noteText.trimEnd()}\n${handKeptBlock}`;
  writeFileSync(notePath, updatedNote, "utf8");
  writeArchetypeTable(base.wiki);
  setAdaArchetype(base.wiki, "normal-layer");
  writeFileSync(
    join(base.wiki, "wiki/people/other-person.md"),
    relationshipPersonNote({
      recordId: "person_other",
    }),
    "utf8",
  );

  const cli = evidenceShowCli({
    stateHome: base.stateHome,
    ...(options?.linkGuard === undefined
      ? {}
      : { linkGuard: options.linkGuard }),
    ...(options?.linkGuardTimeoutMs === undefined
      ? {}
      : { linkGuardTimeoutMs: options.linkGuardTimeoutMs }),
  });

  await pushBatchInProcess(cli, base.wiki, {
    version: 1,
    source: "chat",
    window: { from: "2026-04-01T00:00:00Z", through: "2026-05-01T00:00:00Z" },
    records: ["person_ada", "person_other"],
    items: [
      {
        id: "ada-april",
        kind: "interaction",
        record: "person_ada",
        channel: "direct",
        locator: "chat:ada-april",
        occurred: "2026-04-12T10:00:00Z",
      },
      {
        id: "other-april",
        kind: "interaction",
        record: "person_other",
        channel: "direct",
        locator: "chat:other-april",
        occurred: "2026-04-13T10:00:00Z",
      },
    ],
  });
  await pushBatchInProcess(cli, base.wiki, {
    version: 1,
    source: "reflection",
    window: { from: "2026-04-01T00:00:00Z", through: "2026-05-01T00:00:00Z" },
    records: ["person_ada"],
    items: [
      {
        id: "ada-refl",
        kind: "own-words",
        record: "person_ada",
        locator: "reflection:ada-refl",
        occurred: "2026-04-15T10:00:00Z",
        text: reflectionTextValue,
      },
    ],
  });

  await appendLogRow({
    cli,
    wiki: base.wiki,
    fileName: "row-l1.tsv",
    fields: {
      date: "2026-04-12",
      week: "2026-W15",
      kind: "fact-new",
      level: "normal",
      what: "Visible normal log row for April.",
      evidence: "chat:ada-april",
    },
  });
  setAdaArchetype(base.wiki, "high-layer");
  await appendLogRow({
    cli,
    wiki: base.wiki,
    fileName: "row-l2.tsv",
    fields: {
      id: "L2",
      date: "2026-04-14",
      week: "2026-W16",
      kind: "fact-new",
      level: "high",
      what: `High privacy note ${withheldLogSentinel}.`,
      evidence: "chat:ada-april",
    },
  });
  setAdaArchetype(base.wiki, options?.archetype ?? "normal-layer");

  const storePath = storeSelectionIn(base.stateHome, firstStoreId).path;
  return {
    wiki: base.wiki,
    stateHome: base.stateHome,
    cli,
    notePath,
    storePath,
    marchHeading,
    marchSummary,
    aprilHeading,
    mayDraftHeading,
    aprilPlain: approvedChapterPlainWith(aprilHeading, aprilSummary),
  };
}

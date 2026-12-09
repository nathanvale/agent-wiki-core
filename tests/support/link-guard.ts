import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { LinkGuard, LinkGuardAnswer } from "../../src/commands/mount.ts";
import { fixtureWiki } from "../fixtures/consumer.ts";
import { pushBatchInProcess, recordedChapter } from "./chapter-plan.ts";
import {
  buildChapterBlock,
  buildDraftSection,
  draftAuditClock,
  draftAuditClosingDay,
  readPlanStems,
  writeDraftFile,
} from "./draft-audit.ts";
import {
  approvedChapterPlainWith,
  briefPlain,
  writeRecordedBlocks,
} from "./relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./relationship.ts";

export const linkRefA = "x0123456789abcdef01234567";
const linkRefB = "xfedcba9876543210fedcba98";

export const linkGuardSentinels = {
  citedText: "CITED_TEXT_SENTINEL_ORCHARD_KETTLE_ALPHA",
  approvalDate: "APPROVAL_STAMP_SENTINEL_ORCHARD_Q",
  revocationDate: "REVOCATION_STAMP_SENTINEL_MEADOW_Z",
  thrownError: "GUARD_THROW_SENTINEL_LANTERN_BETA",
  bogusReturn: "GUARD_RETURN_SENTINEL_PAVILION_GAMMA",
  timeoutDetail: "GUARD_TIMEOUT_SENTINEL_CEDAR_DELTA",
  wrongCitingRecord: "WRONG_RECORD_SENTINEL_WILLOW_EPSILON",
} as const;

export const allLinkGuardSentinels: readonly string[] = [
  linkGuardSentinels.citedText,
  linkGuardSentinels.approvalDate,
  linkGuardSentinels.revocationDate,
  linkGuardSentinels.thrownError,
  linkGuardSentinels.bogusReturn,
  linkGuardSentinels.timeoutDetail,
  linkGuardSentinels.wrongCitingRecord,
];

type LinkGuardFailureMode = {
  readonly name: string;
  readonly guard?: LinkGuard;
  readonly timeoutMs?: number;
};

export function bogusLinkGuardAnswer(value: string): LinkGuardAnswer {
  const box: { answer: LinkGuardAnswer } = { answer: "unavailable" };
  Reflect.set(box, "answer", value);
  return box.answer;
}

export function buildLinkGuardFailureModes(): readonly LinkGuardFailureMode[] {
  const fixtureTable = new Map([
    [
      linkRefB,
      {
        citingRecord: "person_other",
        citedText: linkGuardSentinels.citedText,
        approvedOn: linkGuardSentinels.approvalDate,
        revokedOn: linkGuardSentinels.revocationDate,
      },
    ],
  ]);

  const row = fixtureTable.get(linkRefB);
  if (row === undefined) {
    throw new Error("Missing link guard fixture row.");
  }

  return [
    {
      name: "unknown",
      guard: () => Promise.reject(new Error(row.approvedOn)),
    },
    {
      name: "revoked",
      guard: () =>
        Promise.reject(new Error(`${row.citedText} ${row.revokedOn}`)),
    },
    {
      name: "wrong-citing-record",
      guard: (req) =>
        req.citingRecord === row.citingRecord
          ? Promise.resolve("link-only")
          : Promise.reject(new Error(linkGuardSentinels.wrongCitingRecord)),
    },
    {
      name: "erased",
      guard: () =>
        Promise.resolve(
          bogusLinkGuardAnswer(`${row.citedText} ${row.revokedOn}`),
        ),
    },
    { name: "no-guard" },
    {
      name: "thrown-error",
      guard: () => Promise.reject(new Error(linkGuardSentinels.thrownError)),
    },
    {
      name: "hung-timeout",
      timeoutMs: 50,
      guard: ({ signal }) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener(
            "abort",
            () => {
              reject(new Error(linkGuardSentinels.timeoutDetail));
            },
            { once: true },
          );
        }),
    },
    {
      name: "bogus-return",
      guard: () =>
        Promise.resolve(bogusLinkGuardAnswer(linkGuardSentinels.bogusReturn)),
    },
  ];
}

function collectFilesRecursive(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      results.push(...collectFilesRecursive(fullPath));
    } else if (stat.isFile()) {
      results.push(fullPath);
    }
  }
  return results;
}

type CapturedInProcessRun = {
  readonly outcome: Awaited<
    ReturnType<ReturnType<typeof fixtureWiki>["inProcess"]>
  >;
  readonly stdout: string;
  readonly stderr: string;
  readonly envelopeJson: string;
};

export async function captureInProcessRun(
  cli: ReturnType<typeof fixtureWiki>,
  argv: readonly string[],
): Promise<CapturedInProcessRun> {
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  const stdoutWrite = process.stdout.write.bind(process.stdout);
  const stderrWrite = process.stderr.write.bind(process.stderr);
  process.stdout.write = (chunk: string | Uint8Array) => {
    stdoutChunks.push(
      typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk),
    );
    return true;
  };
  process.stderr.write = (chunk: string | Uint8Array) => {
    stderrChunks.push(
      typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk),
    );
    return true;
  };
  try {
    const outcome = await cli.inProcess(argv);
    const stdout = stdoutChunks.join("");
    const stderr = stderrChunks.join("");
    const envelopeJson =
      outcome.kind === "envelope" ? JSON.stringify(outcome.envelope) : "";
    return { outcome, stdout, stderr, envelopeJson };
  } finally {
    process.stdout.write = stdoutWrite;
    process.stderr.write = stderrWrite;
  }
}

export function collectZeroLeakText(
  captures: readonly CapturedInProcessRun[],
  stateHome: string,
): string {
  const captureChunks = captures.flatMap((entry) => [
    entry.stdout,
    entry.stderr,
    entry.envelopeJson,
  ]);
  const stateChunks = collectFilesRecursive(stateHome).map((file) =>
    readFileSync(file).toString("utf8"),
  );
  return [...captureChunks, ...stateChunks].join("\n");
}

export function createLinkGuardCli(options: {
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
      clock: () => new Date(draftAuditClock),
      ...(options.linkGuard === undefined
        ? {}
        : { linkGuard: options.linkGuard }),
      ...(options.linkGuardTimeoutMs === undefined
        ? {}
        : { linkGuardTimeoutMs: options.linkGuardTimeoutMs }),
    },
  });
}

export async function setupChapterLinkWiki() {
  const noteBriefPlain = briefPlain.replaceAll("2026-07", "2026-03");
  const marchHeading = "2026-03 March · Spring beds cleared";
  const marchSummary =
    "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada";
  const marchPlain = approvedChapterPlainWith(marchHeading, marchSummary);

  const base = await writeRecordedBlocks([
    {
      key: "The story so far",
      plain: noteBriefPlain,
      appearance: "generated",
      fields: "claim evidence 1: chapter 2026-03; read 2026-04-02",
    },
    recordedChapter({
      key: "2026-03 March",
      heading: marchHeading,
      summaryLine: marchSummary,
      window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
      approved: "2026-04-02 by Ada",
      appearance: "approved",
    }),
  ]);

  const seedCli = createLinkGuardCli({ stateHome: base.stateHome });
  await pushBatchInProcess(seedCli, base.wiki, {
    version: 1,
    source: "chat",
    window: { from: "2026-03-01T00:00:00Z", through: "2026-05-01T00:00:00Z" },
    records: ["person_ada"],
    items: [
      {
        id: "ada-april",
        kind: "interaction",
        record: "person_ada",
        channel: "direct",
        locator: "chat:ada-april",
        occurred: "2026-04-12T10:00:00Z",
      },
    ],
  });
  await pushBatchInProcess(seedCli, base.wiki, {
    version: 1,
    source: "reflection",
    window: { from: "2026-03-01T00:00:00Z", through: "2026-05-01T00:00:00Z" },
    records: ["person_ada"],
    items: [
      {
        id: "ada-refl",
        kind: "own-words",
        record: "person_ada",
        locator: "reflection:ada-refl",
        occurred: "2026-04-15T10:00:00Z",
        text: "Owner reflected on the April walk.",
      },
    ],
  });
  const stems = await readPlanStems(seedCli, base.wiki);
  return { ...base, noteBriefPlain, marchPlain, stems };
}

export function writeAprilDraft(input: {
  readonly noteBriefPlain: string;
  readonly marchPlain: string;
  readonly summaryStem: string;
  readonly provenanceStem: string;
  readonly claims: readonly string[];
  readonly claimEvidence: string;
  readonly linksSuffix?: string;
}): string {
  const linksPart =
    input.linksSuffix === undefined ? "" : `; ${input.linksSuffix}`;
  const aprilBlock = buildChapterBlock({
    heading: "2026-04 April · Quiet planning walk",
    summaryLine: `${input.summaryStem} · approved by Ada`,
    claims: input.claims,
    provenanceLine: `${input.provenanceStem}; claim evidence ${input.claimEvidence}; approved ${draftAuditClosingDay} by Ada${linksPart}`,
  });
  return writeDraftFile(
    buildDraftSection([input.noteBriefPlain, aprilBlock, input.marchPlain]),
  );
}

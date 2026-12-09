import { readdirSync, statSync } from "node:fs";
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

export function bogusLinkGuardAnswer(value: string): LinkGuardAnswer {
  const box: { answer: LinkGuardAnswer } = { answer: "unavailable" };
  Reflect.set(box, "answer", value);
  return box.answer;
}

export function collectFilesRecursive(dir: string): string[] {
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

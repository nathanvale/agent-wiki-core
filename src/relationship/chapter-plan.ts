import { basename, dirname, resolve } from "node:path";
import { command } from "agent-cli-kernel";
import type { IngestionDeclarations } from "../ingestion/rules.ts";
import type {
  NoteSurfaceFactory,
  ReadOptions,
  RecordId,
  SectionAccess,
  SectionHeading,
  SectionReadOutcome,
} from "../note-surface/rules.ts";
import { readBoundedUtf8File } from "../shared/bounded-file.ts";
import { selectItemStore } from "../shared/item-store/identity.ts";
import { readItemStore } from "../shared/item-store/read.ts";
import type { ItemStoreContents } from "../shared/item-store/read.ts";
import {
  formatInstantInTimeZone,
  localDayOf,
} from "../shared/local-day/rules.ts";
import { surfaceRefusalMessage } from "../shared/note-surface.ts";
import {
  filedRecords,
  resolveFiledRecord,
} from "../shared/record-resolution.ts";
import { sealForSealedText, sealOfBlock } from "../shared/section-seals.ts";
import { wikiStateFolders } from "../shared/state-folders.ts";
import { surfaceProfileFor } from "../shared/surface-profile.ts";
import {
  noInput,
  preconditionUnmet,
  refused,
  report,
  stringOption,
  succeeded,
  wikiOption,
  wikiStations,
  withWikiRoot,
} from "../shared/wiki-command.ts";
import {
  coverageGapsForPlan,
  evidenceBasisForPlan,
} from "./chapter-plan/evidence-basis.ts";
import type { ChapterPlanEvidenceMix } from "./chapter-plan/evidence-mix/rules.ts";
import { selectChapterPlanEvidenceMix } from "./chapter-plan/evidence-mix/rules.ts";
import type { ChapterPlanWindow } from "./chapter-plan/rules.ts";
import {
  chapterPlanPlainLines,
  lastApprovedChapter,
  planChapterWindow,
} from "./chapter-plan/rules.ts";
import { auditChapterDraft } from "./draft-audit/rules.ts";
import type { DraftAuditAnswer } from "./draft-audit/rules.ts";
import { formatProvenanceStem } from "./section/provenance/rules.ts";
import type { ProvenanceCoverageGap } from "./section/provenance/rules.ts";
import { parseRelationshipSection } from "./section/rules.ts";
import { formatSummaryStem } from "./section/summary-line/rules.ts";
import type { RelationshipSettings } from "./settings/rules.ts";

const draftLimitBytes = 4 * 1024 * 1024;

const recordOption = stringOption(
  "--record",
  "Record ID of one filed record in an enabled family.",
  true,
);

const draftOption = stringOption(
  "--draft",
  "Path to a draft relationship section file in plain form to audit against the plan.",
  false,
);

type ChapterPlanCommandOptions = {
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly sources: IngestionDeclarations["sources"];
  readonly families: readonly string[];
  readonly relationship: RelationshipSettings;
  readonly noteSurface: NoteSurfaceFactory;
  readonly sectionAccessFor: (wikiRoot: string) => SectionAccess;
  readonly readSection: (
    access: SectionAccess,
    recordId: RecordId,
    section: SectionHeading,
    options?: ReadOptions,
  ) => Promise<SectionReadOutcome>;
};

type ChapterPlanData = ChapterPlanWindow &
  ChapterPlanEvidenceMix & {
    readonly summaryNow: string | null;
    readonly cutoff: string;
    readonly coverageGaps: readonly ProvenanceCoverageGap[];
    readonly readThrough: number;
    readonly evidenceBasis: string;
    readonly summaryStem: string;
    readonly provenanceStem: string;
    readonly draft?: DraftAuditAnswer;
  };

type ChapterPlanAnswer =
  | {
      readonly kind: "ok";
      readonly message: string;
      readonly data: ChapterPlanData;
    }
  | { readonly kind: "refused"; readonly message: string };

function readSummaryNow(
  headerFields: Readonly<Record<string, unknown>>,
): string | null {
  const raw = Object.hasOwn(headerFields, "summary")
    ? headerFields["summary"]
    : undefined;
  return typeof raw === "string" ? raw : null;
}

function captureClock(
  clock: (() => Date) | undefined,
):
  | { readonly ok: true; readonly now: Date }
  | { readonly ok: false; readonly message: string } {
  const now = clock === undefined ? new Date() : clock();
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    return {
      ok: false,
      message:
        "The configured clock returned an invalid instant. Repair: return a valid Date from relationship.clock and run the command again.",
    };
  }
  return { ok: true, now };
}

type StoreReadOutcome =
  | {
      readonly ok: true;
      readonly storeId: string;
      readonly items: ItemStoreContents["items"];
      readonly coverage: ItemStoreContents["coverage"];
      readonly readThrough: number;
    }
  | { readonly ok: false; readonly message: string };

function readItemStoreForPlan(
  cli: string,
  environment: Readonly<Record<string, string | undefined>>,
  wikiRoot: string,
): StoreReadOutcome {
  const folders = wikiStateFolders(cli, environment, wikiRoot);
  if (!folders.resolved) return { ok: false, message: folders.message };
  const selected = selectItemStore(wikiRoot, folders.itemStore);
  if (!selected.ok) return { ok: false, message: selected.message };
  const stored = readItemStore(selected.selection);
  if (stored.kind === "refused") {
    return { ok: false, message: stored.message };
  }
  return {
    ok: true,
    storeId: selected.selection.storeId,
    items: stored.kind === "ok" ? stored.value.items : [],
    coverage: stored.kind === "ok" ? stored.value.coverage : [],
    readThrough: stored.kind === "ok" ? stored.value.readThrough : 0,
  };
}

async function resolveRecordForPlan(
  access: SectionAccess,
  recordId: string,
  families: readonly string[],
): Promise<string | null> {
  const listed = await filedRecords(access.surface);
  if (!listed.ok) return surfaceRefusalMessage(listed.fault);
  const resolution = resolveFiledRecord(listed.filed, recordId);
  if (resolution.kind === "one") return null;
  if (resolution.kind === "refused") {
    return surfaceRefusalMessage(resolution.fault);
  }
  if (resolution.kind === "shared") {
    return `Record "${recordId}" is shared by more than one filed record. Repair: give each filed record a unique record_id, then run the command again.`;
  }
  const familyList = families.join(", ");
  return `Record "${recordId}" was not found among filed records of enabled families (${familyList}). Repair: pass --record the record_id of one filed record in an enabled family and run the command again.`;
}

function planMessageFor(recordId: string, plan: ChapterPlanWindow): string {
  const span = `${plan.window.firstLocalDate} to ${plan.window.lastLocalDate}`;
  const status = plan.due ? "due" : `not due; closes ${plan.dueOn}`;
  return `Chapter plan for ${recordId}: ${plan.chapterKey} (${span}, ${status}).`;
}

function readDraftFile(
  rawDraftPath: string,
):
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly message: string } {
  const trimmed = rawDraftPath.trim();
  const repair = `Repair: pass --draft one regular UTF-8 markdown file of at most ${String(draftLimitBytes)} bytes.`;
  if (trimmed === "") {
    return {
      ok: false,
      message: `Draft path cannot be blank. ${repair}`,
    };
  }
  const absolute = resolve(trimmed);
  const read = readBoundedUtf8File(
    dirname(absolute),
    basename(absolute),
    draftLimitBytes,
  );
  if (!read.ok) {
    return {
      ok: false,
      message: `The draft file cannot be read (${read.reason}). ${repair}`,
    };
  }
  return { ok: true, text: read.text };
}

async function runChapterPlan(
  cli: string,
  wikiRoot: string,
  rawRecordId: string,
  rawDraftPath: string | undefined,
  options: ChapterPlanCommandOptions,
): Promise<ChapterPlanAnswer> {
  const recordId = rawRecordId.trim();
  if (recordId === "") {
    return {
      kind: "refused",
      message:
        "Record ID cannot be blank. Repair: pass --record a non-empty record_id and run the command again.",
    };
  }
  let draftText: string | undefined;
  if (rawDraftPath !== undefined) {
    const draftRead = readDraftFile(rawDraftPath);
    if (!draftRead.ok) {
      return { kind: "refused", message: draftRead.message };
    }
    draftText = draftRead.text;
  }
  const timeZone = options.relationship.timeZone;
  if (timeZone === undefined) {
    return {
      kind: "refused",
      message:
        "Relationship timeZone is missing. Repair: set relationship.timeZone and run the command again.",
    };
  }
  const reflectionSource = options.relationship.reflectionSource;
  if (reflectionSource === undefined) {
    return {
      kind: "refused",
      message:
        "Relationship reflectionSource is missing. Repair: set relationship.reflectionSource and run the command again.",
    };
  }
  const clockOutcome = captureClock(options.relationship.clock);
  if (!clockOutcome.ok) {
    return { kind: "refused", message: clockOutcome.message };
  }
  const storeOutcome = readItemStoreForPlan(cli, options.environment, wikiRoot);
  if (!storeOutcome.ok) {
    return { kind: "refused", message: storeOutcome.message };
  }
  const access = options.sectionAccessFor(wikiRoot);
  const recordFault = await resolveRecordForPlan(
    access,
    recordId,
    options.families,
  );
  if (recordFault !== null) {
    return { kind: "refused", message: recordFault };
  }
  const sectionOutcome = await options.readSection(
    access,
    recordId,
    options.relationship.sectionHeading,
  );
  if (sectionOutcome.kind === "refused") {
    return {
      kind: "refused",
      message: surfaceRefusalMessage(sectionOutcome.fault),
    };
  }
  const parsed = parseRelationshipSection(
    sectionOutcome.section,
    options.relationship.sectionHeading,
    { sealOf: sealOfBlock },
  );
  const latestApproved = lastApprovedChapter(parsed);
  const today = localDayOf(clockOutcome.now, timeZone);
  const plan = planChapterWindow({
    today,
    timeZone,
    chapterLength: options.relationship.chapterLength ?? "quarterly",
    latestApprovedWindow: latestApproved?.window ?? null,
  });
  const selectedEvidence = selectChapterPlanEvidenceMix({
    items: storeOutcome.items,
    recordId,
    window: plan.window,
    timeZone,
    cutoffMilliseconds: clockOutcome.now.getTime(),
    sources: options.sources,
    writtenSources: options.relationship.writtenSources,
    reflectionSource,
    latestApprovedReadThrough: latestApproved?.readThrough ?? null,
  });
  const gaps = coverageGapsForPlan({
    coverage: storeOutcome.coverage,
    sources: options.sources,
    reflectionSource,
    recordId,
    window: plan.window,
    today,
  });
  const evidenceBasis = evidenceBasisForPlan({
    storeId: storeOutcome.storeId,
    recordId,
    window: plan.window,
    readThrough: storeOutcome.readThrough,
    sources: options.sources,
    reflectionSource,
    writtenSources: options.relationship.writtenSources,
    basisItems: selectedEvidence.basisItems,
    instantGaps: gaps.instantGaps,
  });
  const summaryStem = formatSummaryStem({
    firstLocalDate: plan.window.firstLocalDate,
    lastLocalDate: plan.window.lastLocalDate,
    soFar: !plan.due,
    counted: selectedEvidence.evidenceMix.counted,
    gapCount: gaps.localGaps.length,
  });
  const provenanceStem = formatProvenanceStem({
    window: plan.window,
    skippedSpan: plan.skippedSpan,
    counted: selectedEvidence.evidenceMix.counted,
    writtenEpisodes: selectedEvidence.evidenceMix.contactEpisodes.written,
    otherEpisodes: selectedEvidence.evidenceMix.contactEpisodes.other,
    reflections: selectedEvidence.reflectionCount,
    coverageGaps: gaps.localGaps,
    readThrough: storeOutcome.readThrough,
    evidenceBasis,
  });
  const draft =
    draftText === undefined
      ? undefined
      : auditChapterDraft({
          draftText,
          section: sectionOutcome.section,
          plan,
          summaryStem,
          provenanceStem,
          today,
          relationship: options.relationship,
          declaredSources: new Set(Object.keys(options.sources)),
          sealOf: sealOfBlock,
          sealForText: sealForSealedText,
        });
  const data: ChapterPlanData = {
    ...plan,
    ...selectedEvidence.evidenceMix,
    summaryNow: readSummaryNow(
      sectionOutcome.section.note.context.headerFields,
    ),
    cutoff: formatInstantInTimeZone(clockOutcome.now, timeZone),
    coverageGaps: gaps.localGaps,
    readThrough: storeOutcome.readThrough,
    evidenceBasis,
    summaryStem,
    provenanceStem,
    ...(draft === undefined ? {} : { draft }),
  };
  return {
    kind: "ok",
    message: planMessageFor(recordId, plan),
    data,
  };
}

export function chapterPlanFor<const Cli extends string>(
  cli: Cli,
  options: ChapterPlanCommandOptions,
) {
  const identity: `${Cli}.chapter.plan` = `${cli}.chapter.plan`;
  return command({
    identity,
    route: ["chapter", "plan"],
    summary:
      "Plan the next chapter window for one record without changing the wiki or item store.",
    input: { ...noInput, options: [wikiOption, recordOption, draftOption] },
    capabilities: {},
    stations: wikiStations(identity),
    plain: chapterPlanPlainLines,
    run: async (parsed, context) => {
      const profile = surfaceProfileFor(
        options.noteSurface,
        resolve(parsed["--wiki"]),
      );
      const outcome = await withWikiRoot(
        parsed["--wiki"],
        async (wikiRoot) =>
          runChapterPlan(
            cli,
            wikiRoot,
            parsed["--record"],
            parsed["--draft"],
            options,
          ),
        profile,
      );
      if (!outcome.ok) {
        return context.result(preconditionUnmet(identity), outcome.refusal);
      }
      if (outcome.value.kind === "refused") {
        return context.result(
          preconditionUnmet(identity),
          refused(outcome.value.message),
        );
      }
      return context.result(
        succeeded(identity),
        report(outcome.value.message, outcome.value.data),
      );
    },
  });
}

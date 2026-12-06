import { resolve } from "node:path";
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
import { formatInstantInTimeZone } from "../shared/local-day/rules.ts";
import { surfaceRefusalMessage } from "../shared/note-surface.ts";
import { sealForSealedText, sealOfBlock } from "../shared/section-seals.ts";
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
import { readClock } from "../shared/clock/rules.ts";
import type { ChapterPlanEvidenceMix } from "./chapter-plan/evidence-mix/rules.ts";
import {
  buildChapterPlan,
  readDraftFile,
  readItemStoreForPlan,
  resolveRecordForPlan,
} from "./chapter-plan/prepare.ts";
import type { ChapterPlanWindow } from "./chapter-plan/rules.ts";
import { chapterPlanPlainLines } from "./chapter-plan/rules.ts";
import { auditChapterDraft } from "./draft-audit/rules.ts";
import type { DraftAuditAnswer } from "./draft-audit/rules.ts";
import type { ProvenanceCoverageGap } from "./section/provenance/rules.ts";
import type { RelationshipSettings } from "./settings/rules.ts";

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

function planMessageFor(recordId: string, plan: ChapterPlanWindow): string {
  const span = `${plan.window.firstLocalDate} to ${plan.window.lastLocalDate}`;
  const status = plan.due ? "due" : `not due; closes ${plan.dueOn}`;
  return `Chapter plan for ${recordId}: ${plan.chapterKey} (${span}, ${status}).`;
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
  const clockOutcome = readClock(
    options.relationship.clock,
    "relationship.clock",
  );
  if (!clockOutcome.ok) {
    return { kind: "refused", message: clockOutcome.message };
  }
  const storeOutcome = readItemStoreForPlan(cli, options.environment, wikiRoot);
  if (!storeOutcome.ok) {
    return { kind: "refused", message: storeOutcome.message };
  }
  const access = options.sectionAccessFor(wikiRoot);
  const recordOutcome = await resolveRecordForPlan(
    access,
    recordId,
    options.families,
  );
  if (recordOutcome.kind === "refused") {
    return { kind: "refused", message: recordOutcome.message };
  }
  if (recordOutcome.kind === "unavailable") {
    return {
      kind: "refused",
      message: surfaceRefusalMessage(recordOutcome.fault),
    };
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
  const projection = buildChapterPlan({
    section: sectionOutcome.section,
    recordId,
    now: clockOutcome.now,
    timeZone,
    reflectionSource,
    relationship: options.relationship,
    sources: options.sources,
    store: storeOutcome,
  });
  const draft =
    draftText === undefined
      ? undefined
      : auditChapterDraft({
          draftText,
          section: sectionOutcome.section,
          plan: projection.plan,
          summaryStem: projection.summaryStem,
          provenanceStem: projection.provenanceStem,
          today: projection.today,
          relationship: options.relationship,
          declaredSources: new Set(Object.keys(options.sources)),
          sealOf: sealOfBlock,
          sealForText: sealForSealedText,
        });
  const data: ChapterPlanData = {
    ...projection.plan,
    ...projection.evidenceMix,
    summaryNow: readSummaryNow(
      sectionOutcome.section.note.context.headerFields,
    ),
    cutoff: formatInstantInTimeZone(clockOutcome.now, timeZone),
    coverageGaps: projection.localGaps,
    readThrough: storeOutcome.readThrough,
    evidenceBasis: projection.evidenceBasis,
    summaryStem: projection.summaryStem,
    provenanceStem: projection.provenanceStem,
    ...(draft === undefined ? {} : { draft }),
  };
  return {
    kind: "ok",
    message: planMessageFor(recordId, projection.plan),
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

import type { commonCauses } from "agent-cli-kernel";
import type { IngestionDeclarations } from "../../ingestion/rules.ts";
import {
  type BlockKey,
  type PreparedSectionPublication,
  type RecordId,
  type SectionEditEntry,
} from "../../note-surface/rules.ts";
import type { WikiWriteSeam } from "../../shared/wiki-write.ts";
import {
  type GeneratedBlockApplyState,
  buildMinuteOf,
  generatedBlockStatesFor,
} from "../chapter-apply/generated/rules.ts";
import { generatedBlocksInputFor } from "../chapter-apply/generated/prepare.ts";
import type { ChapterApplyCommandOptions } from "../chapter-apply/prepare.ts";
import { surfaceFaultOutcome } from "../chapter-apply/settle.ts";
import type { RelationshipPlanContext } from "../plan-prepare.ts";
import {
  buildCaptureLocator,
  rescueCaptureIdFor,
} from "../reflection/rules.ts";
import type { CaptureId } from "../reflection/rules.ts";
import { type RescueKeptLines, planRescueBlock } from "./rules.ts";
import { refusalLine } from "../../shared/refusal-line.ts";

export type BriefRefreshCommandOptions = ChapterApplyCommandOptions & {
  readonly cli: string;
  readonly declarations: IngestionDeclarations;
  readonly fileSeam?: WikiWriteSeam;
};

export type CaptureSettings = {
  readonly reflectionSource: string;
  readonly reflectionKind: string;
  readonly sourceDeclaration: IngestionDeclarations["sources"][string];
  readonly maxCharacters: number;
};

export type RescueCapture = RescueKeptLines & {
  readonly captureId: CaptureId;
  readonly text: string;
};

export type RefusalCause =
  | "DOMAIN_PRECONDITION_UNMET"
  | "DOMAIN_WIKI_WRITE_REFUSED"
  | "DOMAIN_WIKI_WRITE_UNAVAILABLE"
  | "DOMAIN_INGESTION_ERASURE_PENDING"
  | "DOMAIN_INGESTION_STORE_BELOW_FLOOR";

export type RecordRefreshPlan =
  | {
      readonly kind: "refused";
      readonly recordId: RecordId;
      readonly causeCode: RefusalCause;
      readonly message: string;
    }
  | {
      readonly kind: "unchanged";
      readonly recordId: RecordId;
      readonly location: string;
      readonly settle: PreparedSectionPublication | null;
    }
  | {
      readonly kind: "write";
      readonly recordId: RecordId;
      readonly location: string;
      readonly context: Pick<
        RelationshipPlanContext,
        "access" | "noteLevel" | "today" | "archetypeTable"
      >;
      readonly writtenAt: Date;
      readonly headingsWritten: readonly [string, ...string[]];
      readonly writtenKeys: readonly BlockKey[];
      readonly rescues: readonly RescueCapture[];
      readonly publication: PreparedSectionPublication;
    };

type PlanRecordInput = {
  readonly identity: string;
  readonly context: RelationshipPlanContext;
  readonly rescue: boolean;
  readonly adoptHandKept: boolean;
  readonly capture: CaptureSettings;
  readonly options: BriefRefreshCommandOptions;
};

function refused(
  recordId: RecordId,
  message: string,
  causeCode: RefusalCause = "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
): RecordRefreshPlan {
  return { kind: "refused", recordId, causeCode, message };
}

function refusalOfFault(
  recordId: RecordId,
  outcome: ReturnType<typeof surfaceFaultOutcome>,
): RecordRefreshPlan {
  switch (outcome.kind) {
    case "erasure-pending":
      return refused(
        recordId,
        outcome.message,
        "DOMAIN_INGESTION_ERASURE_PENDING",
      );
    case "below-floor":
      return refused(
        recordId,
        outcome.message,
        "DOMAIN_INGESTION_STORE_BELOW_FLOOR",
      );
    case "unavailable":
      return refused(
        recordId,
        outcome.message,
        "DOMAIN_WIKI_WRITE_UNAVAILABLE",
      );
    case "refused":
      return refused(recordId, outcome.message, "DOMAIN_WIKI_WRITE_REFUSED");
    case "precondition":
      return refused(recordId, outcome.message);
    case "unchanged":
    case "unchanged-settle":
    case "ready":
    case "ready-repair":
      return refused(
        recordId,
        refusalLine({
          problem: "The note surface refused the write.",
          repair:
            "run family check --wiki <root>, then run brief refresh again.",
        }),
      );
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

type BlockDecision =
  | { readonly kind: "keep"; readonly entry: SectionEditEntry | null }
  | {
      readonly kind: "put";
      readonly state: Extract<
        GeneratedBlockApplyState,
        { readonly kind: "rebuild" | "preserve-hand-edited" }
      >;
      readonly rescue: RescueCapture | null;
    }
  | { readonly kind: "refuse"; readonly message: string };

function noteLabelOf(context: RelationshipPlanContext): string {
  const title = context.section.note.context.headerFields["title"];
  return typeof title === "string" && title.trim() !== ""
    ? title.trim()
    : context.recordId;
}

function decideEditedBlock(
  state: Extract<
    GeneratedBlockApplyState,
    { readonly kind: "preserve-hand-edited" }
  >,
  input: PlanRecordInput,
): BlockDecision {
  const { context } = input;
  const heading = state.block.heading;
  const repairCommand = `brief refresh --wiki <root> --record ${context.recordId}`;
  if (!input.rescue) {
    return {
      kind: "refuse",
      message: refusalLine({
        problem: `${heading} was edited by hand.`,
        repair: `run ${repairCommand} --rescue`,
      }),
    };
  }
  const plan = planRescueBlock({
    existingPlain: state.existingBlock.plain,
    rebuiltPlain: state.block.plain,
    maxCharacters: input.capture.maxCharacters,
  });
  switch (plan.kind) {
    case "unreadable-plain":
      return {
        kind: "refuse",
        message: refusalLine({
          problem: `${heading} on ${noteLabelOf(context)} cannot be read as plain text.`,
          repair: `move its text under My notes, then run ${repairCommand}.`,
        }),
      };
    case "over-limit":
      return {
        kind: "refuse",
        message: refusalLine({
          problem: `${heading} edit on ${noteLabelOf(context)} holds ${String(plan.characters)} characters, over the reflection limit of ${String(input.capture.maxCharacters)}.`,
          repair: `move the text under My notes, then run ${repairCommand}.`,
        }),
      };
    case "clean":
    case "only-removed":
      return { kind: "put", state, rescue: null };
    case "capture-and-append": {
      const captureId = rescueCaptureIdFor({
        recordId: context.recordId,
        heading,
        keptLines: plan.keptLines,
      });
      return {
        kind: "put",
        state,
        rescue: {
          heading,
          keptLines: plan.keptLines,
          captureId,
          text: plan.keptLines.join("\n"),
          locator: buildCaptureLocator({
            reflectionSource: input.capture.reflectionSource,
            sourceDeclaration: input.capture.sourceDeclaration,
            captureId,
          }),
        },
      };
    }
    default: {
      const unhandled: never = plan;
      return unhandled;
    }
  }
}

function decideBlock(
  state: GeneratedBlockApplyState,
  input: PlanRecordInput,
): BlockDecision {
  switch (state.kind) {
    case "rebuild":
      if (!state.changed && state.existingBlock !== null) {
        return {
          kind: "keep",
          entry: { kind: "keep", block: state.existingBlock },
        };
      }
      return { kind: "put", state, rescue: null };
    case "preserve-hand-edited":
      if (state.finding === null && !input.adoptHandKept) {
        return {
          kind: "keep",
          entry: { kind: "keep", block: state.existingBlock },
        };
      }
      return decideEditedBlock(state, input);
    case "preserve-unmarked":
    case "leave-missing-before-unmarked":
      return { kind: "keep", entry: null };
    default: {
      const unhandled: never = state;
      return unhandled;
    }
  }
}

function unchangedPlan(input: PlanRecordInput): RecordRefreshPlan {
  const { context, options, identity } = input;
  const location = context.section.note.location.label;
  if (context.section.pending === null) {
    return {
      kind: "unchanged",
      recordId: context.recordId,
      location,
      settle: null,
    };
  }
  const published = options.publishSection(context.access, {
    base: context.section,
    edit: context.section.note.blocks.map((block) => ({ kind: "keep", block })),
    headerFields: [],
    fields: {},
    privacy: context.noteLevel,
    commandIdentity: identity,
  });
  if (published.kind === "refused") {
    return refusalOfFault(
      context.recordId,
      surfaceFaultOutcome(published.fault),
    );
  }
  return {
    kind: "unchanged",
    recordId: context.recordId,
    location,
    settle: published.publication,
  };
}

type GeneratedEdit = {
  readonly edit: SectionEditEntry[];
  readonly fields: Record<BlockKey, string>;
  readonly headings: string[];
  readonly writtenKeys: BlockKey[];
  readonly replaceBrokenSealKeys: BlockKey[];
  readonly adoptHandKeptKeys: BlockKey[];
  readonly rescues: RescueCapture[];
};

function putGeneratedBlock(
  collected: GeneratedEdit,
  decision: Extract<BlockDecision, { readonly kind: "put" }>,
  rebuiltAt: string,
): void {
  const built = decision.state.block;
  collected.edit.push({
    kind: "put",
    block: {
      key: built.key,
      plain: built.plain,
      appearance: { kind: "generated", rebuiltAt },
    },
  });
  collected.fields[built.key] = built.fields;
  collected.headings.push(built.heading);
  collected.writtenKeys.push(built.key);
  if (decision.state.kind === "preserve-hand-edited") {
    if (decision.state.finding === null) {
      collected.adoptHandKeptKeys.push(built.key);
    } else {
      collected.replaceBrokenSealKeys.push(built.key);
    }
  }
  if (decision.rescue !== null) collected.rescues.push(decision.rescue);
}

function generatedEditOf(
  states: readonly GeneratedBlockApplyState[],
  rebuiltAt: string,
  input: PlanRecordInput,
):
  | { readonly kind: "refused"; readonly message: string }
  | { readonly kind: "collected"; readonly collected: GeneratedEdit } {
  const collected: GeneratedEdit = {
    edit: [],
    fields: {},
    headings: [],
    writtenKeys: [],
    replaceBrokenSealKeys: [],
    adoptHandKeptKeys: [],
    rescues: [],
  };
  for (const state of states) {
    const decision = decideBlock(state, input);
    if (decision.kind === "refuse") {
      return { kind: "refused", message: decision.message };
    }
    if (decision.kind === "put") {
      putGeneratedBlock(collected, decision, rebuiltAt);
    } else if (decision.entry !== null) {
      collected.edit.push(decision.entry);
    }
  }
  return { kind: "collected", collected };
}

function generatedKeysOf(
  states: readonly GeneratedBlockApplyState[],
): ReadonlySet<BlockKey> {
  return new Set(
    states.map((state) =>
      state.kind === "rebuild" || state.kind === "preserve-hand-edited"
        ? state.block.key
        : state.blockKey,
    ),
  );
}

function publishGeneratedEdit(input: {
  readonly plan: PlanRecordInput;
  readonly collected: GeneratedEdit;
  readonly generatedKeys: ReadonlySet<BlockKey>;
  readonly writtenAt: Date;
  readonly headingsWritten: readonly [string, ...string[]];
}): RecordRefreshPlan {
  const { context, options, identity } = input.plan;
  const { collected } = input;
  const published = options.publishSection(context.access, {
    base: context.section,
    edit: [
      ...collected.edit,
      ...context.section.note.blocks
        .filter((block) => !input.generatedKeys.has(block.key))
        .map((block): SectionEditEntry => ({ kind: "keep", block })),
    ],
    headerFields: [],
    fields: collected.fields,
    privacy: context.noteLevel,
    commandIdentity: identity,
    ...(collected.replaceBrokenSealKeys.length === 0
      ? {}
      : { replaceBrokenSealKeys: collected.replaceBrokenSealKeys }),
    ...(collected.adoptHandKeptKeys.length === 0
      ? {}
      : { adoptHandKeptKeys: collected.adoptHandKeptKeys }),
  });
  if (published.kind === "refused") {
    return refusalOfFault(
      context.recordId,
      surfaceFaultOutcome(published.fault),
    );
  }
  return {
    kind: "write",
    recordId: context.recordId,
    location: context.section.note.location.label,
    context: {
      access: context.access,
      noteLevel: context.noteLevel,
      today: context.today,
      archetypeTable: context.archetypeTable,
    },
    writtenAt: input.writtenAt,
    headingsWritten: input.headingsWritten,
    writtenKeys: collected.writtenKeys,
    rescues: collected.rescues,
    publication: published.publication,
  };
}

export async function planRecordRefresh(
  input: PlanRecordInput,
): Promise<RecordRefreshPlan> {
  const { context, options } = input;
  const writtenAt = buildMinuteOf(context.now);
  const statesInput = await generatedBlocksInputFor({
    context,
    draftBlocks: [],
    roundedNow: writtenAt,
    options,
  });
  if (statesInput.birthdays.kind === "refused") {
    return refused(
      context.recordId,
      refusalLine({
        problem: `${statesInput.birthdays.reason} Nothing was written for ${noteLabelOf(context)}.`,
        repair: `fix the contacts birthdays reader, then run brief refresh --wiki <root> --record ${context.recordId}.`,
      }),
    );
  }
  const { states, rebuiltAt } = generatedBlockStatesFor(statesInput);
  const generated = generatedEditOf(states, rebuiltAt, input);
  if (generated.kind === "refused") {
    return refused(
      context.recordId,
      generated.message,
      "DOMAIN_WIKI_WRITE_REFUSED",
    );
  }
  const { collected } = generated;
  const [firstHeading, ...restHeadings] = collected.headings;
  if (firstHeading === undefined) return unchangedPlan(input);
  return publishGeneratedEdit({
    plan: input,
    collected,
    generatedKeys: generatedKeysOf(states),
    writtenAt,
    headingsWritten: [firstHeading, ...restHeadings],
  });
}

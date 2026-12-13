import type { Family, FamilyField } from "../../../family-table/rules.ts";
import type {
  BlockKey,
  PreparedSectionPublication,
  PrivacyLevel,
  RecordId,
  SectionAccess,
  SectionRead,
  SurfaceFault,
} from "../../../note-surface/rules.ts";
import type { ItemStoreSelection } from "../../../shared/item-store/identity.ts";
import type { readReopenRequest } from "../../../shared/item-store/reopen-requests.ts";
import type {
  IsoInstant,
  ReopenReason,
} from "../../../shared/item-store/reopen-requests/rules.ts";
import type {
  BlockSeal,
  ChapterKey,
} from "../../../shared/item-store/rules.ts";
import type { ArchetypeTable } from "../../archetypes/table/rules.ts";
import { mapStoreRefusal } from "../../chapter-reopen/prepare.ts";
import type { ViewFinding } from "../generated/rules.ts";
import {
  type ChapterApplyCommandOptions,
  type PrepareApplyOutcome,
  approvedChapterSealFindings,
} from "../prepare.ts";
import type { ChapterApplySectionPlan } from "../rules.ts";
import {
  type ChapterRevisionState,
  type ExpectedRevisionReadBack,
  revisionNoteStateRefusalText,
} from "./rules.ts";

export type RevisionOutcomeBase = {
  readonly access: SectionAccess;
  readonly selection: ItemStoreSelection;
  readonly wikiRoot: string;
  readonly recordId: string;
  readonly location: string;
  readonly now: Date;
  readonly family: Family | null;
  readonly archetypeFields: ReadonlyMap<string, FamilyField>;
  readonly preservedHandEditedKeys: ReadonlySet<BlockKey>;
  readonly findings: readonly ViewFinding[];
  readonly readBack: ExpectedRevisionReadBack;
};

export type ReadyRevisionOutcome = RevisionOutcomeBase & {
  readonly kind: "ready-revise";
  readonly chapterKey: ChapterKey;
  readonly targetSeal: BlockSeal;
  readonly reopenOpenedAt: IsoInstant;
  readonly reopenReason: ReopenReason;
  readonly archetypeTable: ArchetypeTable | null;
  readonly editPlan: ChapterApplySectionPlan;
  readonly publication: PreparedSectionPublication;
};

export type CloseWrittenRevisionOutcome = RevisionOutcomeBase & {
  readonly kind: "close-published-revision";
  readonly chapterKey: ChapterKey;
  readonly targetSeal: BlockSeal;
  readonly reopenOpenedAt: IsoInstant;
  readonly reopenReason: ReopenReason;
  readonly draftText: string;
  readonly privacy: PrivacyLevel;
  readonly briefHeading: string;
  readonly archetypeTable: ArchetypeTable | null;
  readonly declaredHeaderKeys: ReadonlySet<string> | null;
};

type UnchangedRevisionOutcome = RevisionOutcomeBase & {
  readonly kind: "unchanged-revise";
  readonly publication: PreparedSectionPublication | null;
};

export type RevisionPrepareOutcome =
  | PrepareApplyOutcome
  | ReadyRevisionOutcome
  | CloseWrittenRevisionOutcome
  | UnchangedRevisionOutcome;

export type TransactionPreflightRefusal =
  | { readonly kind: "surface-fault"; readonly fault: SurfaceFault }
  | {
      readonly kind: "prepared-refusal";
      readonly refusal: Extract<
        PrepareApplyOutcome,
        {
          readonly kind:
            | "erasure-pending"
            | "below-floor"
            | "precondition"
            | "unavailable"
            | "refused";
        }
      >;
    };

export function mapStoreRefusalForRevision(
  refusal: Extract<
    ReturnType<typeof readReopenRequest>,
    { readonly kind: "refused" }
  >,
): Extract<
  PrepareApplyOutcome,
  {
    readonly kind:
      | "erasure-pending"
      | "below-floor"
      | "precondition"
      | "unavailable";
  }
> {
  const mapped = mapStoreRefusal(refusal);
  return mapped.kind === "refused"
    ? { kind: "precondition", message: mapped.message }
    : mapped;
}

export function refusedNonSealedChapter(input: {
  readonly recordId: RecordId;
  readonly chapterKey: ChapterKey;
  readonly section: SectionRead;
  readonly noteState: Extract<
    ChapterRevisionState,
    { readonly kind: "published-open" | "landed" }
  >["noteState"];
  readonly options: ChapterApplyCommandOptions;
}): Extract<PrepareApplyOutcome, { readonly kind: "refused" }> | null {
  if (input.noteState.kind === "sealed") return null;
  const sealFindings = approvedChapterSealFindings({
    section: input.section,
    options: input.options,
  });
  const message = revisionNoteStateRefusalText({
    recordId: input.recordId,
    chapterKey: input.chapterKey,
    state: input.noteState,
  });
  const findings =
    sealFindings.length > 0
      ? sealFindings
      : [
          {
            path: input.section.note.location.label,
            check: "seal" as const,
            kind:
              input.noteState.kind === "seal-broken"
                ? ("seal-broken" as const)
                : ("seal-missing" as const),
            detail: message,
          },
        ];
  return { kind: "refused", message, data: { findings } };
}

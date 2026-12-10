import type { Family, FamilyField } from "../../family-table/rules.ts";
import { headerContractFindings } from "../../note-contract/header/rules.ts";
import { headerFieldsEqual } from "../../note-contract/header-values/rules.ts";
import type {
  BlockKey,
  HeaderFieldWrite,
  SectionAccess,
  SectionRead,
} from "../../note-surface/rules.ts";
import { sealOfBlock } from "../../shared/section-seals.ts";
import type { MatchedSectionEntries } from "../../shared/section-seals.ts";
import type { ComposedArchetype } from "../archetypes/composed/rules.ts";
import { archetypeFieldToFamilyField } from "../archetypes/table/rules.ts";
import type { ChapterApplyCommandOptions } from "./prepare.ts";
import type { ChapterRepairSectionPlan } from "./repair/rules.ts";
import type { ChapterApplySectionPlan } from "./rules.ts";

export function archetypeFieldMapOf(
  composed: ComposedArchetype | null,
): ReadonlyMap<string, FamilyField> {
  const fields = new Map<string, FamilyField>();
  if (composed === null) return fields;
  for (const field of composed.fields) {
    fields.set(field.name, archetypeFieldToFamilyField(field));
  }
  return fields;
}

type HeaderContractContext = {
  readonly family: Family | null;
  readonly archetypeFields: ReadonlyMap<string, FamilyField>;
};

export type ChapterApplyReadBackPlan =
  | {
      readonly kind: "unchanged-draft";
      readonly preservedHandEditedKeys: ReadonlySet<BlockKey>;
    }
  | { readonly kind: "unchanged-repair" }
  | {
      readonly kind: "draft";
      readonly editPlan: ChapterApplySectionPlan;
      readonly preservedHandEditedKeys: ReadonlySet<BlockKey>;
    }
  | { readonly kind: "repair"; readonly repairPlan: ChapterRepairSectionPlan };

function headerWritesLanded(
  headerFields: Readonly<Record<string, unknown>>,
  intended: readonly HeaderFieldWrite[],
): boolean {
  for (const write of intended) {
    if (write.value === null) {
      if (Object.hasOwn(headerFields, write.name)) return false;
      continue;
    }
    const actual = Object.hasOwn(headerFields, write.name)
      ? headerFields[write.name]
      : undefined;
    if (
      !headerFieldsEqual(
        { [write.name]: actual },
        { [write.name]: write.value },
      )
    ) {
      return false;
    }
  }
  return true;
}

export function sectionHeaderContractFindings(
  access: {
    readonly surface: {
      readonly profile: {
        readonly notes: SectionAccess["surface"]["profile"]["notes"];
      };
    };
  },
  section: SectionRead,
  headerContract: HeaderContractContext,
): readonly {
  readonly path: string;
  readonly kind: "header-field-invalid";
  readonly detail: string;
}[] {
  return headerContractFindings(
    {
      path: section.note.location.label,
      headerFields: section.note.context.headerFields,
    },
    headerContract.family,
    headerContract.archetypeFields,
    {
      checkKeyOrder: access.surface.profile.notes === "files",
      title: section.note.context.title,
    },
  );
}

function headerContractValid(
  access: SectionAccess,
  section: SectionRead,
  headerContract: HeaderContractContext,
): boolean {
  return (
    sectionHeaderContractFindings(access, section, headerContract).length === 0
  );
}

function verifyApprovedEntriesSealed(
  matched: MatchedSectionEntries,
  requiredKeys: readonly string[],
): boolean {
  if (matched.missing.some((entry) => entry.plainText !== null)) return false;
  const sealedApprovedKeys = new Set<string>();
  for (const pair of matched.matched) {
    if (pair.entry.plainText === null) continue;
    if (sealOfBlock(pair.block) !== pair.entry.seal) return false;
    sealedApprovedKeys.add(pair.entry.blockKey);
  }
  return requiredKeys.every((key) => sealedApprovedKeys.has(key));
}

function verifyDraftBlocksSealed(
  matched: MatchedSectionEntries | null,
  editPlan: ChapterApplySectionPlan | null,
  section: SectionRead,
  preservedHandEditedKeys: ReadonlySet<BlockKey>,
): boolean {
  if (matched === null) return false;
  if (
    matched.missing.some(
      (entry) => !preservedHandEditedKeys.has(entry.blockKey),
    )
  ) {
    return false;
  }
  for (const pair of matched.matched) {
    if (preservedHandEditedKeys.has(pair.entry.blockKey)) continue;
    if (sealOfBlock(pair.block) !== pair.entry.seal) return false;
  }
  if (editPlan === null) return true;
  if (editPlan.newChapterBlockKey !== null) {
    const chapterMatch = matched.matched.find(
      (pair) => pair.block.key === editPlan.newChapterBlockKey,
    );
    if (
      chapterMatch === undefined ||
      chapterMatch.entry.plainText !== editPlan.newChapterPlain
    ) {
      return false;
    }
  }
  return headerWritesLanded(
    section.note.context.headerFields,
    editPlan.headerFields,
  );
}

export async function verifyChapterApplyReadBack(
  access: SectionAccess,
  recordId: string,
  plan: ChapterApplyReadBackPlan,
  headerContract: HeaderContractContext,
  options: ChapterApplyCommandOptions,
): Promise<boolean> {
  const readBack = await options.readSection(
    access,
    recordId,
    options.relationship.sectionHeading,
  );
  if (readBack.kind !== "read" || readBack.section.pending !== null) {
    return false;
  }
  const matched = options.matchedEntriesOf(readBack.section);

  switch (plan.kind) {
    case "unchanged-repair":
      if (matched !== null && !verifyApprovedEntriesSealed(matched, [])) {
        return false;
      }
      return headerContractValid(access, readBack.section, headerContract);
    case "repair":
      if (
        matched === null ||
        !verifyApprovedEntriesSealed(
          matched,
          plan.repairPlan.repairApprovedKeys,
        )
      ) {
        return false;
      }
      return headerContractValid(access, readBack.section, headerContract);
    case "unchanged-draft":
      return (
        verifyDraftBlocksSealed(
          matched,
          null,
          readBack.section,
          plan.preservedHandEditedKeys,
        ) && headerContractValid(access, readBack.section, headerContract)
      );
    case "draft":
      return (
        verifyDraftBlocksSealed(
          matched,
          plan.editPlan,
          readBack.section,
          plan.preservedHandEditedKeys,
        ) && headerContractValid(access, readBack.section, headerContract)
      );
    default: {
      const unhandled: never = plan;
      return unhandled;
    }
  }
}

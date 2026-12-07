import { headerContractFindings } from "../../note-contract/header/rules.ts";
import { headerFieldsEqual } from "../../note-contract/header-values/rules.ts";
import type {
  HeaderFieldWrite,
  SectionAccess,
  SectionRead,
} from "../../note-surface/rules.ts";
import { readFamilyTable } from "../../shared/family-table.ts";
import { sealOfBlock } from "../../shared/section-seals.ts";
import type { MatchedSectionEntries } from "../../shared/section-seals.ts";
import type { ChapterApplyCommandOptions } from "./prepare.ts";
import type { ChapterRepairSectionPlan } from "./repair/rules.ts";
import type { ChapterApplySectionPlan } from "./rules.ts";

export type ChapterApplyReadBackPlan =
  | { readonly kind: "unchanged-draft" }
  | { readonly kind: "unchanged-repair" }
  | { readonly kind: "draft"; readonly editPlan: ChapterApplySectionPlan }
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
  wikiRoot: string,
  access: SectionAccess,
  section: SectionRead,
): readonly {
  readonly path: string;
  readonly kind: "header-field-invalid";
  readonly detail: string;
}[] {
  const familyName = section.note.context.headerFields["family"];
  if (typeof familyName !== "string" || familyName === "") return [];
  const loaded = readFamilyTable(wikiRoot);
  if (!loaded.ok) return [];
  const family = loaded.table.families.find(
    (entry) => entry.family === familyName,
  );
  if (family === undefined) return [];
  return headerContractFindings(
    {
      path: section.note.location.label,
      headerFields: section.note.context.headerFields,
    },
    family,
    new Map(),
    {
      checkKeyOrder: access.surface.profile.notes === "files",
      title: section.note.context.title,
    },
  );
}

function headerContractValid(
  wikiRoot: string,
  access: SectionAccess,
  section: SectionRead,
): boolean {
  return sectionHeaderContractFindings(wikiRoot, access, section).length === 0;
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
): boolean {
  if (matched === null || matched.missing.length > 0) return false;
  for (const pair of matched.matched) {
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
  wikiRoot: string,
  recordId: string,
  plan: ChapterApplyReadBackPlan,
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
      return headerContractValid(wikiRoot, access, readBack.section);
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
      return headerContractValid(wikiRoot, access, readBack.section);
    case "unchanged-draft":
      return (
        verifyDraftBlocksSealed(matched, null, readBack.section) &&
        headerContractValid(wikiRoot, access, readBack.section)
      );
    case "draft":
      return (
        verifyDraftBlocksSealed(matched, plan.editPlan, readBack.section) &&
        headerContractValid(wikiRoot, access, readBack.section)
      );
    default: {
      const unhandled: never = plan;
      return unhandled;
    }
  }
}

import { headerContractFindings } from "../../note-contract/header/rules.ts";
import { headerFieldsEqual } from "../../note-contract/header-values/rules.ts";
import type {
  HeaderFieldWrite,
  SectionAccess,
  SectionRead,
} from "../../note-surface/rules.ts";
import { readFamilyTable } from "../../shared/family-table.ts";
import { sealOfBlock } from "../../shared/section-seals.ts";
import type { ChapterApplyCommandOptions } from "./prepare.ts";
import type { ChapterApplySectionPlan } from "./rules.ts";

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

function headerContractValid(
  wikiRoot: string,
  access: SectionAccess,
  section: SectionRead,
): boolean {
  const familyName = section.note.context.headerFields["family"];
  if (typeof familyName !== "string" || familyName === "") return true;
  const loaded = readFamilyTable(wikiRoot);
  if (!loaded.ok) return true;
  const family = loaded.table.families.find(
    (entry) => entry.family === familyName,
  );
  if (family === undefined) return true;
  const findings = headerContractFindings(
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
  return findings.length === 0;
}

export async function verifyChapterApplyReadBack(
  access: SectionAccess,
  wikiRoot: string,
  recordId: string,
  editPlan: ChapterApplySectionPlan | null,
  options: ChapterApplyCommandOptions,
): Promise<boolean> {
  const readBack = await options.readSection(
    access,
    recordId,
    options.relationship.sectionHeading,
  );
  if (readBack.kind !== "read") return false;
  const matched = options.matchedEntriesOf(readBack.section);
  if (matched === null || matched.missing.length > 0) return false;
  for (const pair of matched.matched) {
    if (sealOfBlock(pair.block) !== pair.entry.seal) return false;
  }
  if (editPlan !== null && editPlan.newChapterBlockKey !== null) {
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
  if (
    editPlan !== null &&
    !headerWritesLanded(
      readBack.section.note.context.headerFields,
      editPlan.headerFields,
    )
  ) {
    return false;
  }
  return headerContractValid(wikiRoot, access, readBack.section);
}

import { sealOfBlock } from "../../../shared/section-seals.ts";
import { notePrivacyLevelForWiki } from "../../privacy/check.ts";
import { readSectionForApply } from "../prepare.ts";
import type {
  ChapterApplyCommandOptions,
  PrepareApplyOutcome,
} from "../prepare.ts";
import {
  archetypeFieldMapOf,
  sectionHeaderContractFindings,
} from "../read-back.ts";
import { surfaceFaultOutcome, unchangedApplyOutcome } from "../settle.ts";
import { planChapterRepairSection } from "./rules.ts";
import type { RepairApprovedEntry, RepairMatchedApproved } from "./rules.ts";
import { refusalLine } from "../../../shared/refusal-line.ts";

export async function prepareChapterRepair(
  identity: string,
  wikiRoot: string,
  rawRecordId: string,
  options: ChapterApplyCommandOptions,
): Promise<PrepareApplyOutcome> {
  const recordId = rawRecordId.trim();
  if (recordId === "") {
    return {
      kind: "precondition",
      message: refusalLine({
        problem: "Record ID cannot be blank.",
        repair:
          "pass --record a non-empty record_id and run the command again.",
      }),
    };
  }
  const clockOutcome = options.calendar.read();
  if (!clockOutcome.ok) {
    return { kind: "precondition", message: clockOutcome.message };
  }
  const loaded = await readSectionForApply(wikiRoot, recordId, options);
  if (!loaded.ok) return loaded.outcome;
  const { access, section, listedFamily } = loaded;
  const privacy = notePrivacyLevelForWiki({
    wikiRoot,
    recordId,
    note: section.note,
    relationship: options.relationship,
    listedFamily,
  });
  if (!privacy.ok) {
    return { kind: "precondition", message: privacy.message };
  }
  const family = privacy.effectiveFamily;
  const archetypeFields = archetypeFieldMapOf(privacy.composedArchetype);
  const headerFindings = sectionHeaderContractFindings(access, section, {
    family,
    archetypeFields,
  });
  if (headerFindings.length > 0) {
    const details = headerFindings.map((finding) => finding.detail).join(" ");
    return surfaceFaultOutcome({
      kind: "invalid-edit",
      repair: refusalLine({
        problem: `${details}`,
        repair: `fix the note header fields in ${section.note.location.label} and run chapter apply --wiki <root> --record ${recordId} --repair again.`,
      }),
    });
  }
  const matched = options.matchedEntriesOf(section);
  if (matched === null) {
    return unchangedApplyOutcome({
      mode: "repair",
      identity,
      wikiRoot,
      access,
      section,
      recordId,
      now: clockOutcome.instant,
      privacy: privacy.noteLevel,
      family,
      archetypeFields,
      options,
    });
  }

  const approvedMatched: RepairMatchedApproved[] = [];
  for (const pair of matched.matched) {
    if (pair.entry.plainText === null) continue;
    approvedMatched.push({
      block: pair.block,
      entry: {
        blockKey: pair.entry.blockKey,
        seal: pair.entry.seal,
        fields: pair.entry.fields,
        plainText: pair.entry.plainText,
      },
    });
  }
  const approvedMissing: RepairApprovedEntry[] = [];
  for (const entry of matched.missing) {
    if (entry.plainText === null) continue;
    approvedMissing.push({
      blockKey: entry.blockKey,
      seal: entry.seal,
      fields: entry.fields,
      plainText: entry.plainText,
    });
  }

  const repairPlan = planChapterRepairSection({
    section,
    approvedMatched,
    approvedMissing,
    sealOf: sealOfBlock,
  });
  if (repairPlan === null) {
    return unchangedApplyOutcome({
      mode: "repair",
      identity,
      wikiRoot,
      access,
      section,
      recordId,
      now: clockOutcome.instant,
      privacy: privacy.noteLevel,
      family,
      archetypeFields,
      options,
    });
  }

  const published = options.publishSection(access, {
    base: section,
    edit: repairPlan.edit,
    headerFields: [],
    fields: repairPlan.fields,
    privacy: privacy.noteLevel,
    commandIdentity: identity,
    repairApprovedKeys: repairPlan.repairApprovedKeys,
  });
  if (published.kind === "refused") {
    return surfaceFaultOutcome(published.fault);
  }
  return {
    kind: "ready-repair",
    access,
    wikiRoot,
    recordId,
    location: section.note.location.label,
    now: clockOutcome.instant,
    family,
    archetypeFields,
    repairPlan,
    publication: published.publication,
  };
}

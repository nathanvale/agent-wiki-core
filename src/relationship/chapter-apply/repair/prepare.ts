import { readClock } from "../../../shared/clock/rules.ts";
import { resolveOptionalItemStore } from "../../../shared/item-store/blocks.ts";
import { sealOfBlock } from "../../../shared/section-seals.ts";
import { readSectionForApply, surfaceFaultOutcome } from "../prepare.ts";
import type {
  ChapterApplyCommandOptions,
  PrepareApplyOutcome,
} from "../prepare.ts";
import { sectionHeaderContractFindings } from "../read-back.ts";
import { planChapterRepairSection } from "./rules.ts";
import type { RepairApprovedEntry, RepairMatchedApproved } from "./rules.ts";

export async function prepareChapterRepair(
  cli: string,
  identity: string,
  wikiRoot: string,
  rawRecordId: string,
  options: ChapterApplyCommandOptions,
): Promise<PrepareApplyOutcome> {
  const recordId = rawRecordId.trim();
  if (recordId === "") {
    return {
      kind: "precondition",
      message:
        "Record ID cannot be blank. Repair: pass --record a non-empty record_id and run the command again.",
    };
  }
  const clockOutcome = readClock(
    options.relationship.clock,
    "relationship.clock",
  );
  if (!clockOutcome.ok) {
    return { kind: "precondition", message: clockOutcome.message };
  }
  const loaded = await readSectionForApply(wikiRoot, recordId, options);
  if (!loaded.ok) return loaded.outcome;
  const storeOutcome = resolveOptionalItemStore(
    cli,
    options.environment,
    wikiRoot,
    false,
  );
  if (storeOutcome.kind === "refused") {
    return surfaceFaultOutcome({
      kind: "unavailable",
      repair: storeOutcome.message,
    });
  }
  const storePath =
    storeOutcome.kind === "store" ? storeOutcome.selection.path : null;
  const { access, section } = loaded;
  const headerFindings = sectionHeaderContractFindings(
    wikiRoot,
    access,
    section,
  );
  if (headerFindings.length > 0) {
    const details = headerFindings.map((finding) => finding.detail).join(" ");
    return surfaceFaultOutcome({
      kind: "invalid-edit",
      repair: `${details} Repair: fix the note header fields in ${section.note.location.label} and run chapter apply --repair again.`,
    });
  }
  const matched = options.matchedEntriesOf(section);
  if (matched === null) {
    return {
      kind: "unchanged",
      mode: "repair",
      access,
      wikiRoot,
      storePath,
      recordId,
      location: section.note.location.label,
    };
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
    return {
      kind: "unchanged",
      mode: "repair",
      access,
      wikiRoot,
      storePath,
      recordId,
      location: section.note.location.label,
    };
  }

  const published = options.publishSection(access, {
    base: section,
    edit: repairPlan.edit,
    headerFields: [],
    fields: repairPlan.fields,
    privacy: "normal",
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
    storePath,
    recordId,
    location: section.note.location.label,
    now: clockOutcome.now,
    repairPlan,
    publication: published.publication,
  };
}

import type { PlainBlock } from "../../../note-surface/rules.ts";
import { sectionContentLines } from "../../../shared/rules.ts";
import { scanBodyItems } from "../../section/body/rules.ts";
import type { EvidenceEntry } from "../../section/claim-evidence/rules.ts";
import {
  parseBriefProvenance,
  parseChapterProvenance,
} from "../../section/provenance/rules.ts";
import type { ParsedDraftBlock } from "../parse/rules.ts";

type LocatorAuditFinding = {
  readonly check: "draft-audit";
  readonly kind: "locator-not-held";
  readonly line: number;
  readonly detail: string;
};

function notHeldFindingsForEntries(
  entries: readonly EvidenceEntry[],
  line: number,
  heldSourceLocators: ReadonlySet<string>,
): LocatorAuditFinding[] {
  const findings: LocatorAuditFinding[] = [];
  for (const entry of entries) {
    switch (entry.kind) {
      case "locator":
        if (!heldSourceLocators.has(entry.raw)) {
          findings.push({
            check: "draft-audit",
            kind: "locator-not-held",
            line,
            detail: `Source locator "${entry.raw}" is not held as an eligible item for this record. Repair: cite a source locator from chapter plan or link the item's party key in people-list.json.`,
          });
        }
        break;
      case "chapter":
      case "log":
      case "unknown":
        break;
      default: {
        const unhandled: never = entry;
        void unhandled;
      }
    }
  }
  return findings;
}

function newChapterLocatorFindings(
  chapter: ParsedDraftBlock,
  heldSourceLocators: ReadonlySet<string>,
): LocatorAuditFinding[] {
  if (chapter.provenanceRaw === null) return [];
  const parsed = parseChapterProvenance(chapter.provenanceRaw, false);
  if (parsed.claimEvidence === null) return [];
  const findings: LocatorAuditFinding[] = [];
  for (const [position, entries] of parsed.claimEvidence) {
    const line =
      chapter.claimLines[position - 1] ??
      chapter.provenanceLine ??
      chapter.headingLine;
    findings.push(
      ...notHeldFindingsForEntries(entries, line, heldSourceLocators),
    );
  }
  return findings;
}

function noteBriefLineCounts(
  noteBriefPlain: PlainBlock | null,
): Map<string, number> {
  const counts = new Map<string, number>();
  if (noteBriefPlain === null) return counts;
  const rawLines = sectionContentLines(noteBriefPlain).slice(1);
  const scanned = scanBodyItems(rawLines, "brief");
  for (const item of scanned.items) {
    if (item.kind !== "brief-line") continue;
    counts.set(item.raw, (counts.get(item.raw) ?? 0) + 1);
  }
  return counts;
}

function addedBriefLocatorFindings(
  noteBriefPlain: PlainBlock | null,
  draftBrief: ParsedDraftBlock,
  heldSourceLocators: ReadonlySet<string>,
): LocatorAuditFinding[] {
  if (draftBrief.provenanceRaw === null) return [];
  const parsed = parseBriefProvenance(draftBrief.provenanceRaw);
  if (parsed.claimEvidence === null) return [];
  const remainingNoteCounts = noteBriefLineCounts(noteBriefPlain);
  const findings: LocatorAuditFinding[] = [];
  for (let index = 0; index < draftBrief.briefLines.length; index += 1) {
    const briefLine = draftBrief.briefLines[index];
    if (briefLine === undefined) continue;
    const existingCount = remainingNoteCounts.get(briefLine.raw) ?? 0;
    if (existingCount > 0) {
      remainingNoteCounts.set(briefLine.raw, existingCount - 1);
      continue;
    }
    const entries = parsed.claimEvidence.get(index + 1);
    if (entries === undefined) continue;
    findings.push(
      ...notHeldFindingsForEntries(entries, briefLine.line, heldSourceLocators),
    );
  }
  return findings;
}

export function evidenceLocatorFindings(input: {
  readonly singleNewChapter: ParsedDraftBlock | null;
  readonly noteBriefPlain: PlainBlock | null;
  readonly draftBrief: ParsedDraftBlock | null;
  readonly heldSourceLocators: ReadonlySet<string>;
}): LocatorAuditFinding[] {
  const findings: LocatorAuditFinding[] = [];
  if (input.singleNewChapter !== null) {
    findings.push(
      ...newChapterLocatorFindings(
        input.singleNewChapter,
        input.heldSourceLocators,
      ),
    );
  }
  if (input.draftBrief !== null) {
    findings.push(
      ...addedBriefLocatorFindings(
        input.noteBriefPlain,
        input.draftBrief,
        input.heldSourceLocators,
      ),
    );
  }
  return findings;
}

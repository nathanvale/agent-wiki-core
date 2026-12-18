import { parseRecalledIdeasBooks } from "../../section/provenance/fields/rules.ts";
import { parseChapterProvenance } from "../../section/provenance/rules.ts";
import type { ParsedDraftBlock } from "../parse/rules.ts";
import { refusalLine } from "../../../shared/refusal-line.ts";

export type RecalledIdeasAuditFindingKind =
  | "recalled-ideas-missing"
  | "recalled-ideas-unknown";

type RecalledIdeasAuditFinding = {
  readonly check: "draft-audit";
  readonly kind: RecalledIdeasAuditFindingKind;
  readonly line: number;
  readonly detail: string;
};

export type LensBook = {
  readonly book: string;
};

function auditFinding(
  kind: RecalledIdeasAuditFindingKind,
  line: number,
  detail: string,
): RecalledIdeasAuditFinding {
  return { check: "draft-audit", kind, line, detail };
}

function countRecalledIdeasSegments(provenanceRaw: string): number {
  let count = 0;
  for (const segment of provenanceRaw.split("; ")) {
    const trimmed = segment.trim();
    if (trimmed === "recalled ideas" || trimmed.startsWith("recalled ideas ")) {
      count += 1;
    }
  }
  return count;
}

function hasMalformedRecalledIdeasFault(
  parsed: ReturnType<typeof parseChapterProvenance>,
): boolean {
  if (parsed.fields.size === 0 && parsed.faults.length > 0) return true;
  return parsed.faults.some(
    (fault) =>
      fault.kind === "shape-provenance-malformed" &&
      fault.detail.includes('"recalled ideas"'),
  );
}

export function recalledIdeasAuditFindings(input: {
  readonly singleNewChapter: ParsedDraftBlock | null;
  readonly activeLenses: readonly LensBook[];
}): readonly RecalledIdeasAuditFinding[] {
  const chapter = input.singleNewChapter;
  if (chapter === null || chapter.provenanceRaw === null) return [];
  const parsed = parseChapterProvenance(chapter.provenanceRaw, false);
  const recalledSegmentCount = countRecalledIdeasSegments(
    chapter.provenanceRaw,
  );
  if (
    recalledSegmentCount > 1 ||
    (recalledSegmentCount >= 1 && !parsed.fields.has("recalled ideas")) ||
    hasMalformedRecalledIdeasFault(parsed)
  ) {
    return [];
  }
  const rawRecalled = parsed.fields.get("recalled ideas");
  const recalledBooks =
    rawRecalled === undefined ? [] : parseRecalledIdeasBooks(rawRecalled);
  if (recalledBooks === null) return [];

  const line = chapter.provenanceLine ?? chapter.headingLine;
  const activeBookSet = new Set(input.activeLenses.map((lens) => lens.book));
  const recalledBookSet = new Set(recalledBooks);
  const findings: RecalledIdeasAuditFinding[] = [];

  for (const book of activeBookSet) {
    if (!recalledBookSet.has(book)) {
      findings.push(
        auditFinding(
          "recalled-ideas-missing",
          line,
          refusalLine({
            problem: `New chapter "${chapter.heading}" is missing recalled ideas for active lens "${book}".`,
            repair: `add "${book}: <idea 1> / <idea 2> / <idea 3>" to the chapter provenance "recalled ideas" field.`,
          }),
        ),
      );
    }
  }

  for (const book of recalledBooks) {
    if (!activeBookSet.has(book)) {
      findings.push(
        auditFinding(
          "recalled-ideas-unknown",
          line,
          refusalLine({
            problem: `New chapter "${chapter.heading}" lists recalled ideas for "${book}", which is not an active lens on this record.`,
            repair: `remove "${book}" from the chapter provenance "recalled ideas" field.`,
          }),
        ),
      );
    }
  }

  return findings;
}

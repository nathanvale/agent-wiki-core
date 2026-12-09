import { isValidRecalledIdeas } from "../../section/provenance/fields/rules.ts";
import { parseChapterProvenance } from "../../section/provenance/rules.ts";
import type { ParsedDraftBlock } from "../parse/rules.ts";

export type RecalledIdeasAuditFindingKind =
  | "recalled-ideas-missing"
  | "recalled-ideas-unknown";

type RecalledIdeasAuditFinding = {
  readonly check: "draft-audit";
  readonly kind: RecalledIdeasAuditFindingKind;
  readonly line: number;
  readonly detail: string;
};

type ActiveLensBook = {
  readonly book: string;
};

const recalledIdeasItemPattern = /^([^:]+): ([^/]+) \/ ([^/]+) \/ ([^/]+)$/;

function auditFinding(
  kind: RecalledIdeasAuditFindingKind,
  line: number,
  detail: string,
): RecalledIdeasAuditFinding {
  return { check: "draft-audit", kind, line, detail };
}

function recalledBooksFromValue(raw: string): readonly string[] | null {
  if (!isValidRecalledIdeas(raw)) return null;
  const books: string[] = [];
  const seen = new Set<string>();
  for (const item of raw.split(" | ")) {
    const matched = recalledIdeasItemPattern.exec(item);
    const book = matched?.[1];
    if (book === undefined) return null;
    if (!seen.has(book)) {
      seen.add(book);
      books.push(book);
    }
  }
  return books;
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
  readonly activeLenses: readonly ActiveLensBook[];
}): readonly RecalledIdeasAuditFinding[] {
  const chapter = input.singleNewChapter;
  if (chapter === null || chapter.provenanceRaw === null) return [];
  const parsed = parseChapterProvenance(chapter.provenanceRaw, false);
  if (hasMalformedRecalledIdeasFault(parsed)) return [];
  const rawRecalled = parsed.fields.get("recalled ideas");
  const recalledBooks =
    rawRecalled === undefined ? [] : recalledBooksFromValue(rawRecalled);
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
          `New chapter "${chapter.heading}" is missing recalled ideas for active lens "${book}". Repair: add "${book}: <idea 1> / <idea 2> / <idea 3>" to the chapter provenance "recalled ideas" field.`,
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
          `New chapter "${chapter.heading}" lists recalled ideas for "${book}", which is not an active lens on this record. Repair: remove "${book}" from the chapter provenance "recalled ideas" field.`,
        ),
      );
    }
  }

  return findings;
}

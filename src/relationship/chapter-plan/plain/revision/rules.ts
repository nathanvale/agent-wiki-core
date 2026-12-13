import { z } from "zod";

const laterChapterReferenceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("chapter-ref"),
    chapterKey: z.string().min(1),
  }),
  z.object({
    kind: z.literal("confirmed-row"),
    rowId: z.string().min(1),
  }),
]);

const reconfirmationItemSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("pattern-confirmed-row"),
    rowId: z.string().min(1),
    date: z.string().min(1),
    patternKind: z.string().min(1),
    revisedChapterKey: z.string().min(1),
    revisedDate: z.string().min(1),
  }),
  z.object({
    kind: z.literal("later-chapter-pattern"),
    chapterKey: z.string().min(1),
    claimPosition: z.int().min(1),
    revisedChapterKey: z.string().min(1),
    revisedDate: z.string().min(1),
    reference: laterChapterReferenceSchema,
  }),
]);

const chapterPlanRevisionPlainDataSchema = z.object({
  summaryRevisionTail: z.string().min(1).optional(),
  provenanceRevisionTail: z.string().min(1).optional(),
  revisionReason: z.string().min(1).optional(),
  originalApprovedDate: z.string().min(1).optional(),
  proposedLines: z.array(z.string().min(1)).optional(),
  reconfirm: z.array(reconfirmationItemSchema).optional(),
});

type ParsedReconfirmationItem = z.infer<typeof reconfirmationItemSchema>;

function formatReconfirmationItem(item: ParsedReconfirmationItem): string {
  switch (item.kind) {
    case "pattern-confirmed-row":
      return `- ${item.rowId} (${item.date}, ${item.patternKind}; revised chapter ${item.revisedChapterKey} on ${item.revisedDate})`;
    case "later-chapter-pattern":
      switch (item.reference.kind) {
        case "chapter-ref":
          return `- chapter ${item.chapterKey} claim ${String(item.claimPosition)} (cites chapter ${item.reference.chapterKey}; revised ${item.revisedChapterKey} on ${item.revisedDate})`;
        case "confirmed-row":
          return `- chapter ${item.chapterKey} claim ${String(item.claimPosition)} (cites log ${item.reference.rowId}; revised ${item.revisedChapterKey} on ${item.revisedDate})`;
        default: {
          const unhandled: never = item.reference;
          return unhandled;
        }
      }
    default: {
      const unhandled: never = item;
      return unhandled;
    }
  }
}

export function chapterPlanRevisionPlainLines(input: {
  readonly data: unknown;
}): readonly string[] {
  const parsed = chapterPlanRevisionPlainDataSchema.safeParse(input.data);
  if (!parsed.success) return [];
  const data = parsed.data;
  const lines: string[] = [];
  if (data.summaryRevisionTail !== undefined) {
    lines.push(`Summary revision tail: ${data.summaryRevisionTail}`);
  }
  if (data.provenanceRevisionTail !== undefined) {
    lines.push(`Provenance revision tail: ${data.provenanceRevisionTail}`);
  }
  if (data.revisionReason !== undefined) {
    lines.push(`Revision reason: ${data.revisionReason}`);
  }
  if (data.originalApprovedDate !== undefined) {
    lines.push(`Original approved date: ${data.originalApprovedDate}`);
  }
  if (data.proposedLines !== undefined && data.proposedLines.length > 0) {
    lines.push(
      "Proposed reopen lines:",
      ...data.proposedLines.map((line) => `- ${line}`),
    );
  }
  if (data.reconfirm !== undefined && data.reconfirm.length > 0) {
    lines.push("Reconfirm:", ...data.reconfirm.map(formatReconfirmationItem));
  }
  return lines;
}

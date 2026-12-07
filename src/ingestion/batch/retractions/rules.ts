import { z } from "zod";
import type { PartyKey } from "../../party-key/rules.ts";
import { ingestionLimits } from "../../rules.ts";
import { fieldsOf } from "../findings/rules.ts";
import type { BatchFindingEntry, Path } from "../findings/rules.ts";
import { itemSubjectFindings } from "../item-subject/rules.ts";

export const storeEpochShape = z.int().min(0).brand<"StoreEpoch">();

export type StoreEpoch = z.infer<typeof storeEpochShape>;

export const initialStoreEpoch: StoreEpoch = storeEpochShape.parse(0);

export function parseStoreEpoch(value: unknown): StoreEpoch | null {
  const parsed = storeEpochShape.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function batchStoreEpoch(batch: {
  readonly storeEpoch?: StoreEpoch | undefined;
}): StoreEpoch {
  return batch.storeEpoch ?? initialStoreEpoch;
}

export const retractionParserOnlyRules = [
  "items and retractions together hold at most 5,000 entries",
  "retraction IDs are unique across items and retractions",
  "each retraction names either record or party, never both or neither",
  "each retraction's record is listed in records and its party is listed in parties",
  "no phone number or email address in a retraction ID or record ID",
] as const;

export function retractionShape(
  itemIdSchema: z.ZodType<string>,
  recordIdSchema: z.ZodType<string>,
  partyKeySchema: z.ZodType<string>,
) {
  return z.strictObject({
    id: itemIdSchema,
    record: recordIdSchema.optional(),
    party: partyKeySchema.optional(),
  });
}

type RetractionFindingsOptions = {
  readonly retractions: readonly unknown[] | null;
  readonly itemsCount: number;
  readonly listedRecords: ReadonlySet<string> | null;
  readonly listedParties: ReadonlySet<PartyKey> | null;
  readonly seenIds: Set<string>;
  readonly itemIdSchema: z.ZodType<string>;
  readonly recordIdSchema: z.ZodType<string>;
  readonly contactFinding: (raw: unknown, path: Path) => BatchFindingEntry[];
};

function validString(value: unknown, schema: z.ZodType<string>): string | null {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function batchRetractionFindings(
  options: RetractionFindingsOptions,
): BatchFindingEntry[] {
  const { retractions, itemsCount } = options;
  if (retractions === null || retractions.length === 0) return [];
  const combinedCount = itemsCount + retractions.length;
  if (combinedCount > ingestionLimits.items) {
    return itemsCount <= ingestionLimits.items &&
      retractions.length <= ingestionLimits.items
      ? [{ path: ["retractions"], kind: "too-many-items" }]
      : [];
  }
  return retractions.flatMap((raw, index): BatchFindingEntry[] => {
    const entry = fieldsOf(raw);
    const findings: BatchFindingEntry[] = [
      ...options.contactFinding(entry.get("id"), ["retractions", index, "id"]),
      ...options.contactFinding(entry.get("record"), [
        "retractions",
        index,
        "record",
      ]),
      ...itemSubjectFindings(
        entry,
        index,
        options.listedParties,
        "retractions",
      ),
    ];
    const id = validString(entry.get("id"), options.itemIdSchema);
    if (id !== null) {
      if (options.seenIds.has(id)) {
        findings.push({
          path: ["retractions", index, "id"],
          kind: "duplicate-id",
        });
      }
      options.seenIds.add(id);
    }
    const record = validString(entry.get("record"), options.recordIdSchema);
    if (
      record !== null &&
      options.listedRecords !== null &&
      !options.listedRecords.has(record)
    ) {
      findings.push({
        path: ["retractions", index, "record"],
        kind: "record-not-listed",
      });
    }
    return findings;
  });
}

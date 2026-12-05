import { z } from "zod";

export const unfiledParserOnlyRules = [
  "no phone number or email address in an unfiled entry's record ID",
  "each record ID in unfiled is unique",
  "each unfiled entry's record is listed in records",
  "each unfiled entry's family is declared",
] as const;

export function unfiledRecordShape(
  recordIdSchema: z.ZodType<string>,
  familySchema: z.ZodType<string>,
) {
  return z.strictObject({
    record: recordIdSchema,
    family: familySchema,
  });
}

type UnfiledFoundKind =
  | "contact-value"
  | "duplicate-record"
  | "record-not-listed"
  | "undeclared-family";

type UnfiledFound = {
  readonly path: readonly (string | number)[];
  readonly kind: UnfiledFoundKind;
};

type UnfiledCheckInput = {
  readonly unfiled: readonly unknown[] | null;
  readonly listedRecords: ReadonlySet<string> | null;
  readonly enabledFamilies: ReadonlySet<string>;
  readonly recordIdSchema: z.ZodType<string>;
  readonly familySchema: z.ZodType<string>;
  readonly holdsContactValue: (value: unknown) => boolean;
};

function fieldsOf(value: unknown): ReadonlyMap<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? new Map(Object.entries(value))
    : new Map();
}

function valid(value: unknown, schema: z.ZodType<string>): string | null {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function unfiledRecordFindings(
  input: UnfiledCheckInput,
): UnfiledFound[] {
  const seen = new Set<string>();
  return (input.unfiled ?? []).flatMap((raw, index): UnfiledFound[] => {
    const entry = fieldsOf(raw);
    const rawRecord = entry.get("record");
    const recordPath = ["unfiled", index, "record"] as const;
    const findings: UnfiledFound[] = input.holdsContactValue(rawRecord)
      ? [{ path: recordPath, kind: "contact-value" }]
      : [];
    const record = valid(rawRecord, input.recordIdSchema);
    if (record !== null) {
      if (seen.has(record)) {
        findings.push({ path: recordPath, kind: "duplicate-record" });
      } else {
        seen.add(record);
      }
      if (input.listedRecords !== null && !input.listedRecords.has(record)) {
        findings.push({ path: recordPath, kind: "record-not-listed" });
      }
    }
    const family = valid(entry.get("family"), input.familySchema);
    if (family !== null && !input.enabledFamilies.has(family)) {
      findings.push({
        path: ["unfiled", index, "family"],
        kind: "undeclared-family",
      });
    }
    return findings;
  });
}

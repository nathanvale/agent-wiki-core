import { createHash } from "node:crypto";
import { z } from "zod";
import type {
  RecordIdGrant,
  RecordIdRefusalCode,
} from "../../note-name/record-id-grant/rules.ts";
import type { RecordId, SurfaceFault } from "../../note-surface/rules.ts";
import { refusalLine } from "../../shared/refusal-line.ts";
import type { NoteFingerprint } from "../edit/rules.ts";

const planFingerprintSchema = z
  .string()
  .regex(/^[0-9a-f]{64}$/)
  .brand<"RecordIdPlanFingerprint">();

export type PlanFingerprint = z.infer<typeof planFingerprintSchema>;

export function parsePlanFingerprint(value: unknown): PlanFingerprint | null {
  const parsed = planFingerprintSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

type RecordIdPlanEntry = {
  readonly note: string;
  readonly family: string;
  readonly recordId: RecordId;
  readonly baseFingerprint: NoteFingerprint;
  readonly afterFingerprint: NoteFingerprint;
};

type PreparedRecordIdEntry = {
  readonly entry: RecordIdPlanEntry;
  readonly grant: RecordIdGrant;
  readonly baseBytes: Uint8Array;
  readonly afterBytes: Uint8Array;
};

type RecordIdPlanRefusal = {
  readonly note: string;
  readonly code: RecordIdRefusalCode;
  readonly cause: string;
};

export type RecordIdPlanOutcome =
  | {
      readonly kind: "planned";
      readonly planFingerprint: PlanFingerprint;
      readonly entries: readonly [RecordIdPlanEntry, ...RecordIdPlanEntry[]];
      readonly preparedEntries: readonly [
        PreparedRecordIdEntry,
        ...PreparedRecordIdEntry[],
      ];
    }
  | { readonly kind: "complete" }
  | {
      readonly kind: "refused";
      readonly refusals: readonly [
        RecordIdPlanRefusal,
        ...RecordIdPlanRefusal[],
      ];
    }
  | { readonly kind: "surface-fault"; readonly fault: SurfaceFault }
  | { readonly kind: "precondition"; readonly message: string };

export function fingerprintOfPlanEntries(
  entries: readonly RecordIdPlanEntry[],
): PlanFingerprint {
  const canonical = JSON.stringify(
    entries.map((entry) => ({
      note: entry.note,
      family: entry.family,
      recordId: entry.recordId,
      baseFingerprint: entry.baseFingerprint,
      afterFingerprint: entry.afterFingerprint,
    })),
  );
  const hex = createHash("sha256").update(canonical, "utf8").digest("hex");
  return planFingerprintSchema.parse(hex);
}

export function formatRecordIdRefusals(
  refusals: readonly [RecordIdPlanRefusal, ...RecordIdPlanRefusal[]],
  prefix?: string,
): string {
  const lines = refusals.map(
    (item) => `${item.note} [${item.code}]: ${item.cause}`,
  );
  if (prefix !== undefined) {
    return refusalLine({
      problem: `${prefix}: ${lines.join(" | ")}`,
      repair: "fix the reported note(s) and run note record-id plan again.",
    });
  }
  return lines.join("\n");
}

function ownField(record: object, key: string): unknown {
  return Object.hasOwn(record, key) ? Reflect.get(record, key) : undefined;
}

function ownString(record: object, key: string): string | undefined {
  const value = ownField(record, key);
  return typeof value === "string" ? value : undefined;
}

function formatPlainEntryLine(item: unknown): string | null {
  if (typeof item !== "object" || item === null) return null;
  const note = ownString(item, "note");
  const family = ownString(item, "family");
  const recordId = ownString(item, "recordId");
  if (note === undefined || family === undefined || recordId === undefined) {
    return null;
  }
  return `  ${note} (${family}): + record_id: ${recordId}`;
}

export function recordIdPlainLines(envelope: {
  readonly result: { readonly data: unknown };
}): readonly string[] {
  const data = envelope.result.data;
  if (typeof data !== "object" || data === null) {
    throw new Error("Fall back to default kernel plain output.");
  }
  const status = ownString(data, "status");
  if (status === undefined) {
    throw new Error("Fall back to default kernel plain output.");
  }
  const lines: string[] = [`Status: ${status}`];
  const planFingerprint = ownString(data, "planFingerprint");
  if (planFingerprint !== undefined) {
    lines.push(`Plan fingerprint: ${planFingerprint}`);
  }
  const entries = ownField(data, "entries");
  if (!Array.isArray(entries) || entries.length === 0) return lines;
  const items: readonly unknown[] = entries;
  const entryLines = items.flatMap((item) => {
    const line = formatPlainEntryLine(item);
    return line === null ? [] : [line];
  });
  return entryLines.length === 0
    ? lines
    : [...lines, "Entries:", ...entryLines];
}

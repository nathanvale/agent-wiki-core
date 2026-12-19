import { createHash } from "node:crypto";
import { z } from "zod";
import type {
  RecordIdGrant,
  RecordIdRefusalCode,
} from "../../note-name/record-id-grant/rules.ts";
import type { RecordId, SurfaceFault } from "../../note-surface/rules.ts";
import { refusalLine } from "../../shared/refusal-line.ts";
import type { NoteEditRefusalReason, NoteFingerprint } from "../edit/rules.ts";

const planFingerprintSchema = z
  .string()
  .regex(/^[0-9a-f]{64}$/)
  .brand<"RecordIdPlanFingerprint">();

export type PlanFingerprint = z.infer<typeof planFingerprintSchema>;

export function parsePlanFingerprint(value: unknown): PlanFingerprint | null {
  const parsed = planFingerprintSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export type RecordIdPlanScope =
  | { readonly kind: "single-note"; readonly notePath: string }
  | { readonly kind: "whole-wiki"; readonly notePaths: readonly string[] };

export type RecordIdPlanEntry = {
  readonly note: string;
  readonly family: string;
  readonly recordId: RecordId;
  readonly baseFingerprint: NoteFingerprint;
  readonly afterFingerprint: NoteFingerprint;
};

export type PreparedRecordIdEntry = {
  readonly entry: RecordIdPlanEntry;
  readonly grant: RecordIdGrant;
  readonly baseBytes: Uint8Array;
  readonly afterBytes: Uint8Array;
};

export type RecordIdPlanRefusal = {
  readonly note: string;
  readonly code: RecordIdRefusalCode;
  readonly cause: string;
};

export type RecordIdPlanOutcome =
  | {
      readonly kind: "planned";
      readonly scope: RecordIdPlanScope;
      readonly planFingerprint: PlanFingerprint;
      readonly entries: readonly [RecordIdPlanEntry, ...RecordIdPlanEntry[]];
      readonly preparedEntries: readonly [
        PreparedRecordIdEntry,
        ...PreparedRecordIdEntry[],
      ];
    }
  | { readonly kind: "complete"; readonly scope: RecordIdPlanScope }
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

export function planEditRefusalProblem(
  notePath: string,
  reason: NoteEditRefusalReason,
  detail: string,
): string {
  switch (reason) {
    case "header-contract-refused":
      return `Note "${notePath}" failed an unrelated header contract check (record_id was not the cause): ${detail}`;
    case "header-parse-invalid":
    case "header-write-repeated":
    case "header-identity-immutable":
    case "header-format-refused":
    case "family-table-invalid":
    case "archetype-table-invalid":
    case "note-utf8-invalid":
    case "section-missing":
    case "section-undeclared":
    case "section-duplicate":
    case "section-command-owned":
    case "section-marked-block":
    case "section-open-fence":
    case "line-invalid":
    case "line-not-found":
    case "line-ambiguous":
      return `Note "${notePath}" could not be planned for record_id: ${detail}`;
    default: {
      const unhandled: never = reason;
      return unhandled;
    }
  }
}

export function planEditRefusalRepair(
  reason: NoteEditRefusalReason,
  originalRepair: string | null,
): string {
  switch (reason) {
    case "header-contract-refused":
    case "header-parse-invalid":
    case "header-write-repeated":
    case "header-identity-immutable":
    case "header-format-refused":
      return "fix the header field named above and run note record-id plan again.";
    case "family-table-invalid":
    case "archetype-table-invalid":
    case "note-utf8-invalid":
    case "section-missing":
    case "section-undeclared":
    case "section-duplicate":
    case "section-command-owned":
    case "section-marked-block":
    case "section-open-fence":
    case "line-invalid":
    case "line-not-found":
    case "line-ambiguous":
      return (
        originalRepair ??
        "fix the problem named above and run note record-id plan again."
      );
    default: {
      const unhandled: never = reason;
      return unhandled;
    }
  }
}

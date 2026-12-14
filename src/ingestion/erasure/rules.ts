import { z } from "zod";
import { contactValues } from "../../contact-values/rules.ts";
import type { StoreEpoch } from "../batch/rules.ts";
import { partyKeyShape } from "../party-key/rules.ts";
import { ingestionStringShapes } from "../rules.ts";

const lowerCaseUuidVersion4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const recordIdPattern = new RegExp(ingestionStringShapes.recordId);

const erasureRequestIdShape = z
  .string()
  .regex(lowerCaseUuidVersion4)
  .brand<"ErasureRequestId">();

export type ErasureRequestId = z.infer<typeof erasureRequestIdShape>;

export type ErasureStep = "prepared" | "removed" | "cleaned" | "completed";

type ErasureStepMark =
  | "before-prepare-commit"
  | "after-prepare-commit"
  | "after-floor-write"
  | "after-remove"
  | "after-clean"
  | "after-complete";

export type OnErasureStep = (mark: ErasureStepMark) => void;

type ErasureRefusalFindingKind =
  | "unreadable"
  | "json"
  | "version"
  | "unknown-key"
  | "shape"
  | "contact-value"
  | "missing-store"
  | "no-history"
  | "request-id-held"
  | "unknown-request-id";

export type ErasureRefusalFinding = {
  readonly position: string;
  readonly kind: ErasureRefusalFindingKind;
};

export type ErasureNoteCounts = {
  readonly chapters: number;
  readonly claims: number;
};

export type ErasureReplyData = {
  readonly requestId: ErasureRequestId;
  readonly storeEpoch: StoreEpoch;
  readonly phasesCompleted: readonly ErasureStep[];
  readonly remainingOwnerSteps: readonly string[];
  readonly noteCounts?: ErasureNoteCounts;
  readonly logRows?: number;
};

type ParsedErasureRequest = {
  readonly version: 1;
  readonly requestId: ErasureRequestId;
  readonly record: string;
};

type ErasureRequestParseOutcome =
  | { readonly ok: true; readonly value: ParsedErasureRequest }
  | { readonly ok: false; readonly findings: readonly ErasureRefusalFinding[] };

export function parseErasureRequestId(value: unknown): ErasureRequestId | null {
  const parsed = erasureRequestIdShape.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export const erasureJsonSchemaFile =
  "examples/ingestion/erasure-v1.schema.json";

export const erasureSchemaId = "urn:agent-wiki-core:erasure-request:version-1";

export const erasureRequestSchema = z.strictObject({
  version: z.literal(1),
  requestId: erasureRequestIdShape,
  record: z.string().regex(recordIdPattern),
});

export const remainingErasureSteps: readonly string[] = [
  "Remove the person's rows from people-list.json.",
  "Remove or keep the note's relationship section (its blocks now read as hand-kept because their block entries are gone).",
  "Re-export batches from sources at the new store epoch before pushing again.",
  "Repeat the erasure on each other machine that holds a copy of the item store.",
  "Strictest notes kept in locked storage are not reached by erasure.",
];

function recordHasContactValue(raw: unknown): boolean {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return false;
  }
  const value = new Map<string, unknown>(Object.entries(raw)).get("record");
  return (
    typeof value === "string" &&
    contactValues(value, { mode: "strict" }).length > 0
  );
}

function issueKind(issue: z.core.$ZodIssue): ErasureRefusalFindingKind {
  if (issue.code === "unrecognized_keys") return "unknown-key";
  if (issue.path[0] === "version") return "version";
  return "shape";
}

export function parseErasureRequestText(
  text: string,
): ErasureRequestParseOutcome {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return { ok: false, findings: [{ position: "$", kind: "json" }] };
    }
    throw error;
  }
  const recordHasContact = recordHasContactValue(raw);
  const parsed = erasureRequestSchema.safeParse(raw);
  if (!parsed.success) {
    const findings: ErasureRefusalFinding[] = parsed.error.issues.map(
      (issue) => {
        const position =
          issue.path.length === 0 ? "$" : issue.path.map(String).join(".");
        const kind =
          position === "record" && recordHasContact
            ? "contact-value"
            : issueKind(issue);
        return { position, kind };
      },
    );
    if (
      recordHasContact &&
      !findings.some((finding) => finding.position === "record")
    ) {
      findings.push({ position: "record", kind: "contact-value" });
    }
    return { ok: false, findings };
  }
  if (recordHasContact) {
    return {
      ok: false,
      findings: [{ position: "record", kind: "contact-value" }],
    };
  }
  const requestId = parseErasureRequestId(parsed.data.requestId);
  if (requestId === null) {
    return { ok: false, findings: [{ position: "requestId", kind: "shape" }] };
  }
  return {
    ok: true,
    value: {
      version: 1,
      requestId,
      record: parsed.data.record,
    },
  };
}

const sourceNamePattern = new RegExp(ingestionStringShapes.name);
const itemIdPattern = new RegExp(ingestionStringShapes.itemId);
const nonEmptyTrimmedStringSchema = z
  .string()
  .min(1)
  .refine((value) => value.trim() === value);
const storedRecordIdSchema = z.string().regex(recordIdPattern);
const storedOperationIdsSchema = z.array(nonEmptyTrimmedStringSchema).min(1);
const itemKeyPairSchema = z.tuple([
  z.string().regex(sourceNamePattern),
  z.string().regex(itemIdPattern),
]);
const storedPartyKeysSchema = z.strictObject({
  erasedItemParties: z.array(partyKeyShape),
});
const storedItemKeysSchema = z.strictObject({
  items: z.array(itemKeyPairSchema),
  retractions: z.array(itemKeyPairSchema),
});

export type StoredErasurePartyKeys = z.infer<typeof storedPartyKeysSchema>;
export type StoredErasureItemKeys = z.infer<typeof storedItemKeysSchema>;

function parseJsonStrict(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

export function parseErasureStep(value: unknown): ErasureStep | null {
  switch (value) {
    case "prepared":
    case "removed":
    case "cleaned":
    case "completed":
      return value;
    default:
      return null;
  }
}

export function parseStoredErasureFormatVersion(
  storedVersion: unknown,
  storeFormatVersion: number,
): number | null {
  if (
    typeof storedVersion !== "number" ||
    !Number.isInteger(storedVersion) ||
    storedVersion < 6 ||
    storedVersion > storeFormatVersion
  ) {
    return null;
  }
  return storedVersion;
}

export function parseStoredOperationId(value: unknown): string | null {
  const parsed = nonEmptyTrimmedStringSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function parseStoredErasureRecordId(value: unknown): string | null {
  const parsed = storedRecordIdSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function parseStoredOperationIds(
  text: string,
): readonly string[] | null {
  const parsed = storedOperationIdsSchema.safeParse(parseJsonStrict(text));
  return parsed.success ? parsed.data : null;
}

export function parseStoredErasurePartyKeys(
  text: string,
): StoredErasurePartyKeys | null {
  const parsed = storedPartyKeysSchema.safeParse(parseJsonStrict(text));
  return parsed.success ? parsed.data : null;
}

export function parseStoredErasureItemKeys(
  text: string,
): StoredErasureItemKeys | null {
  const parsed = storedItemKeysSchema.safeParse(parseJsonStrict(text));
  return parsed.success ? parsed.data : null;
}

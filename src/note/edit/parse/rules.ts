import { createHash } from "node:crypto";
import { z } from "zod";
import { parseBlockMarker } from "../../../block-marker/rules.ts";
import type {
  HeaderValue,
  SectionHeading,
} from "../../../note-surface/rules.ts";
import type { LocalDay } from "../../../shared/local-day/rules.ts";
import type { Note } from "../../../shared/rules.ts";
import {
  hasOpenHtmlComment,
  isValidSingleEditLine,
} from "../section/line/rules.ts";
import type { SectionEditRefusalReason } from "../section/rules.ts";
import { hasRepair, refusalLine } from "../../../shared/refusal-line.ts";

const noteFingerprintSchema = z
  .string()
  .regex(/^[0-9a-f]{64}$/)
  .brand<"NoteFingerprint">();

export const noteEditJsonSchemaFile =
  "examples/note-edit/edit-file.schema.json";

export const noteEditSchemaId = "urn:agent-wiki-core:note-edit-file:version-1";

const headerFieldKeyMessage =
  "Header field key must be trimmed, non-empty, well-formed single-line text.";

const sectionEditHeadingMessage =
  "Section heading must be trimmed, non-empty, well-formed single-line text without a leading #, block marker, or unclosed HTML comment.";

const singleEditLineMessage =
  "Edit line must be a non-empty, well-formed single line without Markdown headings, fences, setext underlines, block markers, or unclosed HTML comments.";

const headerFieldKeySchema = z
  .string()
  .min(1, { message: headerFieldKeyMessage })
  .refine(
    (value) =>
      value.length > 0 &&
      value.trim() === value &&
      !/[\r\n\0]/.test(value) &&
      value.isWellFormed(),
    {
      message: headerFieldKeyMessage,
    },
  )
  .brand<"HeaderFieldKey">();

const sectionEditHeadingSchema = z
  .string()
  .min(1, { message: sectionEditHeadingMessage })
  .refine(
    (value) =>
      value.length > 0 &&
      value.trim() === value &&
      !/[\r\n\0]/.test(value) &&
      !value.startsWith("#") &&
      value.isWellFormed() &&
      !hasOpenHtmlComment(value) &&
      parseBlockMarker(value) === null,
    {
      message: sectionEditHeadingMessage,
    },
  )
  .brand<"SectionEditHeading">();

const singleEditLineSchema = z
  .string()
  .min(1, { message: singleEditLineMessage })
  .refine(isValidSingleEditLine, {
    message: singleEditLineMessage,
  })
  .brand<"SingleEditLine">();

const headerStringValueSchema = z
  .string()
  .refine((value) => !/[\r\n\0]/.test(value) && value.isWellFormed(), {
    message:
      "Header string value must be well-formed single-line text without NUL characters.",
  });

const headerNumberValueSchema = z
  .number()
  .finite()
  .refine((value) => !Object.is(value, -0), {
    message: "Header number value cannot be -0.",
  });

const headerValueSchema = z.union([
  headerStringValueSchema,
  headerNumberValueSchema,
  z.boolean(),
  z.array(headerStringValueSchema),
  z.null(),
]);

const headerWriteShape = z.strictObject({
  name: headerFieldKeySchema,
  value: headerValueSchema,
});

const sectionAppendShape = z.strictObject({
  kind: z.literal("append"),
  section: sectionEditHeadingSchema,
  line: singleEditLineSchema,
  createIfMissing: z.boolean().default(false),
});

const sectionReplaceShape = z.strictObject({
  kind: z.literal("replace"),
  section: sectionEditHeadingSchema,
  matchLine: singleEditLineSchema,
  nextLine: singleEditLineSchema,
});

const sectionRemoveShape = z.strictObject({
  kind: z.literal("remove"),
  section: sectionEditHeadingSchema,
  matchLine: singleEditLineSchema,
});

const sectionLineEditShape = z.discriminatedUnion("kind", [
  sectionAppendShape,
  sectionReplaceShape,
  sectionRemoveShape,
]);

export const noteEditFileShape = z.strictObject({
  headerWrites: z.array(headerWriteShape).optional(),
  sectionLineEdits: z.array(sectionLineEditShape).optional(),
});

export type NoteFingerprint = z.infer<typeof noteFingerprintSchema>;
export type HeaderFieldKey = z.infer<typeof headerFieldKeySchema>;
export type SectionEditHeading = z.infer<typeof sectionEditHeadingSchema>;
export type SingleEditLine = z.infer<typeof singleEditLineSchema>;

type NonEmpty<T> = readonly [T, ...T[]];

export type NoteEditHeaderWrite = {
  readonly name: HeaderFieldKey;
  readonly value: HeaderValue;
};

export type SectionLineEdit =
  | {
      readonly kind: "append";
      readonly section: SectionEditHeading;
      readonly line: SingleEditLine;
      readonly createIfMissing: boolean;
    }
  | {
      readonly kind: "replace";
      readonly section: SectionEditHeading;
      readonly matchLine: SingleEditLine;
      readonly nextLine: SingleEditLine;
    }
  | {
      readonly kind: "remove";
      readonly section: SectionEditHeading;
      readonly matchLine: SingleEditLine;
    };

export type NoteEditChanges =
  | {
      readonly kind: "header-only";
      readonly headerWrites: NonEmpty<NoteEditHeaderWrite>;
    }
  | {
      readonly kind: "section-only";
      readonly sectionLineEdits: NonEmpty<SectionLineEdit>;
    }
  | {
      readonly kind: "header-and-section";
      readonly headerWrites: NonEmpty<NoteEditHeaderWrite>;
      readonly sectionLineEdits: NonEmpty<SectionLineEdit>;
    };

export type NoteEditHeaderChange =
  | {
      readonly name: HeaderFieldKey;
      readonly kind: "add";
      readonly after: Exclude<HeaderValue, null>;
    }
  | {
      readonly name: HeaderFieldKey;
      readonly kind: "update";
      readonly before: unknown;
      readonly after: Exclude<HeaderValue, null>;
    }
  | {
      readonly name: HeaderFieldKey;
      readonly kind: "remove";
      readonly before: unknown;
    };

export type NoteEditSectionChange =
  | {
      readonly kind: "append";
      readonly section: SectionEditHeading;
      readonly line: SingleEditLine;
      readonly createdSection: boolean;
    }
  | {
      readonly kind: "replace";
      readonly section: SectionEditHeading;
      readonly beforeLine: SingleEditLine;
      readonly afterLine: SingleEditLine;
    }
  | {
      readonly kind: "remove";
      readonly section: SectionEditHeading;
      readonly removedLine: SingleEditLine;
    };

export const recordIdHeaderFieldKey: HeaderFieldKey =
  headerFieldKeySchema.parse("record_id");

export const updatedHeaderFieldKey: HeaderFieldKey =
  headerFieldKeySchema.parse("updated");

export const replacedByHeaderFieldKey: HeaderFieldKey =
  headerFieldKeySchema.parse("replaced_by");

export type NoteEditRefusalReason =
  | "header-parse-invalid"
  | "header-write-repeated"
  | "header-identity-immutable"
  | "header-contract-refused"
  | "header-format-refused"
  | "family-table-invalid"
  | "archetype-table-invalid"
  | "note-utf8-invalid"
  | SectionEditRefusalReason;

export type NoteEditRoute = "note edit plan" | "note edit apply";

export type NoteEditPlanInput = {
  readonly notePath: string;
  readonly noteBytes: Uint8Array;
  readonly familyTableText: string;
  readonly archetypeTableText?: string;
  readonly commandOwnedSections: readonly SectionHeading[];
  readonly changes: NoteEditChanges;
  readonly day: LocalDay;
  readonly filedRecords?: readonly Note[];
  readonly route?: NoteEditRoute;
};

export type NoteEditPlanOutcome =
  | {
      readonly kind: "ready";
      readonly baseFingerprint: NoteFingerprint;
      readonly afterFingerprint: NoteFingerprint;
      readonly afterBytes: Uint8Array;
      readonly afterText: string;
      readonly headerChanges: readonly NoteEditHeaderChange[];
      readonly sectionChanges: readonly NoteEditSectionChange[];
    }
  | {
      readonly kind: "unchanged";
      readonly baseFingerprint: NoteFingerprint;
      readonly afterFingerprint: NoteFingerprint;
    }
  | {
      readonly kind: "refused";
      readonly reason: NoteEditRefusalReason;
      readonly message: string;
    };

export type NoteEditChangesParseOutcome =
  | { readonly ok: true; readonly changes: NoteEditChanges }
  | { readonly ok: false; readonly message: string };

function copyHeaderValue(value: HeaderValue): HeaderValue {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  return [...value];
}

function copySectionEdit(
  item: z.infer<typeof sectionLineEditShape>,
): SectionLineEdit {
  if (item.kind === "append") {
    return {
      kind: "append",
      section: item.section,
      line: item.line,
      createIfMissing: item.createIfMissing,
    };
  }
  if (item.kind === "replace") {
    return {
      kind: "replace",
      section: item.section,
      matchLine: item.matchLine,
      nextLine: item.nextLine,
    };
  }
  return {
    kind: "remove",
    section: item.section,
    matchLine: item.matchLine,
  };
}

function toNonEmpty<T>(items: readonly T[]): NonEmpty<T> | null {
  const first = items[0];
  return first === undefined ? null : [first, ...items.slice(1)];
}

function formatZodIssue(issue: z.core.$ZodIssue): string {
  const path = issue.path.length === 0 ? "$" : issue.path.map(String).join(".");
  return `${path}: ${issue.message}`;
}

export function ensureRepairText(
  message: string,
  fallbackRepair: string,
): string {
  return hasRepair(message)
    ? message
    : refusalLine({ problem: `${message}`, repair: `${fallbackRepair}` });
}

export function parseNoteFingerprint(value: unknown): NoteFingerprint | null {
  const parsed = noteFingerprintSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function sha256NoteFingerprint(bytes: Uint8Array): NoteFingerprint {
  const hex = createHash("sha256").update(bytes).digest("hex");
  return noteFingerprintSchema.parse(hex);
}

export function parseNoteEditChanges(
  raw: unknown,
): NoteEditChangesParseOutcome {
  const parsed = noteEditFileShape.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const detail =
      first === undefined ? "invalid edit shape" : formatZodIssue(first);
    return {
      ok: false,
      message: refusalLine({
        problem: `Invalid note edit input (${detail}).`,
        repair: "fix the edit file fields and run the command again.",
      }),
    };
  }
  const copiedHeaders: NoteEditHeaderWrite[] = (
    parsed.data.headerWrites ?? []
  ).map((write) => ({
    name: write.name,
    value: copyHeaderValue(write.value),
  }));
  const copiedSections: SectionLineEdit[] = (
    parsed.data.sectionLineEdits ?? []
  ).map(copySectionEdit);
  const nonEmptyHeaders = toNonEmpty(copiedHeaders);
  const nonEmptySections = toNonEmpty(copiedSections);
  if (nonEmptyHeaders !== null && nonEmptySections !== null) {
    return {
      ok: true,
      changes: {
        kind: "header-and-section",
        headerWrites: nonEmptyHeaders,
        sectionLineEdits: nonEmptySections,
      },
    };
  }
  if (nonEmptyHeaders !== null) {
    return {
      ok: true,
      changes: { kind: "header-only", headerWrites: nonEmptyHeaders },
    };
  }
  if (nonEmptySections !== null) {
    return {
      ok: true,
      changes: { kind: "section-only", sectionLineEdits: nonEmptySections },
    };
  }
  return {
    ok: false,
    message: refusalLine({
      problem:
        "Note edit input contains neither headerWrites nor sectionLineEdits.",
      repair:
        "provide at least one entry in headerWrites or sectionLineEdits and run the command again.",
    }),
  };
}

function headerChangeForField(
  name: HeaderFieldKey,
  beforeFields: Readonly<Record<string, unknown>>,
  afterFields: Readonly<Record<string, unknown>>,
): NoteEditHeaderChange | null {
  const hadBefore = Object.hasOwn(beforeFields, name);
  const hasAfter = Object.hasOwn(afterFields, name);
  if (!hadBefore && !hasAfter) return null;
  const before = hadBefore ? beforeFields[name] : undefined;
  const after = hasAfter ? afterFields[name] : undefined;
  if (hadBefore && hasAfter && Bun.deepEquals(before, after, true)) return null;
  if (!hasAfter) return { name, kind: "remove", before };
  const parsedAfter = headerValueSchema.safeParse(after);
  if (!parsedAfter.success || parsedAfter.data === null) return null;
  return hadBefore
    ? { name, kind: "update", before, after: parsedAfter.data }
    : { name, kind: "add", after: parsedAfter.data };
}

export function summarizeHeaderChanges(input: {
  readonly writes: readonly NoteEditHeaderWrite[];
  readonly beforeFields: Readonly<Record<string, unknown>>;
  readonly afterFields: Readonly<Record<string, unknown>>;
}): readonly NoteEditHeaderChange[] {
  const seen = new Set<HeaderFieldKey>();
  const changes: NoteEditHeaderChange[] = [];
  for (const write of input.writes) {
    if (seen.has(write.name)) continue;
    seen.add(write.name);
    const change = headerChangeForField(
      write.name,
      input.beforeFields,
      input.afterFields,
    );
    if (change !== null) changes.push(change);
  }
  return changes;
}

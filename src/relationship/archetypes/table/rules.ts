import { z } from "zod";
import type { FamilyField } from "../../../family-table/fields/rules.ts";
import { ingestionStringShapes } from "../../../ingestion/rules.ts";
import { archetypeTableRuleFindings } from "./check/rules.ts";
import {
  type ArchetypeKindName,
  type ArchetypeName,
  type ArchetypeTableFinding,
  archetypeKindNameSchema,
  archetypeNameSchema,
  archetypeTableFileName,
  archetypeTextFindings,
  duplicateArchetypeKeyFindings,
  tableFinding,
} from "./text/rules.ts";
import { refusalLine } from "../../../shared/refusal-line.ts";

export { archetypeTableFileName };
export type { ArchetypeKindName, ArchetypeName };

export const archetypeTableLimitBytes = 1_048_576;

const nameShapePattern = new RegExp(ingestionStringShapes.name);
const oneLineStringPattern = /^[^\r\n]*\S[^\r\n]*$/;
const snakeCaseFieldPattern = /^[a-z][a-z0-9_]*$/;

const oneLineStringSchema = z.string().regex(oneLineStringPattern);
const sectionIdSchema = z.string().regex(nameShapePattern).brand<"SectionId">();
const snakeCaseFieldNameSchema = z.string().regex(snakeCaseFieldPattern);

const archetypeVersionSchema = z.int().min(1).brand<"ArchetypeVersion">();
const archetypePrivacyLevelSchema = z.enum([
  "normal",
  "high",
  "strictest",
  "inherit",
]);
const archetypeChapterLengthSchema = z.enum(["monthly", "quarterly"]);

const archetypeSectionSchema = z.strictObject({
  id: sectionIdSchema,
  title: oneLineStringSchema,
  columns: z.array(oneLineStringSchema).min(1),
});

const archetypeKindSchema = z.strictObject({
  name: archetypeKindNameSchema,
  means: oneLineStringSchema,
});

const archetypeCueSchema = z.strictObject({
  label: oneLineStringSchema,
  kinds: z.array(archetypeKindNameSchema).min(1),
});

const archetypeLensSchema = z.strictObject({
  book: oneLineStringSchema,
  author: oneLineStringSchema,
  grounding: oneLineStringSchema.optional(),
});

const archetypeFieldSchema = z.strictObject({
  name: snakeCaseFieldNameSchema,
  means: oneLineStringSchema,
  valueType: z.enum(["text", "list", "date"]),
  required: z.literal(false),
  writer: z.enum(["owner", "nightly"]),
  values: z.array(oneLineStringSchema).min(1).optional(),
  maxLength: z.int().min(1).optional(),
});

const archetypeEntrySchema = z
  .strictObject({
    version: archetypeVersionSchema,
    about: oneLineStringSchema,
    privacyLevel: archetypePrivacyLevelSchema,
    sections: z.array(archetypeSectionSchema),
    kinds: z.array(archetypeKindSchema),
    questions: z.array(oneLineStringSchema),
    prompts: z.array(oneLineStringSchema).optional(),
    chapterLength: archetypeChapterLengthSchema.optional(),
    cues: z.array(archetypeCueSchema).optional(),
    lens: archetypeLensSchema.optional(),
    fields: z.array(archetypeFieldSchema).optional(),
    retired: z.literal(true).optional(),
  })
  .meta({ id: "archetype" });

export const archetypeTableShape = z.strictObject({
  formatVersion: z.literal(1),
  archetypes: z.record(archetypeNameSchema, archetypeEntrySchema),
  lensWording: oneLineStringSchema.optional(),
  relationshipDefaults: z
    .record(oneLineStringSchema, z.array(archetypeNameSchema).min(1))
    .optional(),
});

export type ArchetypeVersion = z.infer<typeof archetypeVersionSchema>;
export type ArchetypePrivacyLevel = z.infer<typeof archetypePrivacyLevelSchema>;
export type ArchetypeChapterLength = z.infer<
  typeof archetypeChapterLengthSchema
>;
export type ArchetypeSection = z.infer<typeof archetypeSectionSchema>;
export type ArchetypeKind = z.infer<typeof archetypeKindSchema>;
export type ArchetypeCue = z.infer<typeof archetypeCueSchema>;
export type ArchetypeLens = z.infer<typeof archetypeLensSchema>;
export type ArchetypeField = z.infer<typeof archetypeFieldSchema>;
export type ArchetypeEntry = z.infer<typeof archetypeEntrySchema>;

export type ArchetypeTable = {
  readonly formatVersion: 1;
  readonly archetypes: ReadonlyMap<ArchetypeName, ArchetypeEntry>;
  readonly lensWording?: string;
  readonly relationshipDefaults: ReadonlyMap<string, readonly ArchetypeName[]>;
};

export type ArchetypeTableState =
  | { readonly kind: "absent" }
  | { readonly kind: "valid"; readonly table: ArchetypeTable }
  | { readonly kind: "invalid" };

export function archetypeTableStateOf(
  table: ArchetypeTable | null | undefined,
): ArchetypeTableState {
  return table === null || table === undefined
    ? { kind: "absent" }
    : { kind: "valid", table };
}

export type ArchetypeTableRead =
  | { readonly kind: "absent" }
  | { readonly kind: "valid"; readonly table: ArchetypeTable }
  | {
      readonly kind: "invalid";
      readonly findings: readonly [
        ArchetypeTableFinding,
        ...ArchetypeTableFinding[],
      ];
    };

function formatIssuePath(path: readonly PropertyKey[]): string {
  if (path.length === 0) return "$";
  let formatted = "";
  for (const segment of path) {
    if (typeof segment === "number") {
      formatted += `[${String(segment)}]`;
    } else {
      const text = String(segment);
      formatted = formatted === "" ? text : `${formatted}.${text}`;
    }
  }
  return formatted;
}

function issueToFinding(issue: z.core.$ZodIssue): ArchetypeTableFinding {
  const position = formatIssuePath(issue.path);
  if (issue.code === "unrecognized_keys") {
    const keys = issue.keys.map((key) => `"${key}"`).join(", ");
    return tableFinding(
      "unknown-key",
      `At ${position}: unknown key ${keys} is not allowed.`,
    );
  }
  return tableFinding("shape", `At ${position}: ${issue.message}`);
}

function toNonEmptyFindings(
  findings: readonly ArchetypeTableFinding[],
): readonly [ArchetypeTableFinding, ...ArchetypeTableFinding[]] | null {
  const first = findings[0];
  return first === undefined ? null : [first, ...findings.slice(1)];
}

function buildArchetypeTable(
  parsed: z.infer<typeof archetypeTableShape>,
): ArchetypeTable {
  const archetypes = new Map<ArchetypeName, ArchetypeEntry>();
  for (const [rawName, entry] of Object.entries(parsed.archetypes)) {
    const checkedName = archetypeNameSchema.safeParse(rawName);
    if (checkedName.success) {
      archetypes.set(checkedName.data, entry);
    }
  }
  const relationshipDefaults = new Map<string, readonly ArchetypeName[]>();
  if (parsed.relationshipDefaults !== undefined) {
    for (const [relationship, names] of Object.entries(
      parsed.relationshipDefaults,
    )) {
      relationshipDefaults.set(relationship, [...names]);
    }
  }
  return {
    formatVersion: parsed.formatVersion,
    archetypes,
    ...(parsed.lensWording === undefined
      ? {}
      : { lensWording: parsed.lensWording }),
    relationshipDefaults,
  };
}

export function archetypeFieldToFamilyField(
  field: ArchetypeField,
): FamilyField {
  return {
    name: field.name,
    valueType: field.valueType,
    required: field.required,
    writer: field.writer,
    ...(field.values === undefined ? {} : { values: field.values }),
    ...(field.maxLength === undefined ? {} : { maxLength: field.maxLength }),
  };
}

export function parseArchetypeTable(input: {
  readonly rawText: string | null;
  readonly familyFieldNames?: ReadonlySet<string>;
  readonly reservedHeadings?: ReadonlySet<string>;
}): ArchetypeTableRead {
  if (input.rawText === null) return { kind: "absent" };
  let rawValue: unknown;
  try {
    rawValue = JSON.parse(input.rawText);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return {
      kind: "invalid",
      findings: [
        tableFinding(
          "shape",
          refusalLine({
            problem: "Invalid JSON in archetypes.json.",
            repair: "fix the JSON syntax in archetypes.json and run again.",
          }),
        ),
      ],
    };
  }
  const surrogateFindings = archetypeTextFindings(rawValue, "");
  const nonEmptySurrogates = toNonEmptyFindings(surrogateFindings);
  if (nonEmptySurrogates !== null) {
    return { kind: "invalid", findings: nonEmptySurrogates };
  }
  const duplicateFindings = duplicateArchetypeKeyFindings(input.rawText);
  const schemaResult = archetypeTableShape.safeParse(rawValue);
  if (!schemaResult.success) {
    const combined = [
      ...duplicateFindings,
      ...schemaResult.error.issues.map(issueToFinding),
    ];
    const nonEmpty = toNonEmptyFindings(combined);
    return nonEmpty === null
      ? {
          kind: "invalid",
          findings: [
            tableFinding("shape", "Archetype table has invalid shape."),
          ],
        }
      : { kind: "invalid", findings: nonEmpty };
  }
  const table = buildArchetypeTable(schemaResult.data);
  const semanticFindings = [
    ...duplicateFindings,
    ...archetypeTableRuleFindings(
      table,
      input.familyFieldNames ?? new Set<string>(),
      input.reservedHeadings,
    ),
  ];
  const nonEmpty = toNonEmptyFindings(semanticFindings);
  if (nonEmpty !== null) {
    return { kind: "invalid", findings: nonEmpty };
  }
  return { kind: "valid", table };
}

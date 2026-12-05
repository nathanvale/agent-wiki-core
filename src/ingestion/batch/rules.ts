import { z } from "zod";
import { contactValues } from "../../contact-values/rules.ts";
import {
  assertIngestionDeclarations,
  ingestionLimits,
  ingestionStringShapes,
} from "../rules.ts";
import type { IngestionDeclarations } from "../rules.ts";
import {
  unfiledParserOnlyRules,
  unfiledRecordFindings,
  unfiledRecordShape,
} from "./unfiled/rules.ts";

export const batchContract = { version: 1, addition: 1 } as const;

type BatchContract = typeof batchContract;

const batchJsonSchemaId = `urn:agent-wiki-core:ingestion-batch:version-${String(batchContract.version)}:addition-${String(batchContract.addition)}`;

function shaped(pattern: string) {
  return z.string().regex(new RegExp(pattern));
}

const nameSchema = shaped(ingestionStringShapes.name);
const recordIdSchema = shaped(ingestionStringShapes.recordId);
const itemIdSchema = shaped(ingestionStringShapes.itemId);
const familySchema = shaped(ingestionStringShapes.family);
const locatorSchema = shaped(ingestionStringShapes.locator);
const instantSchema = shaped(ingestionStringShapes.instant);
const localDateSchema = shaped(ingestionStringShapes.localDate);
const textSchema = shaped(ingestionStringShapes.text).max(
  ingestionLimits.textCharacters,
);

const refersToSchema = z.strictObject({
  from: localDateSchema,
  through: localDateSchema,
});

const ingestedItemV1Schema = z.strictObject({
  id: itemIdSchema,
  kind: nameSchema,
  record: recordIdSchema,
  locator: locatorSchema,
  occurred: instantSchema,
  channel: nameSchema.optional(),
  text: textSchema.optional(),
  refersTo: refersToSchema.optional(),
});

const parserOnlyRules = [
  "from is strictly before through",
  "each item's record is listed in records",
  "each locator starts with the batch's source name and a colon",
  "each item's occurred lies in the window, equal to from inside and equal to through outside",
  "item IDs and record IDs are unique",
  "no phone number or email address in an item ID, a locator or a record ID",
  "the batch's source is declared",
  "each item's kind is declared",
  "each item's channel is declared for the batch's source",
  "each item's text fits its kind's rule",
  "a refersTo span's from is not after its through",
  ...unfiledParserOnlyRules,
];

export const batchV1Schema = z
  .strictObject({
    version: z.literal(batchContract.version),
    source: nameSchema,
    window: z.strictObject({ from: instantSchema, through: instantSchema }),
    records: z.array(recordIdSchema).min(1),
    unfiled: z
      .array(unfiledRecordShape(recordIdSchema, familySchema))
      .optional(),
    items: z.array(ingestedItemV1Schema).max(ingestionLimits.items),
  })
  .meta({
    $id: batchJsonSchemaId,
    title: `Ingestion batch, contract version ${String(batchContract.version)}, addition ${String(batchContract.addition)}`,
    description: `The structure of an ingestion batch. It checks names by shape and text by the ${String(ingestionLimits.textCharacters)}-character ceiling, and holds no wiki's declared names. checkBatch alone checks these ${String(parserOnlyRules.length)} rules: ${parserOnlyRules.join("; ")}.`,
  });

export type BatchV1 = z.infer<typeof batchV1Schema>;
export type IngestedItemV1 = z.infer<typeof ingestedItemV1Schema>;

const knownBatchFindingKinds = [
  "version",
  "shape",
  "unknown-key",
  "undeclared-source",
  "undeclared-kind",
  "undeclared-channel",
  "undeclared-family",
  "text-not-allowed",
  "text-too-long",
  "too-many-items",
  "window-order",
  "record-not-listed",
  "locator-prefix",
  "outside-window",
  "duplicate-id",
  "duplicate-record",
  "contact-value",
  "instant",
  "refers-to-order",
] as const;

type KnownBatchFindingKind = (typeof knownBatchFindingKinds)[number];

type LaterBatchFindingKind = string & Record<never, never>;

export type BatchFinding = {
  readonly position: string;
  readonly kind: KnownBatchFindingKind | LaterBatchFindingKind;
  readonly id?: string;
};

type CheckedBatch =
  | { readonly ok: true; readonly value: BatchV1 }
  | {
      readonly ok: false;
      readonly findings: readonly BatchFinding[];
      readonly accepts: BatchContract;
    };

type Path = readonly (string | number)[];

type Found = { readonly path: Path; readonly kind: KnownBatchFindingKind };

type Fields = ReadonlyMap<string, unknown>;

function fieldsOf(value: unknown): Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? new Map(Object.entries(value))
    : new Map();
}

function listOf(value: unknown): readonly unknown[] | null {
  return Array.isArray(value) ? value : null;
}

function valid(value: unknown, schema: z.ZodType<string>): string | null {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function holdsContactValue(value: unknown): boolean {
  return (
    typeof value === "string" &&
    contactValues(value, { mode: "strict" }).length > 0
  );
}

function contactFinding(raw: unknown, path: Path): Found[] {
  return holdsContactValue(raw) ? [{ path, kind: "contact-value" }] : [];
}

function instantMilliseconds(value: unknown): number | null {
  const instant = valid(value, instantSchema);
  return instant === null ? null : Date.parse(instant);
}

type Window = { readonly from: number; readonly through: number };

type BatchFacts = {
  readonly declarations: IngestionDeclarations;
  readonly source: string | null;
  readonly window: Window | null;
  readonly listedRecords: ReadonlySet<string> | null;
  readonly seenIds: Set<string>;
};

function windowOf(batch: Fields): Window | null {
  const window = fieldsOf(batch.get("window"));
  const from = instantMilliseconds(window.get("from"));
  const through = instantMilliseconds(window.get("through"));
  return from === null || through === null ? null : { from, through };
}

function orderedWindow(window: Window | null): Window | null {
  return window !== null && window.from < window.through ? window : null;
}

function listedRecordsOf(records: readonly unknown[] | null) {
  if (records === null || records.length === 0) return null;
  return new Set(
    records.flatMap((record) => valid(record, recordIdSchema) ?? []),
  );
}

function recordFindings(records: readonly unknown[] | null): Found[] {
  const seen = new Set<string>();
  return (records ?? []).flatMap((raw, index): Found[] => {
    const path = ["records", index];
    const contact = contactFinding(raw, path);
    const record = valid(raw, recordIdSchema);
    if (record === null) return contact;
    const repeated = seen.has(record);
    seen.add(record);
    return repeated
      ? [...contact, { path, kind: "duplicate-record" }]
      : contact;
  });
}

function idFinding(
  item: Fields,
  facts: BatchFacts,
): KnownBatchFindingKind | null {
  const id = valid(item.get("id"), itemIdSchema);
  if (id === null) return null;
  const repeated = facts.seenIds.has(id);
  facts.seenIds.add(id);
  return repeated ? "duplicate-id" : null;
}

function recordFinding(
  item: Fields,
  facts: BatchFacts,
): KnownBatchFindingKind | null {
  const record = valid(item.get("record"), recordIdSchema);
  if (record === null || facts.listedRecords === null) return null;
  return facts.listedRecords.has(record) ? null : "record-not-listed";
}

function locatorFinding(
  item: Fields,
  facts: BatchFacts,
): KnownBatchFindingKind | null {
  const locator = valid(item.get("locator"), locatorSchema);
  if (locator === null || facts.source === null) return null;
  return locator.startsWith(`${facts.source}:`) ? null : "locator-prefix";
}

function occurredFinding(
  item: Fields,
  facts: BatchFacts,
): KnownBatchFindingKind | null {
  const occurred = instantMilliseconds(item.get("occurred"));
  const window = orderedWindow(facts.window);
  if (occurred === null || window === null) return null;
  return occurred >= window.from && occurred < window.through
    ? null
    : "outside-window";
}

function declared<Value>(
  declarations: Readonly<Record<string, Value>>,
  name: string | null,
): Value | null {
  if (name === null || !Object.hasOwn(declarations, name)) return null;
  return new Map(Object.entries(declarations)).get(name) ?? null;
}

function kindFinding(
  item: Fields,
  facts: BatchFacts,
): KnownBatchFindingKind | null {
  const kind = valid(item.get("kind"), nameSchema);
  if (kind === null) return null;
  return declared(facts.declarations.kinds, kind) === null
    ? "undeclared-kind"
    : null;
}

function channelFinding(
  item: Fields,
  facts: BatchFacts,
): KnownBatchFindingKind | null {
  const channel = valid(item.get("channel"), nameSchema);
  const source = declared(facts.declarations.sources, facts.source);
  if (channel === null || source === null) return null;
  return source.channels.includes(channel) ? null : "undeclared-channel";
}

function textFinding(
  item: Fields,
  facts: BatchFacts,
): KnownBatchFindingKind | null {
  const raw = item.get("text");
  const rule = declared(
    facts.declarations.kinds,
    valid(item.get("kind"), nameSchema),
  );
  if (typeof raw !== "string" || rule === null) return null;
  if (rule.text === false) return "text-not-allowed";
  const text = valid(raw, textSchema);
  if (text === null) return null;
  return [...text].length > rule.text.maxCharacters ? "text-too-long" : null;
}

function refersToFinding(item: Fields): KnownBatchFindingKind | null {
  const span = fieldsOf(item.get("refersTo"));
  const from = valid(span.get("from"), localDateSchema);
  const through = valid(span.get("through"), localDateSchema);
  if (from === null || through === null) return null;
  return from > through ? "refers-to-order" : null;
}

const itemRules: readonly (readonly [
  string,
  (item: Fields, facts: BatchFacts) => KnownBatchFindingKind | null,
])[] = [
  ["id", idFinding],
  ["kind", kindFinding],
  ["record", recordFinding],
  ["locator", locatorFinding],
  ["occurred", occurredFinding],
  ["channel", channelFinding],
  ["text", textFinding],
  ["refersTo", refersToFinding],
];

const contactCheckedItemFields = ["id", "record", "locator"] as const;

function itemFindings(raw: unknown, index: number, facts: BatchFacts): Found[] {
  const item = fieldsOf(raw);
  const contacts = contactCheckedItemFields.flatMap((field) =>
    contactFinding(item.get(field), ["items", index, field]),
  );
  return [
    ...contacts,
    ...itemRules.flatMap(([field, rule]): Found[] => {
      const kind = rule(item, facts);
      return kind === null ? [] : [{ path: ["items", index, field], kind }];
    }),
  ];
}

function sourceFindings(source: string | null, facts: BatchFacts): Found[] {
  return source !== null &&
    declared(facts.declarations.sources, source) === null
    ? [{ path: ["source"], kind: "undeclared-source" }]
    : [];
}

function parserOnlyFindings(
  raw: unknown,
  declarations: IngestionDeclarations,
): Found[] {
  const batch = fieldsOf(raw);
  const records = listOf(batch.get("records"));
  const unfiled = listOf(batch.get("unfiled"));
  const items = listOf(batch.get("items")) ?? [];
  const facts: BatchFacts = {
    declarations,
    source: valid(batch.get("source"), nameSchema),
    window: windowOf(batch),
    listedRecords: listedRecordsOf(records),
    seenIds: new Set(),
  };
  const windowOrder: Found[] =
    facts.window !== null && orderedWindow(facts.window) === null
      ? [{ path: ["window"], kind: "window-order" }]
      : [];
  const examined = items.length > ingestionLimits.items ? [] : items;
  return [
    ...windowOrder,
    ...sourceFindings(facts.source, facts),
    ...recordFindings(records),
    ...unfiledRecordFindings({
      unfiled,
      listedRecords: facts.listedRecords,
      enabledFamilies: new Set(declarations.families),
      recordIdSchema,
      familySchema,
      holdsContactValue,
    }),
    ...examined.flatMap((item, index) => itemFindings(item, index, facts)),
  ];
}

const parserOnlyKind = "parserOnlyKind";

function narrowedSchema(declarations: IngestionDeclarations, raw: unknown) {
  return batchV1Schema.superRefine(
    (_parsed, context) => {
      for (const found of parserOnlyFindings(raw, declarations))
        context.addIssue({
          code: "custom",
          message: found.kind,
          path: [...found.path],
          params: { [parserOnlyKind]: found.kind },
        });
    },
    { when: () => true },
  );
}

type Issue = z.core.$ZodIssue;

function isInstantPath(path: Path): boolean {
  const [first, second, third] = path;
  if (path.length === 2 && first === "window")
    return second === "from" || second === "through";
  return path.length === 3 && first === "items" && third === "occurred";
}

function structuralKind(issue: Issue, path: Path): KnownBatchFindingKind {
  const [first] = path;
  const last = path.at(-1);
  if (issue.code === "unrecognized_keys") return "unknown-key";
  if (first === "version") return "version";
  if (isInstantPath(path)) return "instant";
  if (issue.code === "too_big" && path.length === 1 && last === "items")
    return "too-many-items";
  if (issue.code === "too_big" && last === "text") return "text-too-long";
  return "shape";
}

const knownKindSchema = z.enum(knownBatchFindingKinds);

function pathOf(issue: Issue): Path {
  return issue.path.map((step) =>
    typeof step === "number" ? step : String(step),
  );
}

function foundFrom(issue: Issue): Found {
  const path = pathOf(issue);
  if (issue.code !== "custom")
    return { path, kind: structuralKind(issue, path) };
  const kind = knownKindSchema.safeParse(issue.params?.[parserOnlyKind]);
  return { path, kind: kind.success ? kind.data : "shape" };
}

function itemIndexOf(path: Path): number | null {
  const [first, second] = path;
  return first === "items" && typeof second === "number" ? second : null;
}

function samePlace(left: Found, right: Found): boolean {
  return left.path.join(".") === right.path.join(".");
}

function oneFindingPerFault(found: readonly Found[], raw: unknown): Found[] {
  const items = listOf(fieldsOf(raw).get("items")) ?? [];
  const examineItems = items.length <= ingestionLimits.items;
  const refusedText = found.filter((each) => each.kind === "text-not-allowed");
  return found.filter((each) => {
    if (!examineItems && itemIndexOf(each.path) !== null) return false;
    return !(
      each.kind === "text-too-long" &&
      refusedText.some((refused) => samePlace(refused, each))
    );
  });
}

function comparePaths(left: Path, right: Path): number {
  for (let step = 0; step < Math.min(left.length, right.length); step += 1) {
    const a = left[step] ?? "";
    const b = right[step] ?? "";
    if (a === b) continue;
    if (typeof a === "number" && typeof b === "number") return a - b;
    return String(a) < String(b) ? -1 : 1;
  }
  return left.length - right.length;
}

function cleanItemId(raw: unknown, path: Path): string | null {
  const index = itemIndexOf(path);
  if (index === null) return null;
  const item = fieldsOf(listOf(fieldsOf(raw).get("items"))?.[index]);
  const id = item.get("id");
  if (holdsContactValue(id)) return null;
  return valid(id, itemIdSchema);
}

function findingOf(found: Found, raw: unknown): BatchFinding {
  const id = cleanItemId(raw, found.path);
  return {
    position: found.path.length === 0 ? "$" : found.path.join("."),
    kind: found.kind,
    ...(id === null ? {} : { id }),
  };
}

export function checkBatch(
  raw: unknown,
  declarations: IngestionDeclarations,
): CheckedBatch {
  assertIngestionDeclarations(declarations);
  const parsed = narrowedSchema(declarations, raw).safeParse(raw);
  if (parsed.success) return { ok: true, value: parsed.data };
  const found = oneFindingPerFault(
    parsed.error.issues.map(foundFrom),
    raw,
  ).toSorted(
    (left, right) =>
      comparePaths(left.path, right.path) || (left.kind < right.kind ? -1 : 1),
  );
  return {
    ok: false,
    findings: found.map((each) => findingOf(each, raw)),
    accepts: batchContract,
  };
}

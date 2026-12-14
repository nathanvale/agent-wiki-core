import { z } from "zod";
import { contactValues } from "../../contact-values/rules.ts";
import { textOrder } from "../../shared/text/rules.ts";
import {
  assertIngestionDeclarations,
  ingestionLimits,
  ingestionStringShapes,
} from "../rules.ts";
import type { IngestionDeclarations } from "../rules.ts";
import {
  locatorSchemeFinding,
  locatorSchemeParserOnlyRule,
} from "../locator/rules.ts";
import { originKeyShape } from "../origin-key/rules.ts";
import type { PartyKey } from "../party-key/rules.ts";
import {
  batchFindingEntryFrom,
  fieldsOf,
  findingOf,
  listOf,
  orderFindingPaths,
  parserOnlyKind,
  selectBatchFindings,
} from "./findings/rules.ts";
import type {
  BatchFinding,
  BatchFindingEntry,
  BatchFindingKind,
  Path,
} from "./findings/rules.ts";
export type { BatchFinding } from "./findings/rules.ts";
import {
  itemConsentFindings,
  itemConsentParserOnlyRules,
  itemConsentV1Shape,
} from "./item-consent/rules.ts";
import {
  itemCompletionSchema,
  itemDueSchema,
  itemEventTimeFindings,
  itemEventTimeParserOnlyRules,
} from "./item-state/rules.ts";
import {
  batchHasNoSubject,
  itemSubjectFindings,
  itemSubjectParserOnlyRules,
  noSubjectFindings,
  partyKeySetOf,
  partyListFindings,
  recordIdSetOf,
} from "./item-subject/rules.ts";
import { itemTextFinding, ownWordsParserOnlyRule } from "./own-words/rules.ts";
import {
  batchRetractionFindings,
  retractionParserOnlyRules,
  retractionShape,
  storeEpochShape,
} from "./retractions/rules.ts";
export { parseStoreEpoch } from "./retractions/rules.ts";
export type { StoreEpoch } from "./retractions/rules.ts";
import {
  unfiledParserOnlyRules,
  unfiledRecordFindings,
  unfiledRecordShape,
} from "./unfiled/rules.ts";

export const batchContract = { version: 1, addition: 5 } as const;

type BatchContract = typeof batchContract;

const batchJsonSchemaId = `urn:agent-wiki-core:ingestion-batch:version-${String(batchContract.version)}:addition-${String(batchContract.addition)}`;

function shaped(pattern: string) {
  return z.string().regex(new RegExp(pattern));
}

const nameSchema = shaped(ingestionStringShapes.name);
const recordIdSchema = shaped(ingestionStringShapes.recordId);
const partyKeySchema = shaped(ingestionStringShapes.partyKey);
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
  record: recordIdSchema.optional(),
  party: partyKeySchema.optional(),
  locator: locatorSchema,
  occurred: instantSchema.optional(),
  createdAt: instantSchema.optional(),
  due: itemDueSchema.optional(),
  completion: itemCompletionSchema.optional(),
  originKey: originKeyShape.optional(),
  channel: nameSchema.optional(),
  text: textSchema.optional(),
  refersTo: refersToSchema.optional(),
  consent: itemConsentV1Shape.optional(),
});

const retractionV1Schema = retractionShape(
  itemIdSchema,
  recordIdSchema,
  partyKeySchema,
);

const parserOnlyRules = [
  "from is strictly before through",
  "each item's record is listed in records",
  "each locator starts with the batch's source name and a colon",
  "each item's occurred, when present, lies in the window, equal to from inside and equal to through outside",
  "item IDs and record IDs are unique",
  "no phone number or email address in an item ID, a locator or a record ID",
  "the batch's source is declared",
  "each item's kind is declared",
  "each item's channel is declared for the batch's source",
  "each item's text fits its kind's rule",
  ownWordsParserOnlyRule,
  "a refersTo span's from is not after its through",
  ...unfiledParserOnlyRules,
  ...itemSubjectParserOnlyRules,
  ...retractionParserOnlyRules,
  ...itemConsentParserOnlyRules,
  ...itemEventTimeParserOnlyRules,
  locatorSchemeParserOnlyRule,
];

export const batchV1Schema = z
  .strictObject({
    version: z.literal(batchContract.version),
    source: nameSchema,
    window: z.strictObject({ from: instantSchema, through: instantSchema }),
    records: z.array(recordIdSchema),
    parties: z.array(partyKeySchema).optional(),
    unfiled: z
      .array(unfiledRecordShape(recordIdSchema, familySchema))
      .optional(),
    items: z.array(ingestedItemV1Schema).max(ingestionLimits.items),
    retractions: z
      .array(retractionV1Schema)
      .max(ingestionLimits.items)
      .optional(),
    storeEpoch: storeEpochShape.optional(),
  })
  .meta({
    $id: batchJsonSchemaId,
    title: `Ingestion batch, contract version ${String(batchContract.version)}, addition ${String(batchContract.addition)}`,
    description: `The structure of an ingestion batch. It checks names by shape and text by the ${String(ingestionLimits.textCharacters)}-character ceiling, and holds no wiki's declared names. checkBatch alone checks these ${String(parserOnlyRules.length)} rules: ${parserOnlyRules.join("; ")}.`,
  });

export type BatchV1 = z.infer<typeof batchV1Schema>;
export type IngestedItemV1 = z.infer<typeof ingestedItemV1Schema>;

type CheckedBatch =
  | { readonly ok: true; readonly value: BatchV1 }
  | {
      readonly ok: false;
      readonly findings: readonly BatchFinding[];
      readonly accepts: BatchContract;
    };

type Fields = ReadonlyMap<string, unknown>;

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

function contactFinding(raw: unknown, path: Path): BatchFindingEntry[] {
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
  readonly listedParties: ReadonlySet<PartyKey> | null;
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

function recordFindings(
  records: readonly unknown[] | null,
): BatchFindingEntry[] {
  const seen = new Set<string>();
  return (records ?? []).flatMap((raw, index): BatchFindingEntry[] => {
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

function idFinding(item: Fields, facts: BatchFacts): BatchFindingKind | null {
  const id = valid(item.get("id"), itemIdSchema);
  if (id === null) return null;
  const repeated = facts.seenIds.has(id);
  facts.seenIds.add(id);
  return repeated ? "duplicate-id" : null;
}

function recordFinding(
  item: Fields,
  facts: BatchFacts,
): BatchFindingKind | null {
  const record = valid(item.get("record"), recordIdSchema);
  if (record === null || facts.listedRecords === null) return null;
  return facts.listedRecords.has(record) ? null : "record-not-listed";
}

function locatorFinding(
  item: Fields,
  facts: BatchFacts,
): BatchFindingKind | null {
  const locator = valid(item.get("locator"), locatorSchema);
  if (locator === null || facts.source === null) return null;
  if (!locator.startsWith(`${facts.source}:`)) return "locator-prefix";
  const scheme = declared(facts.declarations.sources, facts.source)?.locator;
  if (scheme === undefined) return null;
  return locatorSchemeFinding(
    locator.slice(facts.source.length + 1),
    scheme.versions,
  );
}

function occurredFinding(
  item: Fields,
  facts: BatchFacts,
): BatchFindingKind | null {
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

function kindFinding(item: Fields, facts: BatchFacts): BatchFindingKind | null {
  const kind = valid(item.get("kind"), nameSchema);
  if (kind === null) return null;
  return declared(facts.declarations.kinds, kind) === null
    ? "undeclared-kind"
    : null;
}

function channelFinding(
  item: Fields,
  facts: BatchFacts,
): BatchFindingKind | null {
  const channel = valid(item.get("channel"), nameSchema);
  const source = declared(facts.declarations.sources, facts.source);
  if (channel === null || source === null) return null;
  return source.channels.includes(channel) ? null : "undeclared-channel";
}

function textFinding(item: Fields, facts: BatchFacts): BatchFindingKind | null {
  return itemTextFinding({
    rawText: item.get("text"),
    kindRule: declared(
      facts.declarations.kinds,
      valid(item.get("kind"), nameSchema),
    ),
    batchSource: facts.source,
    ownWordsSource: facts.declarations.ownWordsSource,
    validText: (raw) => valid(raw, textSchema),
  });
}

function refersToFinding(item: Fields): BatchFindingKind | null {
  const span = fieldsOf(item.get("refersTo"));
  const from = valid(span.get("from"), localDateSchema);
  const through = valid(span.get("through"), localDateSchema);
  if (from === null || through === null) return null;
  return from > through ? "refers-to-order" : null;
}

const itemRules: readonly (readonly [
  string,
  (item: Fields, facts: BatchFacts) => BatchFindingKind | null,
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

function itemFindings(
  raw: unknown,
  index: number,
  facts: BatchFacts,
): BatchFindingEntry[] {
  const item = fieldsOf(raw);
  const contacts = contactCheckedItemFields.flatMap((field) =>
    contactFinding(item.get(field), ["items", index, field]),
  );
  const kindRule = declared(
    facts.declarations.kinds,
    valid(item.get("kind"), nameSchema),
  );
  return [
    ...contacts,
    ...itemSubjectFindings(item, index, facts.listedParties),
    ...itemEventTimeFindings({
      item,
      index,
      kindDeclared: kindRule !== null,
      kindUndated: kindRule?.undated === true,
    }),
    ...itemConsentFindings({
      item,
      index,
      consentRequired: kindRule?.consent === "required",
      contactFinding,
    }),
    ...itemRules.flatMap(([field, rule]): BatchFindingEntry[] => {
      const kind = rule(item, facts);
      return kind === null ? [] : [{ path: ["items", index, field], kind }];
    }),
  ];
}

function sourceFindings(
  source: string | null,
  facts: BatchFacts,
): BatchFindingEntry[] {
  return source !== null &&
    declared(facts.declarations.sources, source) === null
    ? [{ path: ["source"], kind: "undeclared-source" }]
    : [];
}

function parserOnlyFindings(
  raw: unknown,
  declarations: IngestionDeclarations,
): BatchFindingEntry[] {
  const batch = fieldsOf(raw);
  const records = listOf(batch.get("records"));
  const rawParties = batch.get("parties");
  const parties = listOf(rawParties);
  const noSubject = batchHasNoSubject(records, rawParties, parties);
  const unfiled = listOf(batch.get("unfiled"));
  const items = listOf(batch.get("items")) ?? [];
  const retractions = listOf(batch.get("retractions"));
  const facts: BatchFacts = {
    declarations,
    source: valid(batch.get("source"), nameSchema),
    window: windowOf(batch),
    listedRecords: recordIdSetOf(records, noSubject, recordIdSchema),
    listedParties: partyKeySetOf(rawParties, parties, noSubject),
    seenIds: new Set(),
  };
  const windowOrder: BatchFindingEntry[] =
    facts.window !== null && orderedWindow(facts.window) === null
      ? [{ path: ["window"], kind: "window-order" }]
      : [];
  const examined = items.length > ingestionLimits.items ? [] : items;
  return [
    ...windowOrder,
    ...sourceFindings(facts.source, facts),
    ...noSubjectFindings(noSubject),
    ...recordFindings(records),
    ...partyListFindings(parties),
    ...unfiledRecordFindings({
      unfiled,
      listedRecords: facts.listedRecords,
      enabledFamilies: new Set(declarations.families),
      recordIdSchema,
      familySchema,
      holdsContactValue,
    }),
    ...examined.flatMap((item, index) => itemFindings(item, index, facts)),
    ...batchRetractionFindings({
      retractions,
      itemsCount: items.length,
      listedRecords: facts.listedRecords,
      listedParties: facts.listedParties,
      seenIds: facts.seenIds,
      itemIdSchema,
      recordIdSchema,
      contactFinding,
    }),
  ];
}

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

function cleanEntryId(
  raw: unknown,
  section: "items" | "retractions",
  index: number,
): string | null {
  const entry = fieldsOf(listOf(fieldsOf(raw).get(section))?.[index]);
  const id = entry.get("id");
  if (holdsContactValue(id)) return null;
  return valid(id, itemIdSchema);
}

export function checkBatch(
  raw: unknown,
  declarations: IngestionDeclarations,
): CheckedBatch {
  assertIngestionDeclarations(declarations);
  const parsed = narrowedSchema(declarations, raw).safeParse(raw);
  if (parsed.success) return { ok: true, value: parsed.data };
  const found = selectBatchFindings(
    parsed.error.issues.map(batchFindingEntryFrom),
    raw,
  ).toSorted(
    (left, right) =>
      orderFindingPaths(left.path, right.path) ||
      textOrder(left.kind, right.kind),
  );
  return {
    ok: false,
    findings: found.map((each) => findingOf(each, raw, cleanEntryId)),
    accepts: batchContract,
  };
}

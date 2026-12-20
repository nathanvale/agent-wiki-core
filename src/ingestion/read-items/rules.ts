import { z } from "zod";
import type { StoreRefusalReason } from "../../shared/item-store/rules.ts";
import type { OriginKey } from "../origin-key/rules.ts";
import { partyKeyShape } from "../party-key/rules.ts";
import type { PartyKey } from "../party-key/rules.ts";
import { ingestionStringShapes } from "../rules.ts";
import { refusalLine } from "../../shared/refusal-line.ts";

export type StoredItemSubject =
  | { readonly kind: "record"; readonly record: string }
  | { readonly kind: "party"; readonly party: PartyKey };

export type StoredItemEventTime =
  | { readonly kind: "dated"; readonly occurred: string }
  | { readonly kind: "undated" };

export type StoredItemDue =
  | { readonly kind: "day"; readonly day: string }
  | { readonly kind: "instant"; readonly at: string };

export type StoredItemCompletion =
  | { readonly kind: "open" }
  | { readonly kind: "completed"; readonly at: string | null };

export type StoredItemConsentView =
  | {
      readonly kind: "recorded";
      readonly from: "all-participants";
      readonly recorded: string;
      readonly reference: string | null;
    }
  | { readonly kind: "none" };

export type StoredInstantSpan =
  | { readonly from: string; readonly through?: string }
  | { readonly through: string };

export type StoredItemRevisionView = {
  readonly fingerprint: string;
  readonly kind: string;
  readonly subject: StoredItemSubject;
  readonly locator: string;
  readonly eventTime: StoredItemEventTime;
  readonly createdAt: string | null;
  readonly due: StoredItemDue | null;
  readonly completion: StoredItemCompletion | null;
  readonly originKey: OriginKey | null;
  readonly channel: string | null;
  readonly text: string | null;
  readonly refersTo: { readonly from: string; readonly through: string } | null;
  readonly consent: StoredItemConsentView;
  readonly arrival: number;
  readonly arrivedAt: string;
};

export type StoredItemView = StoredItemRevisionView & {
  readonly source: string;
  readonly id: string;
  readonly eligibility: "eligible" | "retracted";
  readonly revisions: readonly [
    StoredItemRevisionView,
    ...StoredItemRevisionView[],
  ];
};

export type StoredCoverageView = {
  readonly source: string;
  readonly subject: StoredItemSubject;
  readonly from: string;
  readonly through: string;
};

export type ReadStoredItemsOptions = {
  readonly cli: string;
  readonly wikiRoot: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly suite?: string;
  readonly sources?: readonly [string, ...string[]];
  readonly kinds?: readonly [string, ...string[]];
  readonly subject?: StoredItemSubject;
  readonly occurred?: StoredInstantSpan & {
    readonly undated?: "exclude" | "include";
  };
  readonly coverage?: StoredInstantSpan;
  readonly eligibility?: "eligible" | "all";
};

export type ReadStoredItemsOutcome =
  | {
      readonly kind: "items";
      readonly storeId: string;
      readonly storeEpoch: number;
      readonly readThrough: number;
      readonly items: readonly StoredItemView[];
      readonly coverage: readonly StoredCoverageView[];
    }
  | {
      readonly kind: "no-store";
      readonly storeId: string | null;
      readonly storeEpoch: number;
    }
  | {
      readonly kind: "refused";
      readonly reason:
        | StoreRefusalReason
        | "invalid-filter"
        | "store-selection";
      readonly message: string;
    };

type ParsedStoredInstantSpan = {
  readonly fromMilliseconds: number | null;
  readonly throughMilliseconds: number | null;
};

type ParsedStoredOccurredSpan = ParsedStoredInstantSpan & {
  readonly undated: "exclude" | "include";
};

type ParsedStoredItemReadRequest = {
  readonly sources: readonly [string, ...string[]] | null;
  readonly kinds: readonly [string, ...string[]] | null;
  readonly subject: StoredItemSubject | null;
  readonly occurred: ParsedStoredOccurredSpan | null;
  readonly coverage: ParsedStoredInstantSpan | null;
  readonly eligibility: "eligible" | "all";
};

type ParsedReadStoredItemsOptions = {
  readonly cli: string;
  readonly wikiRoot: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly suite?: string;
  readonly request: ParsedStoredItemReadRequest;
};

type ParseReadStoredItemsOptionsOutcome =
  | { readonly ok: true; readonly value: ParsedReadStoredItemsOptions }
  | {
      readonly ok: false;
      readonly reason: "invalid-filter";
      readonly message: string;
    };

const nonBlankStringSchema = z
  .string()
  .refine((value) => value.trim().length > 0, "must not be blank");

const nameSchema = z.string().regex(new RegExp(ingestionStringShapes.name));

const recordIdSchema = z
  .string()
  .regex(new RegExp(ingestionStringShapes.recordId));

const validInstantSchema = z
  .string()
  .regex(new RegExp(ingestionStringShapes.instant))
  .refine(
    (value) => Number.isFinite(Date.parse(value)),
    "must be a valid calendar ISO-8601 instant with offset",
  );

function refineInstantSpan(
  span: {
    readonly from?: string | undefined;
    readonly through?: string | undefined;
  },
  context: z.RefinementCtx,
): void {
  if (span.from === undefined && span.through === undefined) {
    context.addIssue({
      code: "custom",
      message: "at least one of from or through must be set",
    });
    return;
  }
  if (
    span.from !== undefined &&
    span.through !== undefined &&
    Date.parse(span.from) >= Date.parse(span.through)
  ) {
    context.addIssue({
      code: "custom",
      message: "from must be strictly earlier than through",
    });
  }
}

const instantSpanSchema = z
  .strictObject({
    from: validInstantSchema.optional(),
    through: validInstantSchema.optional(),
  })
  .superRefine(refineInstantSpan);

const occurredSpanSchema = z
  .strictObject({
    from: validInstantSchema.optional(),
    through: validInstantSchema.optional(),
    undated: z.enum(["exclude", "include"]).optional(),
  })
  .superRefine(refineInstantSpan);

const storedItemSubjectSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("record"),
    record: recordIdSchema,
  }),
  z.strictObject({
    kind: z.literal("party"),
    party: partyKeyShape,
  }),
]);

const readStoredItemsOptionsSchema = z.strictObject({
  cli: nonBlankStringSchema,
  wikiRoot: nonBlankStringSchema,
  environment: z.record(z.string(), z.union([z.string(), z.undefined()])),
  suite: z.string().optional(),
  sources: z.array(nameSchema).min(1).optional(),
  kinds: z.array(nameSchema).min(1).optional(),
  subject: storedItemSubjectSchema.optional(),
  occurred: occurredSpanSchema.optional(),
  coverage: instantSpanSchema.optional(),
  eligibility: z.enum(["eligible", "all"]).optional(),
});

const invalidFilterRepairDetail =
  'pass non-blank cli and wikiRoot, an environment record, optional non-empty lower-case source or kind name lists, a valid record or party subject, valid ISO-8601 instant spans with from strictly earlier than through, and eligibility "eligible" or "all".';

function firstIssueSummary(issues: readonly z.core.$ZodIssue[]): string {
  const first = issues[0];
  if (first === undefined) return "invalid options";
  const path = first.path.map((segment) => String(segment)).join(".");
  return path.length > 0 ? `${path}: ${first.message}` : first.message;
}

function copyEnvironment(
  environment: Readonly<Record<string, string | undefined>>,
): Readonly<Record<string, string | undefined>> {
  const copied: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(environment)) {
    copied[key] = value;
  }
  return copied;
}

function uniqueNonEmptyStrings(
  values: readonly string[] | undefined,
): readonly [string, ...string[]] | null {
  if (values === undefined) return null;
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) continue;
    seen.add(value);
    unique.push(value);
  }
  const first = unique[0];
  return first === undefined ? null : [first, ...unique.slice(1)];
}

function toInstantSpanMilliseconds(
  span:
    | {
        readonly from?: string | undefined;
        readonly through?: string | undefined;
      }
    | undefined,
): ParsedStoredInstantSpan | null {
  if (span === undefined) return null;
  return {
    fromMilliseconds: span.from === undefined ? null : Date.parse(span.from),
    throughMilliseconds:
      span.through === undefined ? null : Date.parse(span.through),
  };
}

function toOccurredSpan(
  occurred:
    | {
        readonly from?: string | undefined;
        readonly through?: string | undefined;
        readonly undated?: "exclude" | "include" | undefined;
      }
    | undefined,
): ParsedStoredOccurredSpan | null {
  const span = toInstantSpanMilliseconds(occurred);
  if (span === null || occurred === undefined) return null;
  return {
    fromMilliseconds: span.fromMilliseconds,
    throughMilliseconds: span.throughMilliseconds,
    undated: occurred.undated ?? "exclude",
  };
}

function copyItemSubject(
  subject: StoredItemSubject | undefined,
): StoredItemSubject | null {
  if (subject === undefined) return null;
  switch (subject.kind) {
    case "record":
      return { kind: "record", record: subject.record };
    case "party":
      return { kind: "party", party: subject.party };
    default: {
      const unhandled: never = subject;
      return unhandled;
    }
  }
}

export function parseReadStoredItemsOptions(
  raw: unknown,
): ParseReadStoredItemsOptionsOutcome {
  const parsed = readStoredItemsOptionsSchema.safeParse(raw);
  if (!parsed.success) {
    const detail = firstIssueSummary(parsed.error.issues);
    return {
      ok: false,
      reason: "invalid-filter",
      message: refusalLine({
        problem: `Invalid stored-item read options (${detail}).`,
        repair: `${invalidFilterRepairDetail}`,
      }),
    };
  }
  const data = parsed.data;
  return {
    ok: true,
    value: {
      cli: data.cli,
      wikiRoot: data.wikiRoot,
      environment: copyEnvironment(data.environment),
      ...(data.suite === undefined ? {} : { suite: data.suite }),
      request: {
        sources: uniqueNonEmptyStrings(data.sources),
        kinds: uniqueNonEmptyStrings(data.kinds),
        subject: copyItemSubject(data.subject),
        occurred: toOccurredSpan(data.occurred),
        coverage: toInstantSpanMilliseconds(data.coverage),
        eligibility: data.eligibility ?? "eligible",
      },
    },
  };
}

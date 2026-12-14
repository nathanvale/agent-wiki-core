import { z } from "zod";
import { ingestionStringShapes } from "../../rules.ts";
import type { BatchFindingEntry } from "../findings/rules.ts";

const instantSchema = z
  .string()
  .regex(new RegExp(ingestionStringShapes.instant));

const localDateSchema = z
  .string()
  .regex(new RegExp(ingestionStringShapes.localDate));

export const itemDueSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("day"),
    day: localDateSchema,
  }),
  z.strictObject({
    kind: z.literal("instant"),
    at: instantSchema,
  }),
]);

export const itemCompletionSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("open"),
  }),
  z.strictObject({
    kind: z.literal("completed"),
    at: instantSchema.optional(),
  }),
]);

export const itemEventTimeParserOnlyRules = [
  "each item whose kind does not declare undated carries occurred",
  "an item with a party carries occurred",
] as const;

type ItemEventTimeFindingsInput = {
  readonly item: ReadonlyMap<string, unknown>;
  readonly index: number;
  readonly kindDeclared: boolean;
  readonly kindUndated: boolean;
};

export function itemEventTimeFindings(
  input: ItemEventTimeFindingsInput,
): BatchFindingEntry[] {
  const hasOccurred =
    input.item.has("occurred") && input.item.get("occurred") !== undefined;
  if (hasOccurred) return [];
  const findings: BatchFindingEntry[] = [];
  if (input.kindDeclared && !input.kindUndated) {
    findings.push({
      path: ["items", input.index, "occurred"],
      kind: "instant",
    });
  }
  const hasParty =
    input.item.has("party") && input.item.get("party") !== undefined;
  if (hasParty) {
    findings.push({
      path: ["items", input.index, "occurred"],
      kind: "undated-party",
    });
  }
  return findings;
}

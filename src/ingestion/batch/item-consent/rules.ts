import { z } from "zod";
import { ingestionStringShapes } from "../../rules.ts";
import { fieldsOf } from "../findings/rules.ts";
import type { BatchFindingEntry, Path } from "../findings/rules.ts";

const referenceSchema = z
  .string()
  .regex(new RegExp(ingestionStringShapes.reference));

const consentRecordedSchema = z
  .string()
  .regex(new RegExp(ingestionStringShapes.localDate));

export const itemConsentV1Shape = z.strictObject({
  from: z.literal("all-participants"),
  recorded: consentRecordedSchema,
  reference: referenceSchema.optional(),
});

export type ItemConsentV1 = Readonly<z.infer<typeof itemConsentV1Shape>>;

export const itemConsentParserOnlyRules = [
  "each item whose kind requires consent carries consent",
  "no phone number or email address in an item's consent reference",
] as const;

type ItemConsentFindingsInput = {
  readonly item: ReadonlyMap<string, unknown>;
  readonly index: number;
  readonly consentRequired: boolean;
  readonly contactFinding: (raw: unknown, path: Path) => BatchFindingEntry[];
};

export function itemConsentFindings(
  input: ItemConsentFindingsInput,
): BatchFindingEntry[] {
  const rawConsent = input.item.get("consent");
  if (rawConsent === undefined) {
    return input.consentRequired
      ? [{ path: ["items", input.index, "consent"], kind: "consent-missing" }]
      : [];
  }
  const consentFields = fieldsOf(rawConsent);
  return input.contactFinding(consentFields.get("reference"), [
    "items",
    input.index,
    "consent",
    "reference",
  ]);
}

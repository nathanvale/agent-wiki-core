import { itemConsentV1Shape } from "../../ingestion/batch/item-consent/rules.ts";
import type { ItemConsentV1 } from "../../ingestion/batch/item-consent/rules.ts";
import { refuseStoreLayout } from "./refusals.ts";

type ConsentColumnsRow = {
  readonly consent_from: string | null;
  readonly consent_recorded: string | null;
  readonly consent_reference: string | null;
};

export type StoredItemConsent =
  | { readonly kind: "recorded"; readonly value: ItemConsentV1 }
  | { readonly kind: "none" };

export function storedItemConsentOf(row: ConsentColumnsRow): StoredItemConsent {
  if (
    row.consent_from === null &&
    row.consent_recorded === null &&
    row.consent_reference === null
  ) {
    return { kind: "none" };
  }
  const parsed = itemConsentV1Shape.safeParse({
    from: row.consent_from,
    recorded: row.consent_recorded,
    ...(row.consent_reference === null
      ? {}
      : { reference: row.consent_reference }),
  });
  if (!parsed.success) {
    refuseStoreLayout(
      'the store table "revisions" holds an invalid item consent',
    );
  }
  return { kind: "recorded", value: parsed.data };
}

export function itemConsentColumnsOf(
  consent: ItemConsentV1 | undefined,
): ConsentColumnsRow {
  if (consent === undefined) {
    return {
      consent_from: null,
      consent_recorded: null,
      consent_reference: null,
    };
  }
  return {
    consent_from: consent.from,
    consent_recorded: consent.recorded,
    consent_reference: consent.reference ?? null,
  };
}

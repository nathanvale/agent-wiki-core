import { itemConsentV1Shape } from "../../ingestion/batch/item-consent/rules.ts";
import type { ItemConsentV1 } from "../../ingestion/batch/item-consent/rules.ts";
import { parseLocalDay } from "../local-day/rules.ts";
import type { LocalDay } from "../local-day/rules.ts";
import { refuseStoreLayout } from "./refusals.ts";

type ConsentColumnsRow = {
  readonly consent_from: string | null;
  readonly consent_recorded: string | null;
  readonly consent_reference: string | null;
};

type StoredItemConsentValue = {
  readonly from: "all-participants";
  readonly recorded: LocalDay;
  readonly reference?: string;
};

export type StoredItemConsent =
  | { readonly kind: "recorded"; readonly value: StoredItemConsentValue }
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
  const recorded = parsed.success ? parseLocalDay(parsed.data.recorded) : null;
  if (!parsed.success || recorded === null) {
    refuseStoreLayout(
      'the store table "revisions" holds an invalid item consent',
    );
  }
  const value: StoredItemConsentValue =
    parsed.data.reference === undefined
      ? { from: parsed.data.from, recorded }
      : {
          from: parsed.data.from,
          recorded,
          reference: parsed.data.reference,
        };
  return { kind: "recorded", value };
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

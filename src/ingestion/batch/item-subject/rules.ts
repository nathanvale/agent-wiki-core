import type { z } from "zod";
import { parsePartyKey } from "../../party-key/rules.ts";
import type { PartyKey } from "../../party-key/rules.ts";

export const itemSubjectParserOnlyRules = [
  "a batch lists at least one record ID or party key",
  "each item names either record or party, never both or neither",
  "each item's party is listed in parties",
  "party keys are unique",
] as const;

type SubjectFoundKind =
  | "no-subject"
  | "item-subject"
  | "party-not-listed"
  | "duplicate-party";

type SubjectFound = {
  readonly path: readonly (string | number)[];
  readonly kind: SubjectFoundKind;
};

function validPartyKey(value: unknown): PartyKey | null {
  return parsePartyKey(value);
}

export function batchHasNoSubject(
  records: readonly unknown[] | null,
  rawParties: unknown,
  parties: readonly unknown[] | null,
): boolean {
  if (records === null || records.length > 0) return false;
  if (rawParties === undefined) return true;
  return parties !== null && parties.length === 0;
}

export function noSubjectFindings(noSubject: boolean): SubjectFound[] {
  return noSubject ? [{ path: ["records"], kind: "no-subject" }] : [];
}

export function partyKeySetOf(
  rawParties: unknown,
  parties: readonly unknown[] | null,
  noSubject: boolean,
): ReadonlySet<PartyKey> | null {
  if (noSubject) return null;
  if (rawParties === undefined) return new Set<PartyKey>();
  if (parties === null) return null;
  return new Set(parties.flatMap((party) => validPartyKey(party) ?? []));
}

export function partyListFindings(
  parties: readonly unknown[] | null,
): SubjectFound[] {
  const seen = new Set<PartyKey>();
  return (parties ?? []).flatMap((raw, index): SubjectFound[] => {
    const party = validPartyKey(raw);
    if (party === null) return [];
    const repeated = seen.has(party);
    seen.add(party);
    return repeated
      ? [{ path: ["parties", index], kind: "duplicate-party" }]
      : [];
  });
}

export function itemSubjectFindings(
  item: ReadonlyMap<string, unknown>,
  index: number,
  listedParties: ReadonlySet<PartyKey> | null,
  section: "items" | "retractions" = "items",
): SubjectFound[] {
  const hasRecord = item.has("record") && item.get("record") !== undefined;
  const hasParty = item.has("party") && item.get("party") !== undefined;
  const findings: SubjectFound[] =
    hasRecord === hasParty
      ? [{ path: [section, index], kind: "item-subject" }]
      : [];
  const party = validPartyKey(item.get("party"));
  if (party !== null && listedParties !== null && !listedParties.has(party)) {
    findings.push({
      path: [section, index, "party"],
      kind: "party-not-listed",
    });
  }
  return findings;
}

export function recordIdSetOf(
  records: readonly unknown[] | null,
  noSubject: boolean,
  recordIdSchema: z.ZodType<string>,
): ReadonlySet<string> | null {
  if (records === null || noSubject) return null;
  return new Set(
    records.flatMap((record) => {
      const parsed = recordIdSchema.safeParse(record);
      return parsed.success ? [parsed.data] : [];
    }),
  );
}

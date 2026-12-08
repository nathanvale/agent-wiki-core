import { parsePartyKey } from "../../ingestion/party-key/rules.ts";
import type { PartyKey } from "../../ingestion/party-key/rules.ts";
import type { PeopleListRow } from "./people-list.ts";
import { refuseStoreLayout } from "./refusals.ts";

export type ItemSubject =
  | { readonly kind: "record"; readonly record: string }
  | { readonly kind: "party"; readonly party: PartyKey };

export type ItemSubjectResolution =
  | { readonly kind: "named"; readonly record: string }
  | {
      readonly kind: "linked";
      readonly party: PartyKey;
      readonly record: string;
    }
  | { readonly kind: "unlinked"; readonly party: PartyKey };

type ResolvableItem = {
  readonly subject: ItemSubject;
  readonly occurredMilliseconds: number;
};

type ResolvedItemSubject<Item extends ResolvableItem> = {
  readonly item: Item;
  readonly resolution: ItemSubjectResolution;
};

export function itemSubjectOf(item: {
  readonly record?: string | undefined;
  readonly party?: string | undefined;
}): ItemSubject | null {
  if (item.record !== undefined && item.party === undefined) {
    return { kind: "record", record: item.record };
  }
  if (item.record === undefined && item.party !== undefined) {
    const party = parsePartyKey(item.party);
    return party === null ? null : { kind: "party", party };
  }
  return null;
}

function itemSubjectFromColumns(
  record: string | null,
  party: string | null,
): ItemSubject | null {
  if (record !== null && party === null) {
    return { kind: "record", record };
  }
  if (record === null && party !== null) {
    const parsedParty = parsePartyKey(party);
    return parsedParty === null ? null : { kind: "party", party: parsedParty };
  }
  return null;
}

export function itemKeyOf(source: string, id: string): string {
  return JSON.stringify([source, id]);
}

export function requireItemSubject(
  item: {
    readonly record?: string | undefined;
    readonly party?: string | undefined;
  },
  context: string,
): ItemSubject {
  const subject = itemSubjectOf(item);
  if (subject === null) {
    refuseStoreLayout(`cannot ${context} without exactly one item subject`);
  }
  return subject;
}

export function requireStoredItemSubject(
  record: string | null,
  party: string | null,
  table: "revisions" | "coverage" | "retractions",
): ItemSubject {
  const subject = itemSubjectFromColumns(record, party);
  if (subject === null) {
    refuseStoreLayout(
      `the store table "${table}" holds an invalid item subject`,
    );
  }
  return subject;
}

export function equalItemSubjects(
  left: ItemSubject,
  right: ItemSubject,
): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === "record" && right.kind === "record") {
    return left.record === right.record;
  }
  if (left.kind === "party" && right.kind === "party") {
    return left.party === right.party;
  }
  return false;
}

function rowCoversEventTime(
  row: PeopleListRow,
  occurredMilliseconds: number,
): boolean {
  if (
    row.fromMilliseconds !== null &&
    occurredMilliseconds < row.fromMilliseconds
  ) {
    return false;
  }
  if (
    row.throughMilliseconds !== null &&
    occurredMilliseconds >= row.throughMilliseconds
  ) {
    return false;
  }
  return true;
}

export function resolveItemSubjects<Item extends ResolvableItem>(
  items: readonly Item[],
  rows: readonly PeopleListRow[],
): readonly ResolvedItemSubject<Item>[] {
  return items.map((item) => {
    switch (item.subject.kind) {
      case "record":
        return {
          item,
          resolution: { kind: "named", record: item.subject.record },
        };
      case "party": {
        const party = item.subject.party;
        const matched = rows.find(
          (row) =>
            row.party === party &&
            rowCoversEventTime(row, item.occurredMilliseconds),
        );
        return {
          item,
          resolution:
            matched === undefined
              ? { kind: "unlinked", party }
              : { kind: "linked", party, record: matched.record },
        };
      }
      default: {
        const unhandled: never = item.subject;
        return unhandled;
      }
    }
  });
}

export function unlinkedPartyKeys(
  parties: readonly PartyKey[],
  rows: readonly PeopleListRow[],
): readonly PartyKey[] {
  const linked = new Set(rows.map((row) => row.party));
  const seen = new Set<PartyKey>();
  const unlinked: PartyKey[] = [];
  for (const party of parties) {
    if (linked.has(party) || seen.has(party)) continue;
    seen.add(party);
    unlinked.push(party);
  }
  return unlinked;
}

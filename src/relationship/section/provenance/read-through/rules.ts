import {
  type StoreArrival,
  parseStoreArrival,
} from "../../../../shared/generated-blocks/rules.ts";
import {
  type LocalDay,
  parseLocalDay,
} from "../../../../shared/local-day/rules.ts";
import { type LogRowId, parseLogRowId } from "../../../weekly-log/rules.ts";

type ReadThroughLogRow =
  | { readonly kind: "none" }
  | { readonly kind: "row"; readonly id: LogRowId };

export type ReadThroughState = {
  readonly logRow: ReadThroughLogRow;
  readonly store: StoreArrival;
};

type ParsedReadField =
  | { readonly kind: "read-through"; readonly readThrough: ReadThroughState }
  | { readonly kind: "legacy-date"; readonly date: LocalDay }
  | { readonly kind: "malformed"; readonly detail: string };

const readThroughPattern = /^log (none|L[1-9]\d*), store (0|[1-9]\d*)$/;

export function parseReadField(value: string): ParsedReadField {
  const matched = readThroughPattern.exec(value);
  if (matched !== null) {
    const rawLog = matched[1] ?? "";
    const rawStore = matched[2] ?? "";
    const logRow: ReadThroughLogRow | null =
      rawLog === "none"
        ? { kind: "none" }
        : (() => {
            const id = parseLogRowId(rawLog);
            return id === null ? null : { kind: "row" as const, id };
          })();
    const storeNumber = Number(rawStore);
    const store =
      Number.isSafeInteger(storeNumber) && String(storeNumber) === rawStore
        ? parseStoreArrival(storeNumber)
        : null;
    if (logRow !== null && store !== null) {
      return { kind: "read-through", readThrough: { logRow, store } };
    }
  }
  const legacyDate = parseLocalDay(value);
  if (legacyDate !== null) {
    return { kind: "legacy-date", date: legacyDate };
  }
  return {
    kind: "malformed",
    detail:
      'Provenance field "read" must be "log <rowId|none>, store <n>" (or a legacy YYYY-MM-DD date on a brief).',
  };
}

export function formatReadThrough(state: ReadThroughState): string {
  const logPart = state.logRow.kind === "none" ? "none" : state.logRow.id;
  return `log ${logPart}, store ${String(state.store)}`;
}

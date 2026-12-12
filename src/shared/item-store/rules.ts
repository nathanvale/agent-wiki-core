import type { RecordId } from "../../note-surface/rules.ts";
import type { StoreArrival } from "../generated-blocks/rules.ts";

export type StoreReadThroughItem = {
  readonly source: string;
  readonly record: RecordId;
  readonly kind: string;
  readonly locator: string;
  readonly occurredMilliseconds: number;
  readonly arrival: StoreArrival;
};

export type StoreRefusalReason =
  | "busy"
  | "not-writable"
  | "interrupted-write"
  | "newer-format"
  | "identity"
  | "corrupt"
  | "below-floor"
  | "erasure-pending"
  | "store-error";

export type ItemStoreProblemKind =
  | "below-floor"
  | "newer-format"
  | "wrong-identity"
  | "corrupt"
  | "unreadable"
  | "interrupted-write"
  | "busy"
  | "store-error";

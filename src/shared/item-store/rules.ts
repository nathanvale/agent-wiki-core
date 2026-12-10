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

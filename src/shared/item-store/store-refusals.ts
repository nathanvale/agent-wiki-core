import type { ErasureRequestId } from "../../ingestion/erasure/rules.ts";
import type { SurfaceFault } from "../../note-surface/rules.ts";
import type { StoreRefusalReason } from "./rules.ts";

export type StoreRefusalInfo = {
  readonly reason: StoreRefusalReason;
  readonly message: string;
  readonly pendingRequestId?: ErasureRequestId;
};

export type StoreRefusalAnswer =
  | {
      readonly kind: "erasure-pending";
      readonly message: string;
      readonly requestId: ErasureRequestId;
    }
  | {
      readonly kind: "below-floor";
      readonly message: string;
    };

export function storeRefusalStationEntries<const Identity extends string>(
  commandIdentity: Identity,
) {
  return [
    {
      commandIdentity,
      causeCode: "DOMAIN_INGESTION_ERASURE_PENDING" as const,
      trigger: "An earlier erasure on this item store is still pending.",
      repairAction:
        "Run ingestion-batch push --wiki <root> --resume-erase <requestId> with the pending request ID.",
      guidance: {
        next: {
          kind: "instruction" as const,
          text: "Run ingestion-batch push --wiki <root> --resume-erase <requestId> to finish the pending erasure.",
        },
      },
      independentObservable: `${commandIdentity}:erasure-pending`,
    },
    {
      commandIdentity,
      causeCode: "DOMAIN_INGESTION_STORE_BELOW_FLOOR" as const,
      trigger:
        "The item store's epoch is below its epoch floor, or the epoch floor file is missing, corrupt, or linked.",
      repairAction:
        "Discard the restored item store copy and re-export from the sources at the current store epoch; if <storeId>.epoch-floor is missing, corrupt, or linked, replace it with a trusted epoch value instead of deleting it.",
      guidance: {
        next: {
          kind: "instruction" as const,
          text: "Discard the restored item store copy and re-export from the sources, or replace an invalid <storeId>.epoch-floor with a trusted epoch value.",
        },
      },
      independentObservable: `${commandIdentity}:store-below-floor`,
    },
  ] as const;
}

export function storeReadRefusalAnswer(
  refusal: StoreRefusalInfo,
): StoreRefusalAnswer | { readonly kind: "refused"; readonly message: string } {
  if (
    refusal.reason === "erasure-pending" &&
    refusal.pendingRequestId !== undefined
  ) {
    return {
      kind: "erasure-pending",
      message: refusal.message,
      requestId: refusal.pendingRequestId,
    };
  }
  if (refusal.reason === "below-floor") {
    return {
      kind: "below-floor",
      message: refusal.message,
    };
  }
  return { kind: "refused", message: refusal.message };
}

const faultStoreRefusals = new WeakMap<SurfaceFault, StoreRefusalInfo>();

export function recordStoreRefusalOnFault(
  fault: SurfaceFault,
  refusal: StoreRefusalInfo,
): SurfaceFault {
  faultStoreRefusals.set(fault, refusal);
  return fault;
}

export function storeRefusalFromFault(
  fault: SurfaceFault,
): StoreRefusalInfo | null {
  return faultStoreRefusals.get(fault) ?? null;
}

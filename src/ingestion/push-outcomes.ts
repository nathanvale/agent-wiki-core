import type { commonCauses } from "agent-cli-kernel";
import type { StoreRefusalReason } from "../shared/item-store/rules.ts";
import { batchContract } from "./batch/rules.ts";
import type { BatchFinding, StoreEpoch } from "./batch/rules.ts";
import type { ingestionCauses } from "./causes/rules.ts";
import type { ErasureRequestId } from "./erasure/rules.ts";
import {
  batchRefusedMessage,
  ensureRefusalLine,
  epochStaleRefusalText,
  pushStoppedRefusalMessage,
  pushUnconfirmedRefusalMessage,
} from "./plain.ts";

export type StoreWriteRefusal =
  | {
      readonly kind: "store";
      readonly reason: StoreRefusalReason;
      readonly message: string;
      readonly pendingRequestId?: ErasureRequestId;
    }
  | {
      readonly kind: "epoch-stale";
      readonly storeEpoch: StoreEpoch;
    }
  | {
      readonly kind: "batch-refused";
      readonly findings: readonly BatchFinding[];
    };

export function storeRefusalCauseCode(
  reason: StoreRefusalReason,
):
  | "DOMAIN_INGESTION_HELD"
  | "DOMAIN_INGESTION_ERASURE_PENDING"
  | "DOMAIN_INGESTION_STORE_BELOW_FLOOR"
  | "DOMAIN_PRECONDITION_UNMET" {
  switch (reason) {
    case "busy":
      return "DOMAIN_INGESTION_HELD" satisfies keyof typeof ingestionCauses;
    case "erasure-pending":
      return "DOMAIN_INGESTION_ERASURE_PENDING" satisfies keyof typeof ingestionCauses;
    case "below-floor":
      return "DOMAIN_INGESTION_STORE_BELOW_FLOOR" satisfies keyof typeof ingestionCauses;
    case "not-writable":
    case "interrupted-write":
    case "newer-format":
    case "identity":
    case "corrupt":
    case "store-error":
      return "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses;
    default: {
      const unhandled: never = reason;
      return unhandled;
    }
  }
}

export function pushStateCauseCode(
  kind: string,
):
  | "DOMAIN_INGESTION_HELD"
  | "DOMAIN_INGESTION_UNRESOLVED"
  | "DOMAIN_INGESTION_UNAVAILABLE" {
  if (kind === "held-lock" || kind === "busy") {
    return "DOMAIN_INGESTION_HELD" satisfies keyof typeof ingestionCauses;
  }
  if (kind === "unresolved-case") {
    return "DOMAIN_INGESTION_UNRESOLVED" satisfies keyof typeof ingestionCauses;
  }
  return "DOMAIN_INGESTION_UNAVAILABLE" satisfies keyof typeof ingestionCauses;
}

type UnchangedPushReply = {
  readonly causeCode:
    | "DOMAIN_INGESTION_BATCH_REFUSED"
    | "DOMAIN_INGESTION_EPOCH_STALE"
    | "DOMAIN_INGESTION_ERASURE_PENDING"
    | "DOMAIN_INGESTION_STORE_BELOW_FLOOR"
    | "DOMAIN_INGESTION_HELD"
    | "DOMAIN_PRECONDITION_UNMET"
    | "DOMAIN_INGESTION_UNAVAILABLE";
  readonly diagnosticReason: string;
  readonly message: string;
  readonly data:
    | {
        readonly findings: readonly BatchFinding[];
        readonly accepts: typeof batchContract;
      }
    | { readonly storeEpoch: StoreEpoch }
    | { readonly requestId: ErasureRequestId }
    | null;
};

export function unchangedPushReply(
  refusal: StoreWriteRefusal | null,
): UnchangedPushReply {
  if (refusal === null) {
    return {
      causeCode:
        "DOMAIN_INGESTION_UNAVAILABLE" satisfies keyof typeof ingestionCauses,
      diagnosticReason: "unchanged",
      message: pushStoppedRefusalMessage(),
      data: null,
    };
  }
  switch (refusal.kind) {
    case "batch-refused": {
      const findings = refusal.findings.map((finding) => ({ ...finding }));
      return {
        causeCode: "DOMAIN_INGESTION_BATCH_REFUSED",
        diagnosticReason: "findings",
        message: batchRefusedMessage(findings),
        data: { findings, accepts: batchContract },
      };
    }
    case "epoch-stale":
      return {
        causeCode: "DOMAIN_INGESTION_EPOCH_STALE",
        diagnosticReason: "epoch-stale",
        message: epochStaleRefusalText(refusal.storeEpoch),
        data: { storeEpoch: refusal.storeEpoch },
      };
    case "store":
      return {
        causeCode: storeRefusalCauseCode(refusal.reason),
        diagnosticReason: refusal.reason,
        message: ensureRefusalLine(
          refusal.message,
          "correct the item store problem named above and run the command again.",
        ),
        data:
          refusal.reason === "erasure-pending" &&
          refusal.pendingRequestId !== undefined
            ? { requestId: refusal.pendingRequestId }
            : null,
      };
    default: {
      const unhandled: never = refusal;
      return unhandled;
    }
  }
}

export function unconfirmedPushReply(refusal: StoreWriteRefusal | null): {
  readonly diagnosticReason: string;
  readonly message: string;
} {
  if (refusal !== null && refusal.kind === "store") {
    return {
      diagnosticReason: refusal.reason,
      message: ensureRefusalLine(
        refusal.message,
        "correct the item store problem named above and run the command again.",
      ),
    };
  }
  return {
    diagnosticReason: "unconfirmed",
    message: pushUnconfirmedRefusalMessage(),
  };
}

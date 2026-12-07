import type { CauseTable } from "agent-cli-kernel";

const handoffRefusal = {
  outcome: "refused",
  transactionState: "unchanged",
  failureClass: "domain",
  exitCode: 3,
  retryable: false,
  guidance: "handoff",
} as const;

export const ingestionCauses = {
  DOMAIN_INGESTION_BATCH_REFUSED: {
    outcome: "refused",
    transactionState: "unchanged",
    failureClass: "domain",
    exitCode: 3,
    retryable: false,
    guidance: "next",
    carriesData: true,
  },
  DOMAIN_INGESTION_EPOCH_STALE: {
    outcome: "refused",
    transactionState: "unchanged",
    failureClass: "domain",
    exitCode: 3,
    retryable: false,
    guidance: "next",
    carriesData: true,
  },
  DOMAIN_INGESTION_ERASURE_PENDING: {
    outcome: "refused",
    transactionState: "unchanged",
    failureClass: "domain",
    exitCode: 3,
    retryable: false,
    guidance: "next",
    carriesData: true,
  },
  DOMAIN_INGESTION_ERASURE_REFUSED: {
    outcome: "refused",
    transactionState: "unchanged",
    failureClass: "domain",
    exitCode: 3,
    retryable: false,
    guidance: "next",
    carriesData: true,
  },
  DOMAIN_INGESTION_STORE_BELOW_FLOOR: {
    outcome: "refused",
    transactionState: "unchanged",
    failureClass: "domain",
    exitCode: 3,
    retryable: false,
    guidance: "next",
  },
  DOMAIN_INGESTION_HELD: handoffRefusal,
  DOMAIN_INGESTION_UNRESOLVED: handoffRefusal,
  DOMAIN_INGESTION_UNAVAILABLE: handoffRefusal,
  DOMAIN_INGESTION_UNCONFIRMED: {
    ...handoffRefusal,
    outcome: "failed",
    transactionState: "unknown",
  },
} as const satisfies CauseTable;

import type { CauseTable } from "agent-cli-kernel";

const handoffRefusal = {
  outcome: "refused",
  transactionState: "unchanged",
  failureClass: "domain",
  exitCode: 3,
  retryable: false,
  guidance: "handoff",
} as const;

export const relationshipCauses = {
  DOMAIN_WIKI_WRITE_REFUSED: {
    outcome: "refused",
    transactionState: "unchanged",
    failureClass: "domain",
    exitCode: 3,
    retryable: false,
    guidance: "next",
    carriesData: true,
  },
  DOMAIN_WIKI_WRITE_UNAVAILABLE: {
    ...handoffRefusal,
    carriesData: true,
  },
  DOMAIN_WIKI_WRITE_HELD: handoffRefusal,
  DOMAIN_WIKI_WRITE_UNRESOLVED: handoffRefusal,
  DOMAIN_WIKI_WRITE_UNCONFIRMED: {
    ...handoffRefusal,
    outcome: "failed",
    transactionState: "unknown",
  },
} as const satisfies CauseTable;

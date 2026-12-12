import type { CauseTable } from "agent-cli-kernel";

export const unattendedCauses = {
  DOMAIN_OWNER_REQUIRED: {
    outcome: "refused",
    transactionState: "unchanged",
    failureClass: "domain",
    exitCode: 3,
    retryable: false,
    guidance: "handoff",
  },
} as const satisfies CauseTable;

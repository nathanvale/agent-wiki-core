import type { CauseTable } from "agent-cli-kernel";

const domainRefusal = {
  outcome: "refused",
  transactionState: "unchanged",
  failureClass: "domain",
  exitCode: 3,
  retryable: false,
  guidance: "next",
} as const;

const handoffRefusal = {
  outcome: "refused",
  transactionState: "unchanged",
  failureClass: "domain",
  exitCode: 3,
  retryable: false,
  guidance: "handoff",
} as const;

export const notesCauses = {
  DOMAIN_NOTES_LINTER_MISSING: domainRefusal,
  DOMAIN_NOTES_LINTER_VERSION_MISMATCH: domainRefusal,
  DOMAIN_NOTES_LINTER_FAILED: domainRefusal,
  DOMAIN_NOTES_CHECK_BUDGET_EXCEEDED: domainRefusal,
  DOMAIN_NOTES_BROKEN_LINKS: domainRefusal,
  DOMAIN_NOTES_HEADING_STRUCTURE: domainRefusal,
  DOMAIN_NOTES_LIST_AND_TABLE_FORMAT: domainRefusal,
  DOMAIN_NOTES_CODE_AND_INLINE_SYNTAX: domainRefusal,
  DOMAIN_NOTES_WHITESPACE_AND_ENCODING: domainRefusal,
  DOMAIN_NOTES_UNMAPPED_RULE: domainRefusal,
  DOMAIN_NOTE_CREATE_HELD: handoffRefusal,
  DOMAIN_NOTE_CREATE_UNRESOLVED: handoffRefusal,
  DOMAIN_NOTE_CREATE_UNAVAILABLE: handoffRefusal,
  DOMAIN_NOTE_CREATE_UNCONFIRMED: {
    ...handoffRefusal,
    outcome: "failed",
    transactionState: "unknown",
  },
  DOMAIN_NOTE_FILE_HELD: handoffRefusal,
  DOMAIN_NOTE_FILE_UNRESOLVED: handoffRefusal,
  DOMAIN_NOTE_FILE_UNAVAILABLE: handoffRefusal,
  DOMAIN_NOTE_FILE_UNCONFIRMED: {
    ...handoffRefusal,
    outcome: "failed",
    transactionState: "unknown",
  },
  DOMAIN_NOTE_EDIT_HELD: handoffRefusal,
  DOMAIN_NOTE_EDIT_UNRESOLVED: handoffRefusal,
  DOMAIN_NOTE_EDIT_UNAVAILABLE: handoffRefusal,
  DOMAIN_NOTE_EDIT_UNCONFIRMED: {
    ...handoffRefusal,
    outcome: "failed",
    transactionState: "unknown",
  },
  DOMAIN_NOTE_RECORD_ID_STOPPED: {
    ...handoffRefusal,
    outcome: "failed",
    transactionState: "completed",
  },
} as const satisfies CauseTable;

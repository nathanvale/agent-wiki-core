import type { ItemStoreProblemKind } from "../../shared/item-store/rules.ts";
import type { ErasureRequestId, ErasureStep } from "../erasure/rules.ts";

export type UnfinishedCommandKind =
  | "push"
  | "reflection-add"
  | "chapter-apply"
  | "chapter-reopen"
  | "weekly-log-apply"
  | "brief-refresh"
  | "note"
  | "note-edit"
  | "other";

export function stateCommandKind(
  commandIdentity: string,
): UnfinishedCommandKind {
  if (commandIdentity.endsWith(".ingestion-batch.push")) return "push";
  if (commandIdentity.endsWith(".reflection.add")) return "reflection-add";
  if (commandIdentity.endsWith(".chapter.apply")) return "chapter-apply";
  if (commandIdentity.endsWith(".chapter.reopen")) return "chapter-reopen";
  if (commandIdentity.endsWith(".weekly-log.apply")) return "weekly-log-apply";
  if (commandIdentity.endsWith(".brief.refresh")) return "brief-refresh";
  if (commandIdentity.endsWith(".note.edit.apply")) return "note-edit";
  if (
    commandIdentity.endsWith(".note.create") ||
    commandIdentity.endsWith(".note.file")
  ) {
    return "note";
  }
  return "other";
}

export const unfinishedNextSteps = {
  push: "Next step: push the same batch again to heal each unfinished push.",
  "reflection-add":
    "Next step: nothing is blocked, and the next capture closes this; to finish it, run the same capture again today, or on a later day read captured in the check-in for that week and capture the words again only if they are absent.",
  "chapter-apply":
    "Next step: run the same chapter apply command again with the same draft, or rerun chapter apply --wiki <root> --record <id> --repair.",
  "chapter-reopen": "Next step: run the same command again.",
  "weekly-log-apply":
    "Next step: run the same weekly-log apply command again with the same draft.",
  "brief-refresh": "Next step: run the same brief refresh command again.",
  note: "Next step: check each listed note on disk by hand; rerunning the same note create supersedes it when the bytes match, and rerunning the same note file supersedes it when the bytes match and the unfiled copy is still present; otherwise it stays blocked until a qualified close exists.",
  "note-edit":
    "Next step: Run note edit apply again with the same --edit-file and fingerprints, or restore the note from git, then run state report.",
  other: "Next step: inspect each listed resource by hand before retrying.",
} as const satisfies Record<UnfinishedCommandKind, string>;

type UnfinishedResource = {
  readonly kind: string;
  readonly path: string;
};

type UnfinishedErasure = {
  readonly requestId: ErasureRequestId;
  readonly phase: ErasureStep;
  readonly nextStep: string;
};

type UnfinishedEntry = {
  readonly operationId: string;
  readonly commandIdentity: string;
  readonly effects: readonly string[];
  readonly store: string | null;
  readonly resource?: UnfinishedResource;
  readonly erasure?: UnfinishedErasure;
};

type PendingErasureEntry = {
  readonly storeId: string;
  readonly store: string;
  readonly requestId: ErasureRequestId;
  readonly phase: Exclude<ErasureStep, "completed">;
  readonly nextStep: string;
};

type StoreConditionEntry = {
  readonly storeId: string;
  readonly store: string;
  readonly condition: ItemStoreProblemKind;
  readonly message: string;
  readonly repair: string;
};

export type StateReportRead =
  | {
      readonly kind: "read";
      readonly unfinished: readonly UnfinishedEntry[];
      readonly pendingErasures: readonly PendingErasureEntry[];
      readonly storeConditions: readonly StoreConditionEntry[];
    }
  | { readonly kind: "refused"; readonly message: string };

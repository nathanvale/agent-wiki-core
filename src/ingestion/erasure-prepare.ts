import { basename, dirname, resolve } from "node:path";
import type { commonCauses, TransactionProof } from "agent-cli-kernel";
import { readBoundedUtf8File } from "../shared/bounded-file.ts";
import {
  checkStoreFloorAndPending,
  checkStoreForErasure,
} from "../shared/item-store/erasure-check.ts";
import { selectItemStore } from "../shared/item-store/identity.ts";
import type { ItemStoreSelection } from "../shared/item-store/identity.ts";
import { readPeopleList } from "../shared/item-store/people-list.ts";
import type { PeopleListRow } from "../shared/item-store/people-list.ts";
import { wikiStateFolders } from "../shared/state-folders.ts";
import type { SuiteFolder } from "../shared/state-folders.ts";
import { stringOption } from "../shared/wiki-command.ts";
import {
  parseErasureRequestId,
  parseErasureRequestText,
} from "./erasure/rules.ts";
import type {
  ErasureRefusalFinding,
  ErasureReplyData,
  ErasureRequestId,
} from "./erasure/rules.ts";
import { ensureRefusalLine } from "./plain.ts";
import { storeRefusalCauseCode } from "./push-outcomes.ts";
import { refusalLine } from "../shared/refusal-line.ts";

const erasureRequestLimitBytes = 64 * 1024;

export const optionalBatchOption = stringOption(
  "--batch",
  "Path to one version 1 ingestion batch file, at most 4 MiB of UTF-8 JSON.",
  false,
);

export const erasureOption = stringOption(
  "--erase",
  "Path to one version 1 erasure request file (UTF-8 JSON).",
  false,
);

export const erasurePendingOption = stringOption(
  "--resume-erase",
  "Request ID (lower-case UUID v4) of an erasure to resume or confirm.",
  false,
);

type ErasureRefusalCause =
  | "DOMAIN_PRECONDITION_UNMET"
  | "DOMAIN_INGESTION_ERASURE_PENDING"
  | "DOMAIN_INGESTION_ERASURE_REFUSED"
  | "DOMAIN_INGESTION_STORE_BELOW_FLOOR"
  | "DOMAIN_INGESTION_HELD"
  | "DOMAIN_INGESTION_UNRESOLVED"
  | "DOMAIN_INGESTION_UNAVAILABLE";

export type ErasureCommandOutcome =
  | {
      readonly kind: "completed";
      readonly message: string;
      readonly data: ErasureReplyData;
      readonly transaction: Extract<
        TransactionProof<"item-store.write">,
        { readonly transactionState: "completed" }
      >;
    }
  | {
      readonly kind: "unconfirmed";
      readonly message: string;
      readonly diagnosticReason: string;
      readonly transaction: TransactionProof<"item-store.write">;
    }
  | {
      readonly kind: "refused";
      readonly causeCode: ErasureRefusalCause;
      readonly message: string;
      readonly data:
        | { readonly requestId: ErasureRequestId }
        | { readonly findings: readonly ErasureRefusalFinding[] }
        | null;
      readonly diagnosticReason?: string;
      readonly stateFolderUnresolved?: true;
    };

type PreparedErasureMode =
  | {
      readonly kind: "erase";
      readonly selection: ItemStoreSelection;
      readonly requestId: ErasureRequestId;
      readonly record: string;
      readonly peopleListRows: readonly PeopleListRow[];
    }
  | {
      readonly kind: "resume-erase";
      readonly selection: ItemStoreSelection;
      readonly requestId: ErasureRequestId;
      readonly plannedRecord: string | null;
    };

function erasureRefusedMessage(
  findings: readonly ErasureRefusalFinding[],
): string {
  const parts = findings.map((f) => `${f.position} (${f.kind})`);
  return refusalLine({
    problem: `The erasure request was refused (${parts.join("; ")}).`,
    repair:
      "fix the erasure request file or request ID and run the command again.",
  });
}

export function storeRefusalOutcome(refusal: {
  readonly reason: Parameters<typeof storeRefusalCauseCode>[0];
  readonly message: string;
  readonly pendingRequestId?: ErasureRequestId;
}): ErasureCommandOutcome {
  if (
    refusal.reason === "erasure-pending" &&
    refusal.pendingRequestId !== undefined
  ) {
    return {
      kind: "refused",
      causeCode: "DOMAIN_INGESTION_ERASURE_PENDING",
      message: refusal.message,
      data: { requestId: refusal.pendingRequestId },
      diagnosticReason: "erasure-pending",
    };
  }
  return {
    kind: "refused",
    causeCode: storeRefusalCauseCode(refusal.reason),
    message: ensureRefusalLine(
      refusal.message,
      "correct the item store problem named above and run the command again.",
    ),
    data: null,
    diagnosticReason: refusal.reason,
  };
}

function refusedEraseOutcome(
  findings: readonly ErasureRefusalFinding[],
  message = erasureRefusedMessage(findings),
): { readonly ok: false; readonly outcome: ErasureCommandOutcome } {
  return {
    ok: false,
    outcome: {
      kind: "refused",
      causeCode: "DOMAIN_INGESTION_ERASURE_REFUSED",
      message,
      data: { findings },
      diagnosticReason: "erasure-refused",
    },
  };
}

function prepareNewErase(
  selection: ItemStoreSelection,
  wikiRoot: string,
  erasePath: string,
):
  | { readonly ok: true; readonly ready: PreparedErasureMode }
  | { readonly ok: false; readonly outcome: ErasureCommandOutcome } {
  const absolute = resolve(erasePath);
  const read = readBoundedUtf8File(
    dirname(absolute),
    basename(absolute),
    erasureRequestLimitBytes,
  );
  if (!read.ok) {
    return refusedEraseOutcome([{ position: "$", kind: "unreadable" }]);
  }
  const parsed = parseErasureRequestText(read.text);
  if (!parsed.ok) {
    return refusedEraseOutcome(parsed.findings);
  }
  const peopleList = readPeopleList(wikiRoot);
  if (!peopleList.ok) {
    return {
      ok: false,
      outcome: {
        kind: "refused",
        causeCode:
          "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
        message: peopleList.message,
        data: null,
        diagnosticReason: "people-list",
      },
    };
  }
  const inspected = checkStoreForErasure(selection, {
    kind: "erase",
    requestId: parsed.value.requestId,
    record: parsed.value.record,
    peopleListRows: peopleList.rows,
  });
  if (inspected.kind === "refused") {
    return { ok: false, outcome: storeRefusalOutcome(inspected) };
  }
  if (inspected.kind === "erasure-refused") {
    return refusedEraseOutcome(inspected.findings, inspected.message);
  }
  return {
    ok: true,
    ready: {
      kind: "erase",
      selection,
      requestId: parsed.value.requestId,
      record: parsed.value.record,
      peopleListRows: peopleList.rows,
    },
  };
}

export function prepareErasure(input: {
  readonly cli: string;
  readonly wikiRoot: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly suite?: SuiteFolder;
  readonly erasurePath?: string;
  readonly continueRequestId?: string;
}):
  | { readonly ok: true; readonly ready: PreparedErasureMode }
  | { readonly ok: false; readonly outcome: ErasureCommandOutcome } {
  const folders = wikiStateFolders(input.cli, input.environment, {
    wikiRoot: input.wikiRoot,
    ...(input.suite === undefined ? {} : { suite: input.suite }),
  });
  if (!folders.resolved) {
    return {
      ok: false,
      outcome: {
        kind: "refused",
        causeCode:
          "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
        message: ensureRefusalLine(
          folders.message,
          "set XDG_STATE_HOME or HOME to a writable folder and run the command again.",
        ),
        data: null,
        stateFolderUnresolved: true,
      },
    };
  }
  const selected = selectItemStore(input.wikiRoot, folders.itemStore);
  if (!selected.ok) {
    return {
      ok: false,
      outcome: {
        kind: "refused",
        causeCode:
          "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
        message: selected.message,
        data: null,
        diagnosticReason: selected.reason,
      },
    };
  }
  const parsedContinueId =
    input.continueRequestId === undefined
      ? undefined
      : (parseErasureRequestId(input.continueRequestId) ?? undefined);
  const floorCheck = checkStoreFloorAndPending(
    selected.selection,
    parsedContinueId,
  );
  if (floorCheck.kind === "refused") {
    return { ok: false, outcome: storeRefusalOutcome(floorCheck) };
  }
  if (input.continueRequestId === undefined) {
    return prepareNewErase(
      selected.selection,
      input.wikiRoot,
      input.erasurePath ?? "",
    );
  }
  const requestId = parseErasureRequestId(input.continueRequestId);
  if (requestId === null) {
    return refusedEraseOutcome([{ position: "requestId", kind: "shape" }]);
  }
  const inspected = checkStoreForErasure(selected.selection, {
    kind: "resume-erase",
    requestId,
  });
  if (inspected.kind === "refused") {
    return { ok: false, outcome: storeRefusalOutcome(inspected) };
  }
  if (inspected.kind === "erasure-refused") {
    return refusedEraseOutcome(inspected.findings, inspected.message);
  }
  if (inspected.kind !== "ready-resume") {
    return {
      ok: false,
      outcome: {
        kind: "refused",
        causeCode:
          "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
        message: refusalLine({
          problem: "Unexpected erasure inspection state.",
          repair: "run state report and retry.",
        }),
        data: null,
        diagnosticReason: "store-error",
      },
    };
  }
  return {
    ok: true,
    ready: {
      kind: "resume-erase",
      selection: selected.selection,
      requestId,
      plannedRecord: inspected.plannedRecord,
    },
  };
}
